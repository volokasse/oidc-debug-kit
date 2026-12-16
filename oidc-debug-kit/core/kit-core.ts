import { analyzeCallback } from './collectors/callback.collector';
import { installFetchXhrPatch, PatchHandle } from './collectors/fetch-xhr-patch';
import { mapOAuthEvent, startOAuthEvents } from './collectors/oauth-events.collector';
import { startResourceTiming } from './collectors/resource-timing.collector';
import { evaluateRules, mergeRules } from './findings/findings-engine';
import { classifyHttp, urlKeyOf } from './http/http-record';
import type { EarlyCapture, KitRuntime } from './kit-runtime';
import { OAuthAccess } from './oauth-access';
import type { ResolvedOAuth } from './oauth-resolve';
import { probeReachability, runDiscovery } from './probes/discovery-runner';
import { createSafeFetch, SafeFetch } from './probes/safe-fetch';
import { copyText, downloadText } from './report/clipboard';
import { buildReport } from './report/report-exporter';
import type { DebugSnapshot, DiagnosticRule, Finding } from './state/model';
import { errorMessage, isRecord } from './util';
import type { ProbeResult } from '../kit-tokens';

/**
 * The heavy half of the kit, loaded lazily by `KitRuntime` (never loaded when the kit is inactive): the library adapter,
 * collectors, discovery/JWKS, the 40+ rules, the report, the optional fetch/XHR patch and every action.
 */
export class KitCore {
  access: OAuthAccess | null = null;
  private readonly rules: DiagnosticRule[];
  private readonly safeFetch: SafeFetch;
  private patch: PatchHandle | null = null;
  private stopResourceTiming: (() => void) | null = null;
  private watcher: ReturnType<typeof setInterval> | null = null;
  private discoveryRequested = false;
  private markerWritten = false;
  private subscription: { unsubscribe(): void } | null = null;

  constructor(
    private readonly runtime: KitRuntime,
    resolved: ResolvedOAuth | null,
    private readonly early: EarlyCapture,
    nativeFetch: typeof fetch,
  ) {
    this.rules = mergeRules(runtime.extraRules as DiagnosticRule[]);
    this.safeFetch = createSafeFetch(nativeFetch, () => this.allowedOrigins());
    this.access = resolved ? new OAuthAccess(resolved.lib, resolved.storage, resolved.moduleConfig) : null;
  }

  evaluate(snapshot: DebugSnapshot): Finding[] {
    return evaluateRules(this.rules, snapshot);
  }

  start(): void {
    const { runtime } = this;
    const { store, guard, config, win } = runtime;
    if (!win) {
      return;
    }
    const access = this.access;
    if (access) {
      this.startCollectors(access);
    }
    if (config.patchFetchXhr && runtime.recorder) {
      this.patch = installFetchXhrPatch(win, runtime.recorder, guard, (url) => this.isOAuthUrl(url));
      store.patchFlags({ patchActive: true });
    }
    if (runtime.recorder) {
      const recorder = runtime.recorder;
      this.stopResourceTiming = runtime.ngZone.runOutsideAngular(() => startResourceTiming(win, store, recorder, guard, (url) => this.isRelevantUrl(url)));
    }
    // Time-driven findings (interceptor hint, no-discovery) must appear even if nothing else happens.
    for (const delay of new Set([config.interceptorWarningAfterMs + 300, config.noDiscoveryAfterMs + 300])) {
      runtime.later(() => store.touch(), delay);
    }
    this.rescan();
  }

