import { activeRefreshFailure } from '../findings/rules/helpers';
import { maskUrl, redactClaims, RedactPolicy, scrubDeep } from '../redact/redactor';
import type { DebugSnapshot, Finding, TokenView } from '../state/model';
import { Dict, formatDuration, isoTime } from '../util';

/**
 * The report is the LAST link before anything leaves the kit (clipboard, file). It is built from the snapshot (which
 * never holds a raw token), personal claims are masked per policy, and the result goes through `scrubDeep` as a final net.
 */

export interface ReportInput {
  snapshot: DebugSnapshot;
  findings: readonly Finding[];
  policy: RedactPolicy;
  extraPii?: readonly string[];
  /** Max events / http calls included. */
  maxEvents?: number;
  maxHttp?: number;
}

/** What a browser cannot know (catalogue section 6): a checklist for the person reading the report. */
export const NOT_VERIFIABLE_FROM_BROWSER: readonly string[] = [
  'API validation internals: expected iss/aud, JWKS and its cache, clock tolerance, roles mapping, JWT library version -> read the API logs.',
  'Redirect URIs / post-logout URIs / CORS origins registered at the IdP, public vs confidential client, refresh token policy -> IdP admin console.',
  'The CORS preflight (OPTIONS) and the headers really sent after a redirect; HSTS; X-Frame-Options / frame-ancestors of the IdP -> browser DevTools Network tab, `curl -i`.',
  'The content of an opaque token, server-side revocation, the IdP SSO session state -> token introspection endpoint, IdP admin console.',
  'The real third-party-cookie setting of the user (only hints from the user agent and domains).',
  'The version of angular-oauth2-oidc (no constant is exposed at run time) -> package.json / lockfile.',
];

function tokenModel(token: TokenView | null, policy: RedactPolicy, extraPii: readonly string[]): Dict | null {
  if (!token) {
    return null;
  }
  const iso = (seconds: number | undefined): string | null => (seconds === undefined ? null : isoTime(seconds * 1000));
  return {
    format: token.format,
    length: token.length,
    fingerprint: token.fingerprint,
    signature: token.format === 'jwt' ? `[sig ${token.signatureLength} chars]` : null,
    problem: token.problem ?? null,
    alg: token.alg ?? null,
    typ: token.typ ?? null,
    kid: token.kid ?? null,
    iss: token.iss ?? null,
    aud: token.aud,
    azp: token.azp ?? null,
    scopes: token.scopes,
    roles: token.roles,
    iat: iso(token.iat),
    nbf: iso(token.nbf),
    exp: iso(token.exp),
    authTime: iso(token.authTime),
    storedAt: token.storedAt === undefined ? null : isoTime(token.storedAt),
    libExpiresAt: token.libExpiresAt === undefined ? null : isoTime(token.libExpiresAt),
    headerBytes: token.headerBytes,
    header: token.header,
    payload: token.payload ? redactClaims(token.payload, policy, extraPii) : null,
  };
}

/** JSON-serialisable report. */
export function buildReportModel(input: ReportInput): Dict {
  const { snapshot: s, findings, policy } = input;
  const extraPii = input.extraPii ?? [];
  const errors = findings.filter((finding) => finding.severity === 'error').length;
  const warnings = findings.filter((finding) => finding.severity === 'warning').length;
  const doc = s.discovery.doc;
  const model: Dict = {
    header: {
      generatedAt: isoTime(s.now),
      kitVersion: s.kitVersion,
      page: maskUrl(`${s.env.origin}${typeof location === 'undefined' ? '' : location.pathname}`),
      angular: s.env.angularVersion,
      angularOauth2Oidc: s.kit.libVersion ?? 'unknown (no version constant at run time)',
      redactPolicy: policy,
    },
    verdict: {
      errors,
      warnings,
      note: 'Decoding is not verifying: "no finding" means no anomaly detectable on the client side, not "valid".',
      findings: findings.map((finding) => ({
        id: finding.ruleId,
        severity: finding.severity,
        confidence: finding.confidence ?? null,
        title: finding.title,
        detail: finding.detail ?? null,
        evidence: finding.evidence ?? null,
        hint: finding.hint ?? null,
      })),
    },
    config: s.config,
    library: s.lib
      ? {
          loginUrl: s.lib.loginUrl ?? null,
          tokenEndpoint: s.lib.tokenEndpoint ?? null,
          userinfoEndpoint: s.lib.userinfoEndpoint ?? null,
          logoutUrl: s.lib.logoutUrl ?? null,
          revocationEndpoint: s.lib.revocationEndpoint ?? null,
          discoveryDocumentLoaded: s.lib.discoveryDocumentLoaded,
          hasValidAccessToken: s.lib.hasValidAccessToken,
          validationHandler: s.lib.validationHandler,
          storage: s.lib.storageKind,
          automaticRefresh: s.lib.automaticRefresh,
          resourceServer: s.lib.resourceServer,
        }
      : null,
    discovery: {
      status: s.discovery.status,
      url: s.discovery.url ?? null,
      httpStatus: s.discovery.httpStatus ?? null,
      error: s.discovery.error ?? null,
      document: doc ?? null,
    },
    jwks: { status: s.jwks.status, url: s.jwks.url ?? null, error: s.jwks.error ?? null, keys: s.jwks.keys, cacheControl: s.jwks.cacheControl ?? null },
    tokens: {
      access: tokenModel(s.tokens.access, policy, extraPii),
      id: tokenModel(s.tokens.id, policy, extraPii),
      refresh: { present: s.tokens.refresh.present, length: s.tokens.refresh.length, fingerprint: s.tokens.refresh.fingerprint ?? null, rotationsObserved: s.tokens.refresh.rotations },
    },
    storage: s.storage
      ? { entries: s.storage.entries.filter((entry) => entry.present).map((entry) => ({ key: entry.key, length: entry.length, fingerprint: entry.fingerprint ?? null })) }
      : null,
    callback: s.callback,
    events: s.events.slice(-(input.maxEvents ?? 50)).map((event) => ({ at: isoTime(event.at), source: event.source, type: event.type, kind: event.kind, summary: event.summary, details: event.details ?? null, restored: event.restored ?? false })),
    http: s.http.slice(-(input.maxHttp ?? 30)).map((record) => ({
      at: isoTime(record.at),
      source: record.source,
      kind: record.kind,
      method: record.method,
      url: record.url,
      status: record.status,
      ms: record.durationMs,
      authorization: record.authScheme ? `${record.authScheme} (${record.authLength} chars, token=${record.tokenKind})` : 'none',
      wwwAuthenticate: record.wwwAuthenticate ?? null,
      error: record.error ?? null,
      grantType: record.grantType ?? null,
    })),
    environment: s.env,
    kitHealth: { interceptorSeen: s.flags.interceptorSeen, patchFetchXhr: s.flags.patchActive, resourceTiming: s.flags.resourceTimingActive, degraded: s.degraded },
    notVerifiableFromBrowser: NOT_VERIFIABLE_FROM_BROWSER,
  };
  return scrubDeep(model) as Dict;
}

