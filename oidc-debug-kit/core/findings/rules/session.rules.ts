import { explainOAuthError, REFRESH_GRANT_EXPLANATION } from '../../oauth-errors';
import type { DiagnosticRule, Finding } from '../../state/model';
import { activeRefreshFailure, eventField, finding, grantOfTokenFailure, hasEvent, lastEvent, probeFor, rule, tokenCalls, apiCalls, shortList, tokenStoredAfter } from './helpers';
import { formatDuration } from '../../util';
import { diagnoseApi401 } from './api-401';

/** REF-*, SESS-*, API-* and ENV-* rules. */

export const REFRESH_RULES: DiagnosticRule[] = [
  rule('REF-NO-RT', 'refresh', 'warning', (s) => {
    const config = s.config;
    if (!s.tokens.access || s.tokens.refresh.present || !config) {
      return null;
    }
    const wantsOffline = (config.scope ?? '').split(/\s+/).includes('offline_access');
    const refreshMode = config.responseType === 'code' && config.useSilentRefresh !== true;
    if (!wantsOffline && !(refreshMode && s.lib?.automaticRefresh === 'armed')) {
      return null;
    }
    return finding('REF-NO-RT', 'warning', 'No refresh token was received', {
      detail: wantsOffline ? 'offline_access was requested, but the IdP did not return a refresh token.' : 'Automatic refresh uses the refresh_token grant but there is no refresh token.',
      hint: 'Check offline_access in scope, the refresh_token grant enabled on the client, and session/offline lifetimes at the IdP.',
      confidence: 'certain',
    });
  }),

  rule('REF-GRANT', 'refresh', 'error', (s) => {
    const failure = lastEvent(s.events, 'token_refresh_error');
    const lastOk = lastEvent(s.events, 'token_received', 'token_refreshed');
    // A failure followed by a success or a newer token is history.
    const current = (at: number) => !(lastOk && lastOk.at > at) && !tokenStoredAfter(s, at);
    const httpFail = tokenCalls(s).filter((record) => record.grantType === 'refresh_token' && record.error?.error === 'invalid_grant' && current(record.at));
    // The event also reports a failed first code exchange: it counts only when its grant is KNOWN to be refresh_token (stored in the event).
    const eventInvalid = failure && eventField(failure, 'error') === 'invalid_grant' && current(failure.at) && grantOfTokenFailure(s, failure) === 'refresh_token';
    if (!eventInvalid && httpFail.length === 0) {
      return null;
    }
    return finding('REF-GRANT', 'error', 'The refresh token was refused (invalid_grant)', {
      detail: `${REFRESH_GRANT_EXPLANATION} The library does not retry: the user has to log in again.`,
      evidence: { http: httpFail.length, libraryEvent: !!eventInvalid },
      hint: 'Causes: expired (idle / max lifespan), ALREADY USED (rotation), revoked (logout elsewhere), or two tabs refreshing in parallel.',
      confidence: 'certain',
    });
  }),

  rule('REF-NOT-ARMED', 'refresh', 'warning', (s) => {
    const access = s.tokens.access;
    const armed = s.lib?.automaticRefresh;
    // 'armed' = fine; 'unknown' = the library has no setupAutomaticSilentRefresh(): nothing can be claimed.
    if (!access || !s.lib || (armed !== 'never-armed' && armed !== 'not-armed')) {
      return null;
    }
    // Something must be refreshable: an expiry, and a way to refresh (refresh token, or the silent-refresh iframe).
    const expiresAt = s.storage?.expiresAt ?? access.libExpiresAt ?? (access.exp !== undefined ? access.exp * 1000 : undefined);
    const canRefresh = s.tokens.refresh.present || s.config?.useSilentRefresh === true || !!s.config?.silentRefreshRedirectUri;
    if (expiresAt === undefined || !canRefresh) {
      return null;
    }
    // setupAutomaticSilentRefresh() is usually called a moment after the bootstrap: leave it time before complaining.
    if (s.now - s.flags.startedAt < 5000) {
      return null;
    }
    const factor = s.config?.timeoutFactor ?? 0.75;
    const secondsLeft = Math.round((expiresAt - s.now) / 1000);
    const life = secondsLeft >= 0 ? `expires in ${formatDuration(secondsLeft)}` : `expired ${formatDuration(-secondsLeft)} ago`;
    const how = armed === 'never-armed' ? 'setupAutomaticSilentRefresh() was never called on this page load' : 'the automatic refresh was stopped (stopAutomaticRefresh() or a closed subscription)';
    return finding('REF-NOT-ARMED', 'warning', 'No automatic refresh is armed: the session will end when the access token expires', {
      detail: `${how}. The library emits token_expires at ${Math.round(factor * 100)}% of the token life on its own, but nothing listens to it, so nothing renews the token (it ${life}). Ignore this if you refresh manually on purpose.`,
      evidence: { automaticRefresh: armed, timeoutFactor: factor, refreshToken: s.tokens.refresh.present, tokenLife: life },
      hint: 'Call this.oauthService.setupAutomaticSilentRefresh() after loadDiscoveryDocumentAndTryLogin(), on EVERY page load (the subscription is not persisted), not only in the callback.',
      confidence: 'probable',
    });
  }),

  rule('REF-SILENT', 'refresh', 'error', (s) => {
    const failure = lastEvent(s.events, 'silent_refresh_error', 'silent_refresh_timeout');
    const lastOk = lastEvent(s.events, 'silently_refreshed');
    if (!failure || (lastOk && lastOk.at > failure.at)) {
      return null;
    }
    const error = eventField(failure, 'error');
    if (failure.type === 'silent_refresh_error' && error === 'login_required') {
      return finding('REF-SILENT', 'error', 'Silent refresh: the IdP sees no session (login_required)', {
        detail: explainOAuthError('login_required') ?? '',
        evidence: { error },
        hint: 'DevTools > Network: the /authorize?...prompt=none request: is the IdP session cookie sent? Third-party cookie blocking (Safari ITP, Firefox ETP, Chrome settings) is the usual cause when app and IdP are on different sites.',
        confidence: 'probable',
      });
    }
    const silentUrl = s.config?.silentRefreshRedirectUri;
    return finding('REF-SILENT', 'error', failure.type === 'silent_refresh_timeout' ? 'Silent refresh timed out' : 'Silent refresh failed', {
      detail: 'Hypotheses, most likely first: the redirect URI of the iframe is not registered at the IdP (an IdP error page loads in the iframe); the silent-refresh page is missing or starts the whole SPA in the iframe; the page CSP blocks frame-src/child-src; the IdP forbids framing (X-Frame-Options / frame-ancestors); third-party cookies are blocked; the IdP is down.',
      evidence: { event: failure.type, error: error ?? null, silentRefreshRedirectUri: silentUrl ?? null },
      confidence: 'hypothesis',
    });
  }),

  rule('REF-DEAD', 'refresh', 'info', (s) => {
    const failure = activeRefreshFailure(s);
    if (!failure) {
      return null;
    }
    const later = s.events.some((event) => event.at > failure.at && ['token_expires', 'token_received', 'token_refreshed', 'silently_refreshed'].includes(event.type));
    if (later) {
      return null;
    }
    return finding('REF-DEAD', 'info', 'Nothing is scheduled after the last refresh failure', {
      detail: 'The library does not retry and does not re-arm its timer after a failed refresh: the session ends silently when the access token expires.',
      evidence: { failedEvent: failure.type },
      hint: 'Show a "session expired" banner and send the user to the login.',
      confidence: 'certain',
    });
  }),
];