  private startCollectors(access: OAuthAccess): void {
    const { runtime } = this;
    const { store, guard, config, win } = runtime;
    const early = this.early;
    // Replays what happened before this chunk was loaded, with the real times.
    guard.run('collector.callback', () => {
      const input = {
        currentUrl: early.currentUrl,
        separator: early.separator,
        nonceInStorage: early.nonceInStorage,
        verifierInStorage: early.verifierInStorage,
        now: early.startedAt,
      };
      // The navigation entry is what the browser REALLY loaded (the router may have rewritten `location` since); the
      // current URL is the fallback for environments without it.
      const info = analyzeCallback({ ...input, loadUrl: this.navigationUrl(win) }) ?? analyzeCallback({ ...input, loadUrl: early.loadUrl });
      if (info) {
        store.setCallback(info);
        store.addEvent({
          at: early.startedAt,
          source: 'kit',
          type: 'callback_received',
          kind: info.error ? 'error' : 'info',
          summary: info.error ? `Callback with error=${info.error}` : `Callback received (code=${info.hasCode}, state=${info.hasState})`,
          details: { url: info.loadUrl },
        });
      }
    });
    for (const { event, at } of early.events) {
      guard.run('collector.oauth-events', () => {
        const mapped = mapOAuthEvent(event);
        store.addEvent({ ...mapped, at });
        this.afterEvent(access, mapped.type, at);
      });
    }
    runtime.ngZone.runOutsideAngular(() => {
      this.subscription = startOAuthEvents(access, store, guard, {
        onEvent: (type) => {
          if (type === 'discovery_document_loaded') {
            access.markDiscoveryApplied();
          }
          this.afterEvent(access, type, Date.now());
        },
      });
      // `configure()` emits no event: poll briefly (bounded) until the host has configured the library.
      let ticks = 0;
      this.watcher = setInterval(() => {
        ticks++;
        guard.run('watcher', () => {
          this.rescan();
          const scan = store.scan();
          if (scan?.config.configured && store.flags().configFirstSeenAt === undefined) {
            store.patchFlags({ configFirstSeenAt: Date.now() });
          }
          if (scan?.config.configured && config.autoDiscovery && !this.discoveryRequested) {
            this.discoveryRequested = true;
            void this.rerunDiscovery();
          }
        });
        const configSeen = store.flags().configFirstSeenAt !== undefined;
        if (ticks > 120 || (configSeen && (this.discoveryRequested || !config.autoDiscovery))) {
          this.stopWatcher();
        }
      }, 250);
    });
  }

  /** Bookkeeping common to replayed and live events. */
  private afterEvent(access: OAuthAccess, type: string, at: number): void {
    const { store } = this.runtime;
    if (['discovery_document_loaded', 'discovery_document_load_error', 'jwks_load_error', 'token_received', 'token_refreshed', 'token_refresh_error', 'token_error'].includes(type) && store.flags().firstOAuthActivityAt === undefined) {
      store.patchFlags({ firstOAuthActivityAt: at });
    }
    if (type === 'discovery_document_loaded') {
      access.markDiscoveryApplied();
    }
    if (type === 'logout') {
      this.runtime.persistence.writeWasLoggedIn(false);
      this.markerWritten = false;
    }
    this.rescan();
  }

  private navigationUrl(win: Window | null): string {
    try {
      return (win ?? window).performance.getEntriesByType('navigation')[0]?.name ?? this.early.loadUrl;
    } catch {
      return this.early.loadUrl;
    }
  }

  private stopWatcher(): void {
    if (this.watcher !== null) {
      clearInterval(this.watcher);
      this.watcher = null;
    }
  }

  destroy(): void {
    this.stopWatcher();
    this.subscription?.unsubscribe();
    this.stopResourceTiming?.();
    this.patch?.restore();
    this.patch = null;
  }

  // ---- data -------------------------------------------------------------------------------------------------------

  /** Re-reads the library state (config, tokens, storage). Cheap. */
  rescan(): void {
    this.runtime.guard.run('rescan', () => {
      const access = this.access;
      if (!access || !this.runtime.active) {
        return;
      }
      const { store, config, persistence } = this.runtime;
      const scan = access.scan(Date.now(), config.rolesClaimPath, store.scan());
      store.setScan(scan);
      if (scan.access && !this.markerWritten) {
        this.markerWritten = true;
        persistence.writeWasLoggedIn(true);
      }
    });
  }

  /** Re-fetches the discovery document and the JWKS (the kit's own GET, never `oauth.loadDiscoveryDocument()`). */
  async rerunDiscovery(): Promise<void> {
    const { store, guard } = this.runtime;
    const issuer = this.access?.configuredIssuer ?? store.scan()?.config.issuer;
    await runDiscovery(store, this.safeFetch, guard, issuer);
    const discovery = store.discovery();
    if (discovery.status === 'error' && discovery.url && !discovery.blocked) {
      await probeReachability(store, this.safeFetch, guard, discovery.url);
    }
  }

  /** A request ended with status 0: tell CORS from network with a no-cors probe. */
  onNoResponse(url: string): void {
    void probeReachability(this.runtime.store, this.safeFetch, this.runtime.guard, url);
  }

  /** Same mechanism as the library's own automatic refresh. Consumes a rotating refresh token: the UI asks to confirm first. */
  async forceRefresh(): Promise<string> {
    if (!this.access) {
      throw new Error('OAuthService not found');
    }
    const { store } = this.runtime;
    try {
      const mode = await this.access.forceRefresh();
      store.addEvent({ source: 'kit', type: 'action', kind: 'info', summary: `Forced refresh (${mode}) done` });
      return mode;
    } catch (error) {
      store.addEvent({ source: 'kit', type: 'action', kind: 'error', summary: `Forced refresh failed: ${errorMessage(error)}` });
      throw error;
    } finally {
      this.rescan();
    }
  }

