import { Dict } from '../util';
import type { RedactPolicy } from '../redact/redactor';

/** Data model shared by collectors, store, rules, panels and the report. Plain serialisable objects only. */

export type Severity = 'error' | 'warning' | 'info' | 'ok';
export type Confidence = 'certain' | 'probable' | 'hypothesis';

// ---- Configuration of the host's OAuthService (read-only view; secrets never copied) ----------------------------

export interface ConfigView {
  /** `false` until the host called `configure()` (clientId and issuer are still the defaults). */
  configured: boolean;
  issuer?: string | undefined;
  clientId?: string | undefined;
  redirectUri?: string | undefined;
  postLogoutRedirectUri?: string | undefined;
  scope?: string | undefined;
  responseType?: string | undefined;
  oidc?: boolean | undefined;
  requireHttps?: boolean | 'remoteOnly' | undefined;
  strictDiscoveryDocumentValidation?: boolean | undefined;
  skipIssuerCheck?: boolean | undefined;
  disableAtHashCheck?: boolean | undefined;
  skipSubjectCheck?: boolean | undefined;
  disablePKCE?: boolean | undefined;
  useSilentRefresh?: boolean | undefined;
  silentRefreshRedirectUri?: string | undefined;
  silentRefreshTimeout?: number | undefined;
  timeoutFactor?: number | undefined;
  clockSkewInSec?: number | undefined;
  decreaseExpirationBySec?: number | undefined;
  fallbackAccessTokenExpirationTimeInSec?: number | undefined;
  preserveRequestedRoute?: boolean | undefined;
  useHttpBasicAuth?: boolean | undefined;
  nonceStateSeparator?: string | undefined;
  sessionChecksEnabled?: boolean | undefined;
  showDebugInformation?: boolean | undefined;
  clearHashAfterLogin?: boolean | undefined;
  hasClientSecret: boolean;
  customQueryParamKeys: string[];
  customTokenParameters: string[];
}

export type StorageKind = 'sessionStorage' | 'localStorage' | 'memory' | 'custom' | 'unknown';

/** State the library keeps on the OAuthService instance (learned from the discovery document, validity helpers...). */
export interface LibState {
  loginUrl?: string | undefined;
  logoutUrl?: string | undefined;
  tokenEndpoint?: string | undefined;
  userinfoEndpoint?: string | undefined;
  revocationEndpoint?: string | undefined;
  discoveryDocumentLoaded: boolean;
  jwksKeyCount: number | null;
  hasValidAccessToken: boolean;
  hasValidIdToken: boolean;
  accessTokenExpiration?: number | undefined;
  idTokenExpiration?: number | undefined;
  grantedScopes: string[] | null;
  validationHandler: string;
  storageKind: StorageKind;
  /**
   * Reads the protected `automaticRefreshSubscription` (library 15-19: declared WITHOUT initial value, assigned only by
   * `setupAutomaticSilentRefresh()`, `closed` after `stopAutomaticRefresh()` / the next `setupAutomaticSilentRefresh()`):
   *  - `armed`: a live subscription;
   *  - `never-armed`: the field was never assigned = `setupAutomaticSilentRefresh()` was never called;
   *  - `not-armed`: it was armed but the subscription is closed (stopped);
   *  - `unknown`: the library has no `setupAutomaticSilentRefresh()` (other library / version): nothing can be said.
   */
  automaticRefresh: 'armed' | 'never-armed' | 'not-armed' | 'unknown';
  /** Issuer as configured by the host, captured BEFORE the discovery document overwrites `oauth.issuer`. */
  configuredIssuer?: string | undefined;
  resourceServer: { present: boolean; sendAccessToken: boolean; allowedUrls: string[] };
}

export interface StorageEntry {
  key: string;
  present: boolean;
  length: number;
  fingerprint?: string | undefined;
}

export interface StorageView {
  entries: StorageEntry[];
  accessTokenStoredAt?: number | undefined;
  expiresAt?: number | undefined;
  idTokenStoredAt?: number | undefined;
  idTokenExpiresAt?: number | undefined;
}

// ---- Tokens (decoded views; the raw value is never kept) ---------------------------------------------------------

