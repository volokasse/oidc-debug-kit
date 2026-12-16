import { parseWwwAuthenticate } from '../../http/http-record';
import type { DebugSnapshot, EvidenceValue, HttpView, TokenView } from '../../state/model';
import { shortList } from './helpers';

/**
 * Reads WHY an API refused a token (HTTP 401) from what it says, without knowing the API:
 *  - the standard way: `WWW-Authenticate: Bearer error="invalid_token", error_description="..."` (RFC 6750);
 *  - a JSON body with `error` / `error_description` (RFC 6749) or a stable `code` + `message` (the demo API: `invalid_audience`,
 *    `invalid_signature`...). An `error` that is just the HTTP status phrase ("Unauthorized") carries no information.
 * The description often quotes the expected value ("jwt audience invalid. expected: my-api", the jsonwebtoken wording): it is
 * extracted and compared with the claims of the token that was sent.
 */

export type Api401Kind = 'expired' | 'signature' | 'audience' | 'issuer' | 'not-before' | 'kid' | 'algorithm' | 'missing' | 'malformed' | 'other';

export interface Api401Diagnosis {
  /** Short sentences, most specific first. */
  causes: string[];
  /** Concrete next steps, matching the causes. */
  fixes: string[];
  kinds: Api401Kind[];
  evidence: Record<string, EvidenceValue>;
}

const HTTP_PHRASES = /^(bad request|unauthorized|forbidden|not found|internal server error|service unavailable)$/i;

/** Stable codes of the demo API (back/src/auth/auth-errors.ts) and common synonyms. */
const CODE_KINDS: Record<string, Api401Kind> = {
  token_expired: 'expired',
  token_not_active: 'not-before',
  invalid_signature: 'signature',
  invalid_audience: 'audience',
  invalid_issuer: 'issuer',
  unknown_signing_key: 'kid',
  invalid_algorithm: 'algorithm',
  missing_token: 'missing',
  malformed_token: 'malformed',
};

function kindFromText(text: string): Api401Kind[] {
  const kinds: Api401Kind[] = [];
  const add = (pattern: RegExp, kind: Api401Kind): void => {
    if (pattern.test(text) && !kinds.includes(kind)) {
      kinds.push(kind);
    }
  };
  add(/expired/, 'expired');
  add(/signature/, 'signature');
  add(/audience|\baud\b/, 'audience');
  add(/issuer|\biss\b/, 'issuer');
  add(/not.?before|not.?active|nbf/, 'not-before');
  add(/\bkid\b|signing key|key.*(not found|unknown)|unknown.*key/, 'kid');
  add(/algorithm|\balg\b/, 'algorithm');
  add(/malformed/, 'malformed');
  add(/no auth token|missing|no token/, 'missing');
  return kinds;
}