export const SESSION_RULES: DiagnosticRule[] = [
  rule('SESS-LOST', 'session', 'error', (s) => {
    if (s.oauth.status !== 'ok' || !s.flags.wasLoggedIn || s.tokens.access || s.tokens.id || s.tokens.refresh.present) {
      return null;
    }
    if (hasEvent(s.events.filter((event) => event.at >= s.flags.startedAt), 'logout')) {
      return null;
    }
    // A callback is being processed: tokens are about to arrive.
    if (s.callback?.hasCode && !hasEvent(s.events, 'token_received') && s.now - s.flags.startedAt < 15_000) {
      return null;
    }
    if (s.now - s.flags.startedAt < 2000) {
      return null;
    }
    const kind = s.lib?.storageKind ?? 'unknown';
    return finding('SESS-LOST', 'error', 'The session was lost between two visits', {
      detail: `This browser held a login before (kit marker) and no token is stored now. Storage in use: ${kind}.`,
      evidence: { storage: kind },
      hint: 'sessionStorage is per-tab and cleared when the tab closes; MemoryStorage is lost at reload; private mode / ITP may purge storage; logOut() may have been triggered (session_terminated); SSR may render "logged out" before hydration.',
      confidence: 'probable',
    });
  }),

  rule('SESS-STORAGE', 'session', 'info', (s) => {
    if (!s.lib || !s.config?.configured) {
      return null;
    }
    if (!s.env.storageWritable) {
      return finding('SESS-STORAGE', 'error', 'Browser storage is not writable', {
        detail: 'The library cannot keep tokens, nonce or PKCE verifier: login cannot work (private mode, blocked site data).',
        confidence: 'certain',
      });
    }
    const kind = s.lib.storageKind;
    const consequences: Record<string, string> = {
      sessionStorage: 'per tab, cleared when the tab closes, survives reloads; readable by any script of the page (XSS).',
      localStorage: 'shared by all tabs and persistent: tokens survive browser restarts and are readable by any script of the page (XSS exposure is long-lived).',
      memory: 'lost at every reload: the user is logged out by a refresh of the page.',
      custom: 'a custom OAuthStorage is in use.',
      unknown: 'the storage could not be identified.',
    };
    return finding('SESS-STORAGE', kind === 'localStorage' ? 'warning' : 'info', `Tokens are kept in ${kind}`, {
      detail: consequences[kind] ?? '',
      evidence: { storage: kind },
      confidence: 'certain',
    });
  }),
];