  clearOAuthStorage(mode: 'library' | 'raw'): void {
    if (!this.access) {
      return;
    }
    this.access.clearStorage(mode);
    this.runtime.persistence.writeWasLoggedIn(false);
    this.markerWritten = false;
    this.runtime.store.addEvent({ source: 'kit', type: 'action', kind: 'info', summary: mode === 'library' ? 'OAuth storage cleared with oauth.logOut(true)' : 'OAuth storage keys removed (raw)' });
    this.rescan();
  }

  async runProbe(id: string): Promise<void> {
    const { runtime } = this;
    const probe = runtime.probes.find((item) => item.id === id);
    if (!probe) {
      return;
    }
    runtime.probeResults.update((map) => ({ ...map, [id]: 'running' }));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let result: ProbeResult;
    try {
      result = await probe.run({ snapshot: runtime.snapshot(), fetch: this.safeFetch, signal: controller.signal });
    } catch (error) {
      result = { ok: false, summary: `Probe failed: ${errorMessage(error)}` };
    } finally {
      clearTimeout(timer);
    }
    runtime.probeResults.update((map) => ({ ...map, [id]: result }));
  }

  revealToken(kind: 'access' | 'id'): void {
    const { runtime } = this;
    const raw = this.access?.rawTokens();
    const value = kind === 'access' ? raw?.access : raw?.id;
    if (!value) {
      return;
    }
    const until = Date.now() + 30_000;
    runtime.ui.revealed.set({ kind, value, until });
    runtime.ui.requestRender();
    runtime.later(() => {
      if (runtime.ui.revealed()?.until === until) {
        runtime.hideToken();
      }
    }, 30_000);
  }

  // ---- reports ----------------------------------------------------------------------------------------------------

  exportReport(format: 'markdown' | 'json'): string {
    const { runtime } = this;
    return buildReport({ snapshot: runtime.snapshot(), findings: runtime.findings(), policy: runtime.config.redact, extraPii: runtime.config.redactClaims }, format);
  }

  async copyReport(format: 'markdown' | 'json'): Promise<boolean> {
    const ok = await copyText(this.runtime.doc, this.exportReport(format));
    this.runtime.notify(ok ? `Report copied (${format}, masked)` : 'Copy failed: use "Download"');
    return ok;
  }

  downloadReport(format: 'markdown' | 'json'): void {
    downloadText(this.runtime.doc, `oidc-debug-report.${format === 'json' ? 'json' : 'md'}`, this.exportReport(format), format === 'json' ? 'application/json' : 'text/markdown');
    this.runtime.notify('Report downloaded (masked)');
  }

  // ---- helpers ----------------------------------------------------------------------------------------------------

  /** Origins the kit may call: the IdP, the endpoints it advertises, the API, and what the integrator allowed. */
  private allowedOrigins(): string[] {
    const { runtime } = this;
    const origins = new Set<string>(runtime.config.allowedProbeOrigins);
    const add = (url: string | undefined): void => {
      if (!url) {
        return;
      }
      try {
        origins.add(new URL(url, runtime.win?.location.href).origin);
      } catch {
        /* not a URL */
      }
    };
    const scan = runtime.store.scan();
    add(this.access?.configuredIssuer);
    add(scan?.config.issuer);
    add(scan?.lib.tokenEndpoint);
    add(scan?.lib.loginUrl);
    const doc = runtime.store.discovery().doc;
    if (isRecord(doc)) {
      for (const name of ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint']) {
        const value = doc[name];
        add(typeof value === 'string' ? value : undefined);
      }
    }
    for (const pattern of runtime.config.apiUrlPatterns) {
      add(typeof pattern === 'string' ? pattern : undefined);
    }
    scan?.lib.resourceServer.allowedUrls.forEach(add);
    return [...origins];
  }

  private isRelevantUrl(url: string): boolean {
    try {
      return this.allowedOrigins().includes(new URL(url, this.runtime.win?.location.href).origin);
    } catch {
      return false;
    }
  }

  private isOAuthUrl(url: string): boolean {
    const snapshot = this.runtime.store.snapshot();
    const scan = snapshot.lib;
    const kind = classifyHttp(
      { url, urlKey: urlKeyOf(url), authScheme: null, grantType: undefined },
      {
        tokenEndpoint: scan?.tokenEndpoint,
        userinfoEndpoint: scan?.userinfoEndpoint,
        revocationEndpoint: scan?.revocationEndpoint,
        logoutUrl: scan?.logoutUrl,
        loginUrl: scan?.loginUrl,
        doc: snapshot.discovery.doc,
        apiPatterns: [],
      },
    );
    return kind !== 'api' && kind !== 'other';
  }
}