export interface TokenView {
  kind: 'access' | 'id';
  format: 'jwt' | 'jwe' | 'opaque' | 'malformed';
  length: number;
  /** Size of the `Authorization` header value (`Bearer ` + token). */
  headerBytes: number;
  fingerprint: string;
  problem?: string | undefined;
  header: Dict | null;
  payload: Dict | null;
  alg?: string | undefined;
  typ?: string | undefined;
  kid?: string | undefined;
  iss?: string | undefined;
  sub?: string | undefined;
  aud: string[];
  azp?: string | undefined;
  scopes: string[];
  exp?: number | undefined;
  iat?: number | undefined;
  nbf?: number | undefined;
  authTime?: number | undefined;
  hasNonce: boolean;
  hasAtHash: boolean;
  /** Roles found at the configured claim path. */
  roles: string[];
  roleCandidates: { path: string; values: string[] }[];
  topClaims: { name: string; bytes: number }[];
  signatureLength: number;
  /** From the storage (`access_token_stored_at`, `expires_at` / `id_token_*`). */
  storedAt?: number | undefined;
  libExpiresAt?: number | undefined;
}

export interface RefreshView {
  present: boolean;
  length: number;
  fingerprint?: string | undefined;
  /** Number of times the fingerprint changed while the kit was watching (rotation). */
  rotations: number;
}

export interface LibScan {
  at: number;
  config: ConfigView;
  lib: LibState;
  storage: StorageView;
  access: TokenView | null;
  id: TokenView | null;
  refresh: RefreshView;
}

// ---- Events, HTTP, discovery -------------------------------------------------------------------------------------

export type EventKind = 'success' | 'error' | 'info';

export interface KitEvent {
  id: number;
  at: number;
  /** `lib` = emitted by OAuthService.events; `kit` = observed by the kit itself (callback URL, page load...). */
  source: 'lib' | 'kit';
  type: string;
  kind: EventKind;
  summary: string;
  /** Already masked. */
  details?: Dict | undefined;
  /** `true` when read back from sessionStorage after a page load (the OAuth redirect reloads the whole page). */
  restored?: boolean | undefined;
  /** `token_refresh_error` only: grant of the failed /token request, decided at capture and persisted. Absent / `unknown`: never a refresh failure. */
  grant?: 'refresh_token' | 'authorization_code' | 'unknown' | undefined;
}

export type HttpSource = 'httpclient' | 'fetch' | 'xhr' | 'resource-timing';

export interface HttpRecord {
  id: number;
  at: number;
  durationMs: number | null;
  source: HttpSource;
  method: string;
  /** Masked URL (secret query parameters hidden). */
  url: string;
  /** Origin + path, no query: used to compare with endpoints. */
  urlKey: string;
  /** `null` while pending, `0` = no HTTP response (network, CORS...). */
  status: number | null;
  authScheme: string | null;
  authLength: number | null;
  /** Which token travelled in the Authorization header (compared by fingerprint). */
  tokenKind: 'access' | 'id' | 'other' | 'none';
  tokenExpiredAtSend?: boolean | undefined;
  tokenSecondsLeft?: number | undefined;
  wwwAuthenticate?: string | undefined;
  error?: { error?: string | undefined; error_description?: string | undefined; code?: string | undefined; message?: string | undefined } | undefined;
  /** For token endpoint requests only. */
  grantType?: string | undefined;
  codeFingerprint?: string | undefined;
  /** `true` when a code with this fingerprint was already sent to /token by an EARLIER page load of this tab (replayed callback URL). */
  codeSeenOnEarlierLoad?: boolean | undefined;
  hasCodeVerifier?: boolean | undefined;
  redirectUri?: string | undefined;
  clientId?: string | undefined;
  scope?: string | undefined;
  /** Resource Timing entries only. */
  initiator?: string | undefined;
}

export type HttpKind = 'discovery' | 'jwks' | 'token' | 'userinfo' | 'revocation' | 'logout' | 'authorize' | 'api' | 'other';

export interface HttpView extends HttpRecord {
  kind: HttpKind;
  /** `true` for OAuth/OIDC protocol traffic (not the host's API). */
  oauth: boolean;
}

export interface DiscoveryState {
  status: 'idle' | 'loading' | 'ok' | 'error';
  url?: string | undefined;
  fetchedAt?: number | undefined;
  httpStatus?: number | undefined;
  error?: string | undefined;
  doc?: Dict | undefined;
  /** What the kit was allowed to fetch (origin whitelist). */
  blocked?: boolean | undefined;
}

