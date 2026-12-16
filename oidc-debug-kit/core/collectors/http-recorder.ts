import { Guard } from '../guard';
import { dedupeKey, errorFieldsOf, newRecord, parseAuthorization, TokenRequestInfo } from '../http/http-record';
import { fingerprintOf } from '../redact/redactor';
import { DebugStore } from '../state/debug-store';
import type { HttpRecord, HttpSource } from '../state/model';

/** What the recorder needs to know about the library: which fingerprints its current tokens have. */
export interface TokenFingerprinter {
  tokenFingerprints(): { access?: string; id?: string };
}

export interface BeginInfo {
  source: HttpSource;
  method: string;
  url: string;
  authorization?: string | null | undefined;
  tokenRequest?: TokenRequestInfo | null | undefined;
}

export interface EndInfo {
  /** `0` = no HTTP response. */
  status: number;
  wwwAuthenticate?: string | null | undefined;
  /** Parsed JSON error body, or its text (only for OAuth endpoints, bounded). */
  body?: unknown;
}

/** Memory of the authorization codes already exchanged by earlier page loads of this tab (fingerprints only). */
export interface CodeLedger {
  /** Was a code with this fingerprint sent to /token by an EARLIER page load? */
  seenOnEarlierLoad(fingerprint: string): boolean;
  remember(fingerprint: string): void;
}

/**
 * Turns request/response observations into `HttpRecord`s. Shared by the HttpClient interceptor (best source: final
 * headers), the optional fetch/XHR patch and Resource Timing, and responsible for de-duplicating them: a request made by
 * HttpClient reaches `fetch`/XHR a moment later and must not be listed twice.
 */
export class HttpRecorder {
  private nextId = 1;
  private readonly started = new Map<number, number>();
  /** Keys of HttpClient requests that have not reached fetch/XHR yet. */
  private readonly inflight = new Map<string, number>();

  constructor(
    private readonly store: DebugStore,
    private readonly guard: Guard,
    private readonly getAccess: () => TokenFingerprinter | null,
    /** Called for every request that ended with status 0, so the kit can tell CORS from network. */
    private readonly onNoResponse: (url: string) => void,
    private readonly codes: CodeLedger | null = null,
  ) {}

  /** HttpClient interceptor: a request starts. Returns the record id and the key to release later. */
  beginHttpClient(info: Omit<BeginInfo, 'source'>): { id: number; key: string } {
    const id = this.begin({ ...info, source: 'httpclient' });
    const key = dedupeKey(info.method, info.url);
    if (!this.store.flags().interceptorSeen) {
      this.store.patchFlags({ interceptorSeen: true });
    }
    if (this.store.flags().patchActive) {
      this.inflight.set(key, (this.inflight.get(key) ?? 0) + 1);
    }
    return { id, key };
  }

  /** The request left HttpClient (completed, failed or cancelled): forget its dedupe key if the patch never consumed it. */
  releaseHttpClient(key: string): void {
    const count = this.inflight.get(key);
    if (count === undefined) {
      return;
    }
    if (count <= 1) {
      this.inflight.delete(key);
    } else {
      this.inflight.set(key, count - 1);
    }
  }

  /**
   * fetch/XHR patch: a request starts. Returns `null` when HttpClient already records it (de-duplication),
   * otherwise the record id.
   */
  beginPatched(source: 'fetch' | 'xhr', method: string, url: string, authorization: string | null | undefined): number | null {
    const key = dedupeKey(method, url);
    const count = this.inflight.get(key);
    if (count !== undefined) {
      this.releaseHttpClient(key);
      return null;
    }
    return this.begin({ source, method, url, authorization });
  }

  end(id: number, info: EndInfo): void {
    const startedAt = this.started.get(id);
    this.started.delete(id);
    const patch: Partial<HttpRecord> = {
      status: info.status,
      durationMs: startedAt === undefined ? null : Math.max(0, Date.now() - startedAt),
      wwwAuthenticate: info.wwwAuthenticate ? info.wwwAuthenticate.slice(0, 300) : undefined,
      error: info.status >= 400 || info.status === 0 ? errorFieldsOf(info.body) : undefined,
    };
    this.store.patchHttp(id, patch);
    if (info.status === 0) {
      const record = this.store.http().find((item) => item.id === id);
      if (record) {
        this.guard.run('recorder.no-response', () => this.onNoResponse(record.url));
      }
    }
  }

  /** The stream was unsubscribed before any response (cancelled request). */
  cancel(id: number): void {
    if (this.started.has(id)) {
      this.started.delete(id);
      this.store.patchHttp(id, { error: { message: 'cancelled before completion' } });
    }
  }

  /** Records a request seen only by the browser (Resource Timing): no headers, no body. */
  addPassive(record: Omit<HttpRecord, 'id'>): void {
    this.store.addHttp({ ...record, id: this.nextId++ });
  }

  private begin(info: BeginInfo): number {
    const id = this.nextId++;
    const record = newRecord({ id, at: Date.now(), source: info.source, method: info.method, url: info.url, authorization: info.authorization });
    const auth = parseAuthorization(info.authorization);
    if (auth && auth.token) {
      this.classifyToken(record, auth.token);
    }
    const request = info.tokenRequest;
    if (request) {
      record.grantType = request.grantType;
      record.codeFingerprint = request.codeFingerprint;
      if (request.codeFingerprint && this.codes) {
        const ledger = this.codes;
        const fingerprint = request.codeFingerprint;
        this.guard.run('recorder.code-ledger', () => {
          record.codeSeenOnEarlierLoad = ledger.seenOnEarlierLoad(fingerprint) || undefined;
          ledger.remember(fingerprint);
        });
      }
      record.hasCodeVerifier = request.hasCodeVerifier;
      record.redirectUri = request.redirectUri;
      record.clientId = request.clientId;
      record.scope = request.scope;
    }
    this.started.set(id, record.at);
    this.store.addHttp(record);
    return id;
  }

  /** Which token is in the header: compared by fingerprint with the access / ID tokens currently held by the library. */
  private classifyToken(record: HttpRecord, token: string): void {
    const fingerprint = fingerprintOf(token);
    const known = this.getAccess()?.tokenFingerprints() ?? {};
    record.tokenKind = fingerprint === known.access ? 'access' : fingerprint === known.id ? 'id' : 'other';
    const exp = this.store.scan()?.access?.exp;
    if (record.tokenKind === 'access' && exp !== undefined) {
      record.tokenSecondsLeft = Math.round(exp - Date.now() / 1000);
      record.tokenExpiredAtSend = record.tokenSecondsLeft <= 0;
    }
  }
}
