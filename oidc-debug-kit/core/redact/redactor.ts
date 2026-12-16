import { Dict, fnv1a, isRecord } from '../util';

/**
 * ONE place decides what may leave the kit (screen copy, clipboard, file). Every export goes through
 * `scrubDeep`/`redactClaims`, so a new field added by mistake still cannot leak a token.
 *
 * Policies (config `redact`):
 *  - `strict` (default): tokens and secrets are never exported; personal claims (email, name...) are masked in exports.
 *  - `relaxed`: same, but personal claims are exported as they are (useful when the claims ARE the bug).
 * There is deliberately no policy that exports a raw token: revealing one is a separate, explicit, timed UI action.
 */
export type RedactPolicy = 'strict' | 'relaxed';

/** Query / fragment / form parameters whose value must never be shown in clear. */
export const SECRET_PARAMS: readonly string[] = [
  'code', 'state', 'nonce', 'session_state', 'id_token_hint', 'access_token', 'id_token', 'refresh_token',
  'code_verifier', 'client_secret', 'assertion', 'token', 'password',
];

/** Claims holding personal data: masked in exports (still visible on screen). */
export const PII_CLAIMS: readonly string[] = [
  'email', 'name', 'given_name', 'family_name', 'middle_name', 'nickname', 'preferred_username', 'phone_number',
  'address', 'birthdate', 'upn', 'unique_name', 'picture', 'profile', 'website',
];

/** Identifiers shortened to 8 characters in exports. */
const TRUNCATED_CLAIMS: readonly string[] = ['sub', 'oid', 'sid'];

const JWT_PATTERN = /eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
const BEARER_PATTERN = /\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi;
/** `?code=VALUE`, `&refresh_token=VALUE`, `#access_token=VALUE` inside any text (a URL put in a message, a finding...). */
const SECRET_PARAM_IN_TEXT = new RegExp(`([?&#](?:${SECRET_PARAMS.join('|')})=)([^&#\\s"']{4,})`, 'gi');

/** Short non-reversible tag of a value (8 hex digits): lets two values be compared without keeping either of them. */
export function fingerprintOf(value: string): string {
  return fnv1a(value);
}

/** Output of `maskValue` / `maskToken` / `maskOpaque`: masking it again would replace the REAL length by the length of the mask. */
const ALREADY_MASKED = /(?:…|^)\(len=\d+(?:, fp=[0-9a-f]+)?\)$/;

export function isMasked(value: string): boolean {
  return ALREADY_MASKED.test(value);
}

/** `abc…(len=43)`: the length and at most 3 characters, enough to tell two values apart, not enough to use one. Idempotent. */
export function maskValue(value: string, keep = 3): string {
  if (isMasked(value)) {
    return value;
  }
  const visible = Math.min(keep, Math.floor(value.length / 3));
  return `${value.slice(0, visible)}…(len=${value.length})`;
}

/** Display form of a token: first characters + length + fingerprint, never the whole value. */
export function maskToken(token: string): string {
  if (isMasked(token)) {
    return token;
  }
  return `${token.slice(0, 6)}…(len=${token.length}, fp=${fingerprintOf(token)})`;
}

/** Refresh tokens and verifiers: nothing of the value, only its size and fingerprint. */
export function maskOpaque(value: string): string {
  if (isMasked(value)) {
    return value;
  }
  return `(len=${value.length}, fp=${fingerprintOf(value)})`;
}

export function maskEmail(value: string): string {
  const [local = '', domain = ''] = value.split('@');
  if (!domain) {
    return maskValue(value, 2);
  }
  const domainParts = domain.split('.');
  const tld = domainParts.length > 1 ? domainParts[domainParts.length - 1] : '';
  return `${local.slice(0, 1)}***@${domain.slice(0, 1)}***${tld ? '.' + tld : ''}`;
}

function maskParam(key: string, value: string): string {
  if (key === 'code_verifier' || key === 'client_secret' || key === 'password' || key === 'refresh_token') {
    return maskOpaque(value);
  }
  return maskValue(value);
}

/** Masks the secret parameters of a URL (query AND fragment). Unparseable input gets a regex pass. */
export function maskUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url, 'http://odk.invalid');
  } catch {
    return url.replace(/([?&#](?:code|state|nonce|access_token|id_token|refresh_token|code_verifier)=)[^&#]*/g, '$1…');
  }
  const mask = (params: URLSearchParams): string => {
    const parts: string[] = [];
    params.forEach((value, key) => {
      const lower = key.toLowerCase();
      const shown = SECRET_PARAMS.includes(lower) && value ? maskParam(lower, value) : value;
      parts.push(`${key}=${shown}`);
    });
    return parts.join('&');
  };
  const search = parsed.search ? '?' + mask(new URLSearchParams(parsed.search)) : '';
  const hash = parsed.hash.includes('=') ? '#' + mask(new URLSearchParams(parsed.hash.slice(1))) : parsed.hash;
  const relative = !/^[a-z][a-z0-9+.-]*:/i.test(url);
  return relative ? `${parsed.pathname}${search}${hash}` : `${parsed.origin}${parsed.pathname}${search}${hash}`;
}

/** Masks personal data and shortens identifiers of a decoded claims object (deep). */
export function redactClaims(claims: Dict, policy: RedactPolicy, extraPii: readonly string[] = []): Dict {
  const pii = new Set([...PII_CLAIMS, ...extraPii]);
  const walk = (value: unknown, key: string | undefined, depth: number): unknown => {
    if (key !== undefined && TRUNCATED_CLAIMS.includes(key) && typeof value === 'string') {
      return value.length > 8 ? `${value.slice(0, 8)}…` : value;
    }
    if (key !== undefined && pii.has(key) && policy === 'strict') {
      if (typeof value === 'string') {
        return value.includes('@') ? maskEmail(value) : maskValue(value, 1);
      }
      return value === undefined || value === null ? value : '[masked]';
    }
    if (depth > 6) {
      return '[…]';
    }
    if (Array.isArray(value)) {
      return value.map((item) => walk(item, undefined, depth + 1));
    }
    if (isRecord(value)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k, depth + 1)]));
    }
    return value;
  };
  return walk(claims, undefined, 0) as Dict;
}

/**
 * Last line of defence, applied to everything that is exported: JWT-shaped strings and `Bearer xxx` are replaced,
 * values under secret keys are masked. It does not rely on callers having masked their data.
 */
export function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value
      .replace(JWT_PATTERN, (match) => `[jwt len=${match.length}]`)
      .replace(BEARER_PATTERN, '$1 [masked]')
      .replace(SECRET_PARAM_IN_TEXT, (_match, name: string, secret: string) => `${name}${maskParam(name.slice(1, -1).toLowerCase(), secret)}`);
  }
  if (depth > 8) {
    return '[…]';
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubDeep(item, depth + 1));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SECRET_PARAMS.includes(key.toLowerCase()) && typeof item === 'string' && item.length > 0
          ? maskParam(key.toLowerCase(), item)
          : scrubDeep(item, depth + 1),
      ]),
    );
  }
  return value;
}