function fence(value: unknown): string {
  return '```json\n' + JSON.stringify(value, null, 2) + '\n```';
}

/** Markdown version, meant to be pasted in a ticket. */
export function reportToMarkdown(model: Dict): string {
  const header = model['header'] as Dict;
  const verdict = model['verdict'] as Dict;
  const findings = verdict['findings'] as Dict[];
  const lines: string[] = [];
  lines.push(`# OIDC Debug Kit report`, '');
  lines.push(`- Generated: ${String(header['generatedAt'])} (kit ${String(header['kitVersion'])})`);
  lines.push(`- Page: ${String(header['page'])}`);
  lines.push(`- Angular ${String(header['angular'])} / angular-oauth2-oidc ${String(header['angularOauth2Oidc'])}`);
  lines.push(`- Redaction: ${String(header['redactPolicy'])} (no raw token, refresh token, code, state or verifier is ever included)`, '');
  lines.push(`## Verdict: ${String(verdict['errors'])} error(s), ${String(verdict['warnings'])} warning(s)`, '');
  lines.push(`> ${String(verdict['note'])}`, '');
  if (findings.length === 0) {
    lines.push('No anomaly detected on the client side.', '');
  }
  for (const finding of findings) {
    lines.push(`### [${String(finding['severity']).toUpperCase()}] ${String(finding['id'])}: ${String(finding['title'])}`);
    if (finding['confidence']) {
      lines.push(`Confidence: ${String(finding['confidence'])}`);
    }
    if (finding['detail']) {
      lines.push('', String(finding['detail']));
    }
    if (finding['evidence']) {
      lines.push('', fence(finding['evidence']));
    }
    if (finding['hint']) {
      lines.push('', `Fix: ${String(finding['hint'])}`);
    }
    lines.push('');
  }
  const sections: [string, string][] = [
    ['Effective configuration', 'config'], ['Library state', 'library'], ['Discovery', 'discovery'], ['JWKS', 'jwks'], ['Tokens (decoded, signature masked)', 'tokens'],
    ['Storage keys (values never shown)', 'storage'], ['Callback', 'callback'], ['Last events', 'events'], ['Last HTTP calls', 'http'], ['Environment', 'environment'], ['Kit health', 'kitHealth'],
  ];
  for (const [title, key] of sections) {
    lines.push(`## ${title}`, '', fence(model[key] ?? null), '');
  }
  lines.push('## Not verifiable from the browser (check these yourself)', '');
  for (const item of model['notVerifiableFromBrowser'] as string[]) {
    lines.push(`- ${item}`);
  }
  return lines.join('\n') + '\n';
}

export function buildReport(input: ReportInput, format: 'markdown' | 'json'): string {
  const model = buildReportModel(input);
  return format === 'json' ? JSON.stringify(model, null, 2) : reportToMarkdown(model);
}

/** One-line state label of the session, used by the banner. */
export function sessionLabel(snapshot: DebugSnapshot): 'ANONYMOUS' | 'LOGGED IN' | 'EXPIRING' | 'EXPIRED' | 'REFRESH FAILED' {
  const access = snapshot.tokens.access;
  if (!access && !snapshot.tokens.id) {
    return 'ANONYMOUS';
  }
  // The state follows the LATEST refresh outcome (see `activeRefreshFailure`): a failed first code exchange (replayed callback
  // URL), an event of unknown grant, or a failure older than the current token never says "refresh failed".
  if (activeRefreshFailure(snapshot)) {
    return 'REFRESH FAILED';
  }
  const expMs = access?.exp !== undefined ? access.exp * 1000 : access?.libExpiresAt;
  if (expMs === undefined) {
    return 'LOGGED IN';
  }
  if (snapshot.now >= expMs) {
    return 'EXPIRED';
  }
  const life = access?.iat !== undefined && access.exp !== undefined ? (access.exp - access.iat) * 1000 : undefined;
  return life !== undefined && expMs - snapshot.now < life * 0.25 ? 'EXPIRING' : 'LOGGED IN';
}

export function countdownText(expMs: number | undefined, now: number): string {
  if (expMs === undefined) {
    return 'no expiry known';
  }
  const seconds = Math.round((expMs - now) / 1000);
  return seconds >= 0 ? `expires in ${formatDuration(seconds)}` : `EXPIRED ${formatDuration(-seconds)} ago`;
}
