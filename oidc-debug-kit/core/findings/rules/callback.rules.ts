import { explainOAuthError, explainOAuthErrorForGrant } from '../../oauth-errors';
import type { DiagnosticRule } from '../../state/model';
import { eventField, finding, lastEvent, probeFor, rule, tokenCalls } from './helpers';

/** CB-* rules: the return from the IdP (callback URL) and the code -> token exchange. */

export const CALLBACK_RULES: DiagnosticRule[] = [
  rule('CB-ERROR-PARAMS', 'callback', 'error', (s) => {
    const callback = s.callback;
    const codeError = lastEvent(s.events, 'code_error');
    const error = callback?.error ?? eventField(codeError, 'error');
    if (!error) {
      return null;
    }
    const description = callback?.errorDescription ?? eventField(codeError, 'error_description');
    return finding('CB-ERROR-PARAMS', 'error', `The IdP refused the authorization request: ${error}`, {
      detail: [description, explainOAuthError(error)].filter(Boolean).join(' - '),
      evidence: { error, error_description: description ?? null, error_uri: callback?.errorUri ?? null, url: callback?.loadUrl ?? null },
      hint: 'Fix the cause at the IdP or in the request parameters (see the OAuth error dictionary in the Events panel).',
      confidence: 'certain',
    });
  }),

  rule('CB-STATE-MISSING', 'callback', 'error', (s) => {
    const callback = s.callback;
    if (!callback?.hasCode || callback.hasState) {
      return null;
    }
    return finding('CB-STATE-MISSING', 'error', 'The callback has a code but no state: the library silently ignores it', {
      detail: 'tryLoginCodeFlow() returns without any event and without calling /token when `state` is missing.',
      evidence: { url: callback.loadUrl },
      hint: 'A proxy, redirect (HTTP to HTTPS, www) or intermediate page dropped `state`: follow the redirects of the callback.',
      confidence: 'certain',
    });
  }),

  rule('CB-STATE-MISMATCH', 'callback', 'error', (s) => {
    const callback = s.callback;
    const libEvent = lastEvent(s.events, 'invalid_nonce_in_state');
    const mismatch = callback?.hasCode && callback.hasState && (callback.stateMatchesNonce === false || !callback.nonceInStorageAtLoad);
    if (!libEvent && !mismatch) {
      return null;
    }
    return finding('CB-STATE-MISMATCH', 'error', 'The returned state does not match the nonce stored before the redirect', {
      detail: callback && !callback.nonceInStorageAtLoad
        ? 'There was NO nonce in the storage when the page loaded.'
        : 'The nonce in `state` differs from the stored one (a concurrent login overwrote it?).',
      evidence: { nonceInStorageAtLoad: callback?.nonceInStorageAtLoad ?? null, stateMatchesNonce: callback?.stateMatchesNonce ?? null, libraryEvent: !!libEvent },
      hint: 'The storage was emptied or is not the same at the return: another tab, private mode, a DIFFERENT ORIGIN between departure and return (localhost vs 127.0.0.1, www, http vs https), or two logins in parallel (silent-refresh iframe during a login).',
      confidence: libEvent ? 'certain' : 'probable',
    });
  }),

  rule('CB-PKCE-MISSING', 'callback', 'error', (s) => {
    const callback = s.callback;
    if (!callback?.hasCode || callback.verifierInStorageAtLoad || s.config?.disablePKCE === true) {
      return null;
    }
    return finding('CB-PKCE-MISSING', 'error', 'Callback with a code but no PKCE verifier in the storage', {
      detail: 'The library will call /token WITHOUT code_verifier (only a console warning) and the IdP will answer invalid_grant / invalid_request.',
      evidence: { verifierInStorageAtLoad: false },
      hint: 'Same causes as CB-STATE-MISMATCH: the storage the login started in is not the one read at the return.',
      confidence: 'certain',
    });
  }),

  rule('CB-CODE-REUSE', 'callback', 'error', (s) => {
    const seen = new Map<string, number>();
    let afterReload = 0;
    for (const record of tokenCalls(s)) {
      if (record.grantType === 'authorization_code' && record.codeFingerprint) {
        // +1 when an EARLIER page load of this tab already exchanged this very code (the kit remembers fingerprints in sessionStorage).
        const earlier = record.codeSeenOnEarlierLoad === true && !seen.has(record.codeFingerprint) ? 1 : 0;
        afterReload += earlier;
        seen.set(record.codeFingerprint, (seen.get(record.codeFingerprint) ?? 0) + 1 + earlier);
      }
    }
    const replayed = [...seen].filter(([, count]) => count > 1);
    if (replayed.length === 0) {
      return null;
    }
    return finding('CB-CODE-REUSE', 'error', 'The same authorization code was sent to /token more than once', {
      detail: afterReload > 0
        ? 'This page load replayed a callback URL whose code was already exchanged by an earlier load of this tab (reload, back button, history restore). A code is single-use: the second exchange is refused (invalid_grant), sometimes revoking what the first one issued.'
        : 'A code is single-use: the second exchange is refused (invalid_grant), sometimes revoking what the first one issued.',
      evidence: { replayedCodes: replayed.length, maxAttempts: Math.max(...replayed.map(([, count]) => count)), replayedAfterReload: afterReload > 0 },
      hint: 'Initialise OIDC ONCE (memoised promise): not APP_INITIALIZER + guard + callback component together; beware of hot reload. After the login, leave the callback URL (navigate to a clean route) so a reload does not replay it.',
      confidence: 'certain',
    });
  }),

  rule('CB-TOKEN-ERROR', 'callback', 'error', (s) => {
    const failed = tokenCalls(s).filter((record) => record.grantType === 'authorization_code' && record.status !== null && record.status >= 400);
    const record = failed[failed.length - 1];
    if (!record) {
      return null;
    }
    const code = record.error?.error;
    return finding('CB-TOKEN-ERROR', 'error', `The code -> token exchange was refused (HTTP ${record.status}${code ? ', ' + code : ''})`, {
      detail: [record.error?.error_description, explainOAuthErrorForGrant(code, 'authorization_code')].filter(Boolean).join(' - '),
      evidence: {
        status: record.status,
        error: code ?? null,
        redirect_uri: record.redirectUri ?? null,
        client_id: record.clientId ?? null,
        code_verifier_sent: record.hasCodeVerifier ?? null,
      },
      hint: 'invalid_grant: code expired/replayed, redirect_uri different from the one used at /authorize, or PKCE. invalid_client: the client is registered as confidential (needs a secret) instead of public/SPA.',
      confidence: 'certain',
    });
  }),

  rule('CB-TOKEN-CORS', 'callback', 'error', (s) => {
    const failed = tokenCalls(s).filter((record) => record.status === 0);
    const record = failed[failed.length - 1];
    if (!record) {
      return null;
    }
    const probe = probeFor(s, record.url);
    if (probe === 'reachable') {
      return finding('CB-TOKEN-CORS', 'error', '/token is blocked by CORS', {
        detail: 'The request got no readable response, yet the server answers a no-cors probe: the browser refused the response (or the preflight).',
        evidence: { url: record.url, probe },
        hint: 'Allow the origin of the app at the IdP: Keycloak "Web origins", Auth0 "Allowed Web Origins", Okta "Trusted Origins", Azure: register the redirect URI as a SPA platform.',
        confidence: 'probable',
      });
    }
    return finding('CB-TOKEN-CORS', 'error', '/token did not answer', {
      detail: probe === 'unreachable' ? 'A no-cors probe fails too: network, DNS, mixed content, CSP connect-src or an extension.' : 'No response; the reachability probe is pending or was not possible.',
      evidence: { url: record.url, probe: probe ?? null },
      hint: 'Check the Network tab of the browser DevTools (the CORS preflight is invisible to JavaScript).',
      confidence: 'hypothesis',
    });
  }),
];
