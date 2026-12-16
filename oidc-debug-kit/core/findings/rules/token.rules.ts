import { isoTime } from '../../util';
import type { DiagnosticRule, Finding, TokenView } from '../../state/model';
import { apiCalls, finding, hasEvent, rule, shortList } from './helpers';

/** TOK-* rules: what the tokens say, compared with the config, the discovery document, the JWKS and the clock. */

const GRAPH_AUDIENCE = '00000003-0000-0000-c000-000000000000';
const SKIP_SCOPES = new Set(['openid', 'offline_access']);

function tokenLabel(token: TokenView): string {
  return token.kind === 'access' ? 'access token' : 'ID token';
}

export const TOKEN_RULES: DiagnosticRule[] = [
  rule('TOK-NONE', 'tokens', 'info', (s) => {
    if (s.oauth.status !== 'ok' || !s.config?.configured || s.tokens.access || s.tokens.id) {
      return null;
    }
    const wasLoggedIn = s.flags.wasLoggedIn || hasEvent(s.events, 'token_received');
    return finding('TOK-NONE', wasLoggedIn ? 'warning' : 'info', wasLoggedIn ? 'No token any more, but this browser was logged in before' : 'No token: anonymous', {
      detail: wasLoggedIn ? 'See SESS-LOST, REF-GRANT and the Events timeline for what happened.' : 'Nothing is stored: the user is not logged in.',
      confidence: 'certain',
    });
  }),

  rule('TOK-OPAQUE', 'tokens', 'warning', (s) => {
    const access = s.tokens.access;
    if (!access || access.format === 'jwt') {
      return null;
    }
    return finding('TOK-OPAQUE', 'warning', `The access token is ${access.format === 'jwe' ? 'encrypted (JWE)' : 'opaque'}`, {
      detail: 'It cannot be read in the browser. If your API expects a JWT, the IdP issued a token for another resource.',
      evidence: { format: access.format, length: access.length },
      hint: 'Auth0: pass `audience` in customQueryParams. Azure: request a scope like api://<app-id>/<scope>. Otherwise the API must use token introspection.',
      confidence: 'certain',
    });
  }),

  rule('TOK-ALG', 'tokens', 'error', (s) => {
    const out: Finding[] = [];
    const allowed = s.discovery.doc?.['id_token_signing_alg_values_supported'];
    for (const token of [s.tokens.access, s.tokens.id]) {
      if (!token?.alg) {
        continue;
      }
      if (token.alg.toLowerCase() === 'none') {
        out.push(finding('TOK-ALG', 'error', `The ${tokenLabel(token)} is unsigned (alg=none)`, { detail: 'Any API must reject it.', evidence: { alg: token.alg }, confidence: 'certain' }));
      } else if (/^HS/i.test(token.alg)) {
        out.push(
          finding('TOK-ALG', 'warning', `The ${tokenLabel(token)} uses a shared-secret algorithm (${token.alg})`, {
            detail: 'It cannot be verified with the public JWKS.',
            evidence: { alg: token.alg },
            hint: 'Prefer RS256/ES256.',
            confidence: 'certain',
          }),
        );
      } else if (token.kind === 'id' && Array.isArray(allowed) && !allowed.includes(token.alg)) {
        out.push(
          finding('TOK-ALG', 'warning', `ID token alg ${token.alg} is not in id_token_signing_alg_values_supported`, {
            evidence: { alg: token.alg, supported: shortList(allowed.map(String)) },
            confidence: 'probable',
          }),
        );
      }
    }
    return out.length ? out : null;
  }),

  rule('TOK-KID', 'tokens', 'error', (s) => {
    if (s.jwks.status !== 'ok') {
      return null;
    }
    const kids = s.jwks.keys.map((key) => key.kid).filter((kid): kid is string => !!kid);
    const out: Finding[] = [];
    for (const token of [s.tokens.access, s.tokens.id]) {
      if (!token || token.format !== 'jwt') {
        continue;
      }
      if (token.kid && !kids.includes(token.kid)) {
        out.push(
          finding('TOK-KID', 'error', `The ${tokenLabel(token)} was signed with a key that is not in the current JWKS`, {
            detail: 'Key rotation, wrong IdP/tenant, or a token from another environment. If the CURRENT JWKS has the key but the API answers 401, the API cache is stale (invisible from here).',
            evidence: { kid: token.kid, jwksKids: shortList(kids) },
            confidence: 'certain',
          }),
        );
      } else if (!token.kid && kids.length > 1) {
        out.push(finding('TOK-KID', 'warning', `The ${tokenLabel(token)} has no kid but the JWKS has ${kids.length} keys`, { evidence: { jwksKeys: kids.length }, confidence: 'probable' }));
      }
    }
    return out.length ? out : null;
  }),

  rule('TOK-CLOCK', 'tokens', 'warning', (s) => {
    const out: Finding[] = [];
    for (const token of [s.tokens.access, s.tokens.id]) {
      if (!token || token.format !== 'jwt' || token.iat === undefined) {
        continue;
      }
      // stored_at - iat: > 0 browser clock AHEAD of the IdP, < 0 BEHIND (the margin of a few hundred ms is network latency).
      if (token.storedAt !== undefined) {
        const skewSeconds = Math.round((token.storedAt - token.iat * 1000) / 1000);
        const abs = Math.abs(skewSeconds);
        if (abs > 30) {
          out.push(
            finding('TOK-CLOCK', abs >= 300 ? 'error' : 'warning', `Clock skew of ${skewSeconds}s between the browser and the IdP (${tokenLabel(token)})`, {
              detail: skewSeconds < 0 ? 'The token was issued "in the future" from the browser point of view: "Token has expired" / "not active" errors.' : 'The browser clock is ahead of the IdP.',
              evidence: { skewSeconds, iat: isoTime(token.iat * 1000), storedAt: isoTime(token.storedAt) },
              hint: 'Synchronise the clocks (NTP; VM/WSL/Docker after sleep). The API needs a clock tolerance (clockTolerance 30-60 s) too.',
              confidence: 'probable',
            }),
          );
          continue;
        }
      }
      if (token.iat * 1000 > s.now + 30_000) {
        out.push(finding('TOK-CLOCK', 'error', `The ${tokenLabel(token)} was issued in the future`, { evidence: { iat: isoTime(token.iat * 1000), now: isoTime(s.now) }, confidence: 'certain' }));
      }
    }
    return out.length ? out : null;
  }),

  rule('TOK-SLACK', 'tokens', 'warning', (s) => {
    const access = s.tokens.access;
    if (!access || !s.lib?.hasValidAccessToken) {
      return null;
    }
    const expMs = access.exp !== undefined ? access.exp * 1000 : access.libExpiresAt;
    if (expMs === undefined || s.now <= expMs) {
      return null;
    }
    const effective = s.config?.clockSkewInSec;
    return finding('TOK-SLACK', 'warning', 'The library still considers the expired access token valid', {
      detail: `hasValidAccessToken() tolerates clockSkewInSec after expiry (${effective === undefined ? '600 s default' : effective + ' s'}). Requests sent now get 401 token_expired.`,
      evidence: { expiredSinceSeconds: Math.round((s.now - expMs) / 1000), clockSkewInSec: effective ?? 600 },
      hint: 'Set clockSkewInSec (30-60); refresh before exp; never send an expired token.',
      confidence: 'certain',
    });
  }),

  rule('TOK-NO-EXP', 'tokens', 'error', (s) => {
    if (!s.tokens.access || !s.storage || s.storage.expiresAt !== undefined) {
      return null;
    }
    return finding('TOK-NO-EXP', 'error', 'The library never learned when the access token expires', {
      detail: 'The /token response had no expires_in (and no fallbackAccessTokenExpirationTimeInSec): expires_at is missing, so the library will never see this token expire or refresh it.',
      hint: 'Make the IdP return expires_in, or set fallbackAccessTokenExpirationTimeInSec.',
      confidence: 'certain',
    });
  }),

  rule('TOK-AUD', 'tokens', 'error', (s) => {
    const out: Finding[] = [];
    const clientId = s.config?.clientId;
    const id = s.tokens.id;
    if (id?.format === 'jwt' && clientId && id.aud.length > 0 && !id.aud.includes(clientId)) {
      out.push(
        finding('TOK-AUD', 'error', 'The ID token audience does not contain the clientId', {
          detail: 'The library rejects it ("Wrong audience").',
          evidence: { aud: shortList(id.aud), clientId },
          confidence: 'certain',
        }),
      );
    }
    const access = s.tokens.access;
    if (access?.format === 'jwt') {
      const expected = s.kit.expectedAudience;
      if (expected.length > 0) {
        if (!access.aud.some((value) => expected.includes(value))) {
          out.push(
            finding('TOK-AUD', 'error', 'The access token audience is not the one your API expects', {
              detail: 'The API will answer 401 invalid_audience.',
              evidence: { aud: shortList(access.aud), expected: shortList(expected) },
              hint: 'Ask the IdP for the audience of your API: Keycloak audience mapper, Auth0 `audience`, Azure scope api://<app>/<scope>.',
              confidence: 'certain',
            }),
          );
        }
      } else if (access.aud.length > 0 && (access.aud.every((value) => value === clientId) || access.aud.includes('account') || access.aud.includes(GRAPH_AUDIENCE))) {
        out.push(
          finding('TOK-AUD', 'warning', 'The access token audience looks like the default one, not your API', {
            detail: 'aud = the client id / "account" (Keycloak default) / Microsoft Graph. Set `expectedAudience` in the kit config to turn this into a precise check.',
            evidence: { aud: shortList(access.aud) },
            confidence: 'hypothesis',
          }),
        );
      }
    }
    const idSentToApi = apiCalls(s).filter((record) => record.tokenKind === 'id');
    if (idSentToApi.length > 0) {
      out.push(
        finding('TOK-AUD', 'error', 'The ID token is being sent to the API', {
          detail: 'The API expects the ACCESS token: the ID token has the client as audience.',
          evidence: { calls: idSentToApi.length, example: idSentToApi[idSentToApi.length - 1]?.url ?? null },
          confidence: 'certain',
        }),
      );
    }
    return out.length ? out : null;
  }),

  rule('TOK-ISS', 'tokens', 'error', (s) => {
    const values: Record<string, string> = {};
    const configured = s.lib?.configuredIssuer ?? s.config?.issuer;
    if (configured) {
      values['config.issuer'] = configured;
    }
    const doc = s.discovery.doc?.['issuer'];
    if (typeof doc === 'string') {
      values['discovery.issuer'] = doc;
    }
    if (s.tokens.id?.iss) {
      values['id_token.iss'] = s.tokens.id.iss;
    }
    if (s.tokens.access?.iss) {
      values['access_token.iss'] = s.tokens.access.iss;
    }
    if (s.kit.expectedIssuer) {
      values['api.expectedIssuer'] = s.kit.expectedIssuer;
    }
    const distinct = new Set(Object.values(values));
    if (distinct.size <= 1) {
      return null;
    }
    // The DISC-ISSUER rule already reports config vs discovery: here only the token-related differences.
    const tokenSide = ['id_token.iss', 'access_token.iss', 'api.expectedIssuer'].filter((key) => key in values);
    if (tokenSide.length === 0) {
      return null;
    }
    return finding('TOK-ISS', 'error', 'The issuer is not the same everywhere', {
      detail: 'Issuers are compared as exact strings (a trailing slash is enough to fail). Azure: v1 sts.windows.net vs v2 login.microsoftonline.com/<tenant>/v2.0.',
      evidence: values,
      hint: 'Use the SAME string in the client config, at the IdP and in the API.',
      confidence: 'certain',
    });
  }),

  rule('TOK-SCOPE', 'tokens', 'warning', (s) => {
    const out: Finding[] = [];
    const access = s.tokens.access;
    const requested = (s.config?.scope ?? '').split(/\s+/).filter((scope) => scope && !SKIP_SCOPES.has(scope));
    const granted = s.lib?.grantedScopes ?? (access?.scopes.length ? access.scopes : null);
    if (access && granted && requested.length > 0) {
      const missing = requested.filter((scope) => !granted.includes(scope) && !(access.scopes.includes(scope)));
      if (missing.length > 0) {
        out.push(
          finding('TOK-SCOPE', 'warning', 'Some requested scopes were not granted', {
            detail: 'Consent, client permissions or a scope not exposed by the IdP. The API will answer 403 insufficient_scope. (The /token response may omit `scope` when identical: absence is not a refusal.)',
            evidence: { missing: shortList(missing), granted: shortList(granted) },
            confidence: 'probable',
          }),
        );
      }
    }
    const required = s.kit.expectedScopes;
    if (access && required.length > 0) {
      const missing = required.filter((scope) => !access.scopes.includes(scope));
      if (missing.length > 0) {
        out.push(
          finding('TOK-SCOPE', 'error', 'The access token lacks scopes your API requires', {
            evidence: { missing: shortList(missing), tokenScopes: shortList(access.scopes) },
            confidence: 'certain',
          }),
        );
      }
    }
    return out.length ? out : null;
  }),

  rule('TOK-ROLES', 'tokens', 'warning', (s) => {
    const access = s.tokens.access;
    const id = s.tokens.id;
    const path = s.kit.rolesClaimPath;
    const out: Finding[] = [];
    if (access?.format === 'jwt' && access.roles.length === 0) {
      const candidates = access.roleCandidates.filter((candidate) => candidate.path !== path);
      if (candidates.length > 0) {
        out.push(
          finding('TOK-ROLES', 'warning', `No roles at "${path}" in the access token, but other claims look like roles`, {
            evidence: Object.fromEntries(candidates.map((candidate) => [candidate.path, shortList(candidate.values)])),
            hint: 'Set `rolesClaimPath` to the right path (Keycloak realm_access.roles, Azure roles, Auth0 namespaced claim). Keycloak: enable "Add to access token" on the mapper.',
            confidence: 'probable',
          }),
        );
      } else if (id?.format === 'jwt' && id.roles.length > 0) {
        out.push(
          finding('TOK-ROLES', 'warning', 'Roles are in the ID token but not in the access token', {
            detail: 'The API only sees the access token: it will answer 403 insufficient_role.',
            evidence: { idTokenRoles: shortList(id.roles) },
            hint: 'Add the roles claim to the ACCESS token at the IdP.',
            confidence: 'certain',
          }),
        );
      }
    }
    return out.length ? out : null;
  }),

  rule('TOK-SIZE', 'tokens', 'warning', (s) => {
    const access = s.tokens.access;
    if (!access || access.headerBytes <= 4096) {
      return null;
    }
    const error = access.headerBytes > 8192;
    return finding('TOK-SIZE', error ? 'error' : 'warning', `The access token is large: ${access.headerBytes} bytes in the Authorization header`, {
      detail: 'Proxies and servers limit header size (about 8 KB for nginx/Apache lines; Node 16 KB for all headers): expect 400 "Request Header Or Cookie Too Large", 431 or 502. Limits are infrastructure-specific: verify yours.',
      evidence: { bytes: access.headerBytes, biggestClaims: shortList(access.topClaims.map((claim) => `${claim.name}=${claim.bytes}B`)) },
      hint: 'Reduce groups/roles (filter at the IdP); never copy the token into a cookie.',
      confidence: 'certain',
    });
  }),
];
