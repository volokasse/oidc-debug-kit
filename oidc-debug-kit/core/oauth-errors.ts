/** Dictionary of OAuth `error` codes shown next to every occurrence (RFC 6749 / 6750 / OIDC core). */
export const OAUTH_ERROR_DICTIONARY: Record<string, string> = {
  invalid_request: 'missing or malformed parameter (code_challenge required, redirect_uri absent...) - see CFG-REDIRECT and the authorization request in the Network tab',
  invalid_client: 'unknown client, or a secret is required (client registered as confidential instead of public/SPA) - see CB-TOKEN-ERROR',
  invalid_grant: 'code expired or replayed, redirect_uri differs from the one used at /authorize, wrong/missing PKCE verifier, or refresh token expired/rotated/revoked - see CB-CODE-REUSE, CB-PKCE-MISSING, REF-GRANT',
  unauthorized_client: 'this grant is not enabled for the client - compare grant_types_supported in the Config & discovery tab',
  unsupported_grant_type: 'this grant is not enabled for the client',
  invalid_scope: 'unknown scope, or a refresh sent the full configured scope - see CFG-SCOPE',
  access_denied: 'the user, the consent or a policy refused',
  unsupported_response_type: 'responseType not allowed for this client - see CFG-RESPONSETYPE',
  login_required: 'no IdP session visible from the iframe (cookie missing/expired, or third-party cookies blocked) - see REF-SILENT',
  interaction_required: 'the IdP needs user interaction, impossible with prompt=none',
  consent_required: 'the IdP needs a consent, impossible with prompt=none',
  account_selection_required: 'several accounts: the IdP needs a choice, impossible with prompt=none',
  server_error: 'the IdP failed: retry, do not debug the client',
  temporarily_unavailable: 'the IdP is overloaded or down: retry',
  invalid_token: 'RFC 6750: the API refused the access token - see API-401',
  insufficient_scope: 'RFC 6750: the token is valid but lacks a scope - see API-403, TOK-SCOPE',
};

/** Returns the usual causes of an OAuth `error` code, or `undefined` when unknown. */
export function explainOAuthError(code: string | undefined): string | undefined {
  return code ? OAUTH_ERROR_DICTIONARY[code] : undefined;
}

/** `invalid_grant` of a failed REFRESH (grant_type=refresh_token). */
export const REFRESH_GRANT_EXPLANATION =
  'refresh token expired (idle or maximum lifetime), revoked, already used (rotation with reuse detection, e.g. two tabs refreshing), or the IdP session ended (SSO max lifetime); check offline_access in the scope - see REF-GRANT';

/** `invalid_grant` of a failed first CODE EXCHANGE (grant_type=authorization_code). */
export const CODE_EXCHANGE_GRANT_EXPLANATION = 'code expired or already used (replayed callback URL), redirect_uri differs from the one used at /authorize, or wrong/missing PKCE verifier - see CB-CODE-REUSE, CB-PKCE-MISSING';

/** `explainOAuthError` that knows the failed grant (`invalid_grant` differs for a refresh and a code exchange); generic when unknown. */
export function explainOAuthErrorForGrant(code: string | undefined, grant: string | undefined): string | undefined {
  if (code === 'invalid_grant') {
    if (grant === 'refresh_token') {
      return REFRESH_GRANT_EXPLANATION;
    }
    if (grant === 'authorization_code') {
      return CODE_EXCHANGE_GRANT_EXPLANATION;
    }
  }
  return explainOAuthError(code);
}

/** Swaps the generic `invalid_grant` text of an event summary for the one of the grant that failed. */
export function refineGrantSummary(summary: string, grant: string | undefined): string {
  const generic = OAUTH_ERROR_DICTIONARY['invalid_grant'] ?? '';
  const specific = explainOAuthErrorForGrant('invalid_grant', grant);
  return generic && specific && specific !== generic && summary.includes(generic) ? summary.replace(generic, specific) : summary;
}