export interface JwksKeyView {
  kid?: string | undefined;
  kty?: string | undefined;
  use?: string | undefined;
  alg?: string | undefined;
  x5t?: string | undefined;
}

export interface JwksState {
  status: 'idle' | 'loading' | 'ok' | 'error';
  url?: string | undefined;
  fetchedAt?: number | undefined;
  httpStatus?: number | undefined;
  error?: string | undefined;
  keys: JwksKeyView[];
  cacheControl?: string | undefined;
}

export interface ProbeOutcome {
  url: string;
  /** `reachable` = the server answered a no-cors request: a status-0 failure is then a CORS problem, not a network one. */
  result: 'pending' | 'reachable' | 'unreachable' | 'blocked';
  at: number;
}

export interface CallbackInfo {
  at: number;
  /** URL really loaded by the browser (navigation entry), masked. The router may have rewritten `location` since. */
  loadUrl: string;
  currentUrl: string;
  hasCode: boolean;
  hasState: boolean;
  hasSessionState: boolean;
  hasIss: boolean;
  error?: string | undefined;
  errorDescription?: string | undefined;
  errorUri?: string | undefined;
  /** Storage as it was when the kit started, i.e. BEFORE the library processed the URL. */
  nonceInStorageAtLoad: boolean;
  verifierInStorageAtLoad: boolean;
  /** `undefined` when it cannot be judged (no state, or no nonce in storage). */
  stateMatchesNonce?: boolean | undefined;
  stateSeparator: string;
}

export interface EnvView {
  origin: string;
  protocol: string;
  hostname: string;
  isLocalhost: boolean;
  isSecureContext: boolean;
  baseHref: string;
  userAgent: string;
  language: string;
  timeZone: string;
  cookieEnabled: boolean;
  angularVersion: string;
  storageWritable: boolean;
  referrer: string;
}

export interface KitFlags {
  startedAt: number;
  /** `oidcDebugInterceptor` ran at least once: HttpClient traffic is visible. */
  interceptorSeen: boolean;
  /** Time of the first sign that the library used HttpClient (OAuth event or discovery) - basis of the "not registered" hint. */
  firstOAuthActivityAt?: number | undefined;
  patchActive: boolean;
  resourceTimingActive: boolean;
  /** Resource Timing entries to OAuth/API URLs seen WITHOUT an interceptor record (evidence of the missing interceptor). */
  untrackedRequests: number;
  /** `localStorage` marker written while logged in (SESS-LOST). */
  wasLoggedIn: boolean;
  configFirstSeenAt?: number | undefined;
}

export interface KitView {
  version: string;
  rolesClaimPath: string;
  expectedAudience: string[];
  expectedIssuer?: string | undefined;
  expectedScopes: string[];
  apiUrlPatterns: string[];
  redact: RedactPolicy;
  patchFetchXhr: boolean;
  libVersion?: string | undefined;
  noDiscoveryAfterMs: number;
  interceptorWarningAfterMs: number;
}

export interface DebugSnapshot {
  now: number;
  kitVersion: string;
  env: EnvView;
  oauth: { status: 'pending' | 'ok' | 'not-found'; cause?: string | undefined };
  kit: KitView;
  config: ConfigView | null;
  lib: LibState | null;
  storage: StorageView | null;
  tokens: { access: TokenView | null; id: TokenView | null; refresh: RefreshView };
  discovery: DiscoveryState;
  jwks: JwksState;
  callback: CallbackInfo | null;
  events: readonly KitEvent[];
  http: readonly HttpView[];
  probes: Readonly<Record<string, ProbeOutcome>>;
  flags: KitFlags;
  degraded: readonly string[];
}

// ---- Findings ----------------------------------------------------------------------------------------------------

export type EvidenceValue = string | number | boolean | null;

export interface Finding {
  ruleId: string;
  severity: Severity;
  title: string;
  detail?: string | undefined;
  /** Observed vs expected values, so a finding is a proof and not an opinion. */
  evidence?: Record<string, EvidenceValue> | undefined;
  hint?: string | undefined;
  confidence?: Confidence | undefined;
}

export interface DiagnosticRule {
  id: string;
  category: string;
  /** Default severity (a rule may return a finding with another one). */
  severity: Severity;
  /** Pure and synchronous: same snapshot, same result. */
  evaluate(snapshot: DebugSnapshot): Finding | readonly Finding[] | null;
}