export const API_RULES: DiagnosticRule[] = [
  rule('API-NOAUTH', 'api', 'warning', (s) => {
    if (!s.lib?.hasValidAccessToken) {
      return null;
    }
    const bare = apiCalls(s).filter((record) => record.authScheme === null && record.source !== 'resource-timing');
    const last = bare[bare.length - 1];
    if (!last) {
      return null;
    }
    const causes: string[] = [];
    if (!s.lib.resourceServer.present) {
      causes.push('no OAuthModuleConfig.resourceServer (the library interceptor is not configured)');
    } else if (!s.lib.resourceServer.sendAccessToken) {
      causes.push('resourceServer.sendAccessToken is false');
    } else {
      causes.push(`URL not under resourceServer.allowedUrls (${shortList(s.lib.resourceServer.allowedUrls)})`);
    }
    return finding('API-NOAUTH', 'warning', `An API call carried no Authorization header although the user is logged in (${bare.length} call${bare.length > 1 ? 's' : ''})`, {
      detail: `Probable causes: ${causes.join('; ')}; or your own interceptor skips this URL; or the call was made before the login ended. Ignore it for a public route. What the browser really sends after a cross-origin redirect is only visible in DevTools.`,
      evidence: { example: `${last.method} ${last.url}`, source: last.source },
      confidence: 'probable',
    });
  }),

  rule('API-401', 'api', 'error', (s) => {
    const failed = apiCalls(s).filter((record) => record.status === 401);
    const last = failed[failed.length - 1];
    if (!last) {
      return null;
    }
    const diagnosis = diagnoseApi401(s, last);
    const hints = [...diagnosis.causes];
    if (last.tokenKind === 'id') {
      hints.push('the ID token was sent instead of the access token (TOK-AUD)');
    }
    if (last.tokenExpiredAtSend) {
      hints.push(`the access token was already expired when sent (${last.tokenSecondsLeft}s)`);
    }
    if (last.authScheme === null) {
      hints.push('no Authorization header was sent (API-NOAUTH)');
    }
    const generic = 'A 401 means the token was REFUSED (a 403 means it was accepted but the rights are insufficient).';
    return finding('API-401', 'error', `The API refused the token: ${last.method} ${last.url} -> 401`, {
      detail: hints.length ? `Best explanations from the evidence: ${hints.join('; ')}.` : 'Nothing abnormal on the client side: the refusal comes from the API validation (iss, aud, JWKS and its cache, server clock). Read the API logs.',
      evidence: {
        status: 401,
        tokenSent: last.tokenKind,
        wwwAuthenticate: last.wwwAuthenticate ?? 'absent or not readable (cross-origin: needs Access-Control-Expose-Headers)',
        ...diagnosis.evidence,
        count: failed.length,
      },
      hint: diagnosis.fixes.length ? `${diagnosis.fixes.join(' ')} ${generic}` : generic,
      confidence: hints.length ? 'probable' : 'hypothesis',
    });
  }),

  rule('API-403', 'api', 'warning', (s) => {
    const failed = apiCalls(s).filter((record) => record.status === 403);
    const last = failed[failed.length - 1];
    if (!last) {
      return null;
    }
    const access = s.tokens.access;
    return finding('API-403', 'warning', `The API accepted the token but refused the request: ${last.method} ${last.url} -> 403`, {
      detail: 'Compare the roles and scopes of the token with what the route requires. (Some APIs return 403 for an invalid token, or 401 for a missing role.)',
      evidence: {
        roles: access ? shortList(access.roles) || 'none' : 'no access token',
        scopes: access ? shortList(access.scopes) || 'none' : 'no access token',
        error: last.error?.error ?? last.error?.code ?? null,
        count: failed.length,
      },
      hint: 'See TOK-ROLES and TOK-SCOPE.',
      confidence: 'probable',
    });
  }),

  rule('API-CORS', 'api', 'error', (s) => {
    const failed = apiCalls(s).filter((record) => record.status === 0);
    const last = failed[failed.length - 1];
    if (!last) {
      return null;
    }
    const probe = probeFor(s, last.url);
    return finding('API-CORS', 'error', `No readable response from the API: ${last.method} ${last.url} (status 0)`, {
      detail:
        probe === 'reachable'
          ? 'The server answers a no-cors probe, so the browser blocked the response: CORS. The preflight (OPTIONS) may refuse the Authorization header (Access-Control-Allow-Headers), or a 401/403 was sent WITHOUT CORS headers (the browser then hides the real status).'
          : probe === 'unreachable'
            ? 'A no-cors probe fails too: the API is down/unreachable, or blocked (mixed content, CSP connect-src, extension).'
            : 'Reachability probe pending or not possible (origin not in the kit whitelist: add it to apiUrlPatterns).',
      evidence: { probe: probe ?? null, count: failed.length },
      hint: 'Run `curl -i -X OPTIONS` with Origin / Access-Control-Request-Headers, and look at the browser Network tab: the preflight is invisible to JavaScript.',
      confidence: probe ? 'probable' : 'hypothesis',
    });
  }),
];