/** `jwt audience invalid. expected: a or b` -> ['a', 'b']. Empty when the message does not quote an expectation. */
export function expectedValuesIn(description: string | undefined): string[] {
  if (!description) {
    return [];
  }
  const match = /expected\b[^A-Za-z0-9]*(.+?)\s*$/i.exec(description);
  if (!match?.[1]) {
    return [];
  }
  return match[1]
    .split(/\s+or\s+|,\s*/i)
    .map((value) => value.replace(/^["'`\s]+|["'`\s.]+$/g, ''))
    .filter((value) => value.length > 0);
}

function sentToken(snapshot: DebugSnapshot, record: HttpView): TokenView | null {
  return record.tokenKind === 'id' ? snapshot.tokens.id : snapshot.tokens.access;
}

export function diagnoseApi401(snapshot: DebugSnapshot, record: HttpView): Api401Diagnosis {
  const challenge = parseWwwAuthenticate(record.wwwAuthenticate);
  const body = record.error;
  const bodyError = body?.error && !HTTP_PHRASES.test(body.error) ? body.error : undefined;
  const code = body?.code ?? bodyError;
  const description = challenge?.error_description ?? body?.error_description ?? body?.message;
  const text = [challenge?.error, code, description].filter(Boolean).join(' ').toLowerCase();

  const kinds: Api401Kind[] = [];
  const known = code ? CODE_KINDS[code.toLowerCase()] : undefined;
  if (known) {
    kinds.push(known);
  }
  for (const kind of kindFromText(text)) {
    if (!kinds.includes(kind)) {
      kinds.push(kind);
    }
  }

  const token = sentToken(snapshot, record);
  const causes: string[] = [];
  const fixes: string[] = [];
  const evidence: Record<string, EvidenceValue> = {
    apiError: code ?? challenge?.error ?? null,
    apiMessage: description ?? null,
  };
  const expected = expectedValuesIn(description);

  for (const kind of kinds) {
    switch (kind) {
      case 'expired':
        causes.push('token expired (TOK-SLACK / refresh)');
        break;
      case 'audience': {
        const aud = token?.aud ?? [];
        evidence['expectedAudienceByApi'] = expected.length > 0 ? shortList(expected) : null;
        evidence['tokenAudience'] = token ? shortList(aud) || 'none' : 'no token decoded';
        if (expected.length > 0 && token && aud.length > 0) {
          const contained = aud.some((value) => expected.includes(value));
          causes.push(
            contained
              ? `wrong audience according to the API, although the token aud (${shortList(aud)}) already contains the expected value (${shortList(expected)}): the API compares differently (case, trailing slash, array handling)`
              : `wrong audience: the API expects aud = ${shortList(expected)} but the token carries aud = ${shortList(aud)}`,
          );
          if (!contained) {
            fixes.push(
              `Get tokens whose aud is ${shortList(expected)} (Keycloak: audience mapper / client scope; Auth0: the \`audience\` parameter; Azure: scope api://<app>/<scope>), or fix the audience the API is configured with. Set expectedAudience: ['${expected[0]}'] in the kit config to get the same check on the client side (TOK-AUD).`,
            );
          }
        } else {
          causes.push(`wrong audience: the token carries aud = ${token ? shortList(aud) || 'none' : 'unknown'}${expected.length > 0 ? ` and the API expects ${shortList(expected)}` : ' (the API did not say which audience it expects)'}`);
          fixes.push('Compare the token aud (Tokens panel) with the audience configured in the API; set expectedAudience in the kit config to get TOK-AUD client-side.');
        }
        break;
      }
      case 'issuer': {
        evidence['expectedIssuerByApi'] = expected.length > 0 ? shortList(expected) : null;
        evidence['tokenIssuer'] = token?.iss ?? null;
        causes.push(
          expected.length > 0 && token?.iss
            ? `wrong issuer: the API expects iss = ${shortList(expected)} but the token carries iss = ${token.iss} (exact string comparison: trailing slash, http vs https, host)`
            : 'wrong issuer (TOK-ISS)',
        );
        fixes.push('Make the API issuer setting and the IdP issuer strictly identical (see TOK-ISS / DISC-ISSUER).');
        break;
      }
      case 'not-before':
        causes.push('token not active yet (clock skew between the IdP and the API, TOK-CLOCK)');
        break;
      case 'signature': {
        const kid = token?.kid;
        const jwksKids = snapshot.jwks.keys.map((key) => key.kid).filter((value): value is string => !!value);
        evidence['tokenKid'] = kid ?? null;
        evidence['tokenAlg'] = token?.alg ?? null;
        evidence['idpJwksKids'] = jwksKids.length > 0 ? shortList(jwksKids) : null;
        if (kid && jwksKids.length > 0 && !jwksKids.includes(kid)) {
          causes.push(`bad signature, and the token kid (${kid}) is NOT in the IdP's current JWKS (${shortList(jwksKids)}): key rotation, or the token comes from another realm / IdP / tenant than the one the API trusts`);
        } else if (kid && jwksKids.includes(kid)) {
          causes.push(`bad signature although the token kid (${kid}) is in the IdP's current JWKS: the API probably uses another JWKS URL / issuer, or a stale key cache`);
        } else {
          causes.push('bad signature: the API could not verify the token with the keys it trusts');
        }
        fixes.push(
          `Signature checks: (1) the API's JWKS URL / issuer must be the one that signed this token (iss = ${token?.iss ?? '?'}); (2) after a key rotation restart the API or flush its JWKS cache; (3) the token alg (${token?.alg ?? '?'}) must be allowed by the API; (4) a proxy must not alter the Authorization header.`,
        );
        break;
      }
      case 'kid': {
        const kid = token?.kid;
        evidence['tokenKid'] = kid ?? null;
        causes.push(`unknown signing key${kid ? ` (token kid ${kid})` : ''} (TOK-KID): the API's JWKS does not contain it`);
        fixes.push("Compare the token kid with the kids of the IdP's JWKS (Config panel) and with the JWKS URL the API uses; the API may cache an old key set.");
        break;
      }
      case 'algorithm':
        evidence['tokenAlg'] = token?.alg ?? null;
        causes.push(`algorithm refused by the API (token alg = ${token?.alg ?? 'unknown'})`);
        fixes.push('Check the allowed algorithms of the API (usually RS256) against the IdP signing algorithm (TOK-ALG).');
        break;
      case 'missing':
        causes.push('no token received (API-NOAUTH)');
        break;
      case 'malformed':
        causes.push('the API received something that is not a JWT (malformed token): a proxy altered it, or an opaque / truncated token was sent');
        break;
      case 'other':
        break;
    }
  }
  return { causes, fixes, kinds, evidence };
}
