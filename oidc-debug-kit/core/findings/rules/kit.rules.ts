import type { DiagnosticRule } from '../../state/model';
import { finding, rule } from './helpers';

/** KIT-* rules: the health of the kit itself and of its installation. Not in the catalogue: they stop the kit from failing silently. */

export const KIT_RULES: DiagnosticRule[] = [
  rule('KIT-OAUTH-NOT-FOUND', 'kit', 'error', (s) => {
    if (s.oauth.status !== 'not-found') {
      return null;
    }
    return finding('KIT-OAUTH-NOT-FOUND', 'error', 'The kit cannot find your OAuthService', {
      detail: s.oauth.cause ?? 'OAuthService was not resolved.',
      hint: 'OAuthService must be provided in the ROOT injector (provideOAuthClient() / OAuthModule.forRoot() with provideHttpClient()). For a custom wrapper use the `oauthService: () => ...` option.',
      confidence: 'certain',
    });
  }),

  rule('KIT-INTERCEPTOR', 'kit', 'warning', (s) => {
    const flags = s.flags;
    if (flags.interceptorSeen) {
      return null;
    }
    const waitedSinceOAuth = flags.firstOAuthActivityAt !== undefined && s.now - flags.firstOAuthActivityAt > s.kit.interceptorWarningAfterMs;
    const untracked = flags.untrackedRequests > 0 && s.now - flags.startedAt > s.kit.interceptorWarningAfterMs;
    const patchedTraffic = flags.patchActive && s.http.filter((record) => record.source === 'fetch' || record.source === 'xhr').length;
    if (patchedTraffic && (waitedSinceOAuth || untracked || s.now - flags.startedAt > s.kit.interceptorWarningAfterMs)) {
      // HttpClient traffic is NOT lost: it is seen through XHR/fetch by the optional patch. Only the details that need the
      // request object are missing (grant_type / code fingerprint of /token calls, the final headers after other interceptors).
      return finding('KIT-INTERCEPTOR', 'info', 'Traffic is seen only through the fetch/XHR patch: add the interceptor for full detail', {
        detail: `${patchedTraffic} request${patchedTraffic > 1 ? 's were' : ' was'} recorded by the patchFetchXhr hook, none by oidcDebugInterceptor. The Network panel works, but the patch cannot see the final Authorization header set by later interceptors, nor the /token request body: CB-CODE-REUSE and REF-GRANT cannot tell a refresh from a code exchange.`,
        evidence: { interceptorSeen: false, patchFetchXhr: true, patchedRequests: patchedTraffic },
        hint: 'provideHttpClient(withInterceptors([/* your interceptors */, oidcDebugInterceptor])): put it LAST so it sees the final Authorization header.',
        confidence: 'certain',
      });
    }
    if (!waitedSinceOAuth && !untracked) {
      return null;
    }
    return finding('KIT-INTERCEPTOR', 'warning', 'Interceptor not registered: HTTP calls made through HttpClient are not observed', {
      detail: `The library already made HTTP calls (${flags.firstOAuthActivityAt !== undefined ? 'OAuth events were received' : 'the browser saw requests'}) but oidcDebugInterceptor never ran. The Network panel, API-* and CB-TOKEN-* findings stay empty until it is registered.`,
      evidence: { interceptorSeen: false, patchFetchXhr: flags.patchActive, untrackedRequests: flags.untrackedRequests },
      hint: 'provideHttpClient(withInterceptors([/* your interceptors */, oidcDebugInterceptor])): put it LAST so it sees the final Authorization header. For raw fetch/axios calls, set patchFetchXhr: true.',
      confidence: 'certain',
    });
  }),

  rule('KIT-DEGRADED', 'kit', 'warning', (s) => {
    if (s.degraded.length === 0) {
      return null;
    }
    return finding('KIT-DEGRADED', 'warning', 'Some parts of the kit were switched off after repeated errors', {
      detail: s.degraded.join(', '),
      hint: 'The host application is not affected. Please report the labels above.',
      confidence: 'certain',
    });
  }),
];