export const ENV_RULES: DiagnosticRule[] = [
  rule('ENV-MIXED', 'environment', 'error', (s) => {
    const urls: Record<string, string | undefined> = {
      issuer: s.config?.issuer,
      tokenEndpoint: s.lib?.tokenEndpoint,
      loginUrl: s.lib?.loginUrl,
      api: s.kit.apiUrlPatterns.find((pattern) => pattern.startsWith('http://')),
    };
    const insecure = Object.entries(urls).filter(([, url]) => !!url && url.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(url));
    const out: Finding[] = [];
    if (s.env.protocol === 'https:' && insecure.length > 0) {
      out.push(
        finding('ENV-MIXED', 'error', 'An https page calls http endpoints: mixed content', {
          detail: 'The browser blocks the request (status 0, console message).',
          evidence: Object.fromEntries(insecure.map(([name, url]) => [name, url ?? null])),
          hint: 'Use HTTPS everywhere. If the app is served over http then upgraded by HSTS, the origin changes between departure and return (CB-STATE-MISMATCH).',
          confidence: 'certain',
        }),
      );
    }
    if (s.env.protocol === 'http:' && !s.env.isLocalhost && s.config?.requireHttps !== false) {
      out.push(
        finding('ENV-MIXED', 'warning', 'The app is served over http on a non-localhost host', {
          detail: 'The library (requireHttps) and most IdPs refuse non-HTTPS origins.',
          evidence: { origin: s.env.origin },
          confidence: 'probable',
        }),
      );
    }
    return out.length ? out : null;
  }),

  rule('ENV-INSECURE', 'environment', 'warning', (s) => {
    if (s.env.isSecureContext || s.env.isLocalhost) {
      return null;
    }
    return finding('ENV-INSECURE', 'warning', 'Not a secure context', {
      detail: 'crypto.subtle is unavailable (PKCE S256 and local signature checks need it) and some IdPs refuse the origin.',
      evidence: { origin: s.env.origin },
      hint: 'Serve the app over HTTPS.',
      confidence: 'certain',
    });
  }),
];
