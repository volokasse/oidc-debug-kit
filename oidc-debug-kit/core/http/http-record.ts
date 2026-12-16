import { HttpParams } from '@angular/common/http';
import { Dict, asString, isRecord } from '../util';
import { fingerprintOf, maskUrl } from '../redact/redactor';
import type { HttpKind, HttpRecord, HttpView } from '../state/model';

/** Pure helpers that turn what an interceptor / fetch / XHR sees into a safe, bounded HttpRecord. */

/** Resolves a possibly relative URL; falls back to the input when it cannot be parsed. */
export function absoluteUrl(url: string): string {
  try {
    return new URL(url, typeof location === 'undefined' ? 'http://odk.invalid/' : location.href).href;
  } catch {
    return url;
  }
}

/** `origin + path` without query/fragment and without trailing slash: the key used to compare with endpoints. */
export function urlKeyOf(url: string): string {
  try {
    const parsed = new URL(url, typeof location === 'undefined' ? 'http://odk.invalid/' : location.href);
    return (parsed.origin + parsed.pathname).replace(/\/+$/, '');
  } catch {
    return url.split(/[?#]/)[0] ?? url;
  }
}

/** Key shared by the interceptor and the fetch/XHR patch to recognise the same request. */
export function dedupeKey(method: string, url: string): string {
  return `${method.toUpperCase()} ${absoluteUrl(url)}`;
}

export function parseAuthorization(value: string | null | undefined): { scheme: string; length: number; token: string } | null {
  if (!value) {
    return null;
  }
  const space = value.indexOf(' ');
  return space < 0 ? { scheme: value, length: value.length, token: '' } : { scheme: value.slice(0, space), length: value.length, token: value.slice(space + 1).trim() };
}

export interface ParsedChallenge {
  scheme: string;
  realm?: string | undefined;
  error?: string | undefined;
  error_description?: string | undefined;
  scope?: string | undefined;
}

/** RFC 6750 section 3: `Bearer realm="api", error="invalid_token", error_description="The token expired"`. */
export function parseWwwAuthenticate(value: string | null | undefined): ParsedChallenge | null {
  if (!value) {
    return null;
  }
  const scheme = value.split(/\s+/, 1)[0] ?? '';
  const read = (name: string): string | undefined => new RegExp(`${name}="([^"]*)"`, 'i').exec(value)?.[1] ?? new RegExp(`${name}=([^,\\s]+)`, 'i').exec(value)?.[1];
  return { scheme, realm: read('realm'), error: read('error'), error_description: read('error_description'), scope: read('scope') };
}

const MAX_FIELD = 300;

/**
 * Only the standard error fields of a JSON error body are kept (never any other part of a response body),
 * truncated, and the strings are scrubbed of token-looking values by the caller's export pass.
 */
export function errorFieldsOf(body: unknown): HttpRecord['error'] {
  let source: unknown = body;
  if (typeof body === 'string') {
    if (body.length > 8192 || !body.trimStart().startsWith('{')) {
      return undefined;
    }
    try {
      source = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  if (!isRecord(source)) {
    return undefined;
  }
  const fields: Dict = source;
  const pick = (name: string): string | undefined => {
    const value = fields[name];
    return typeof value === 'string' ? value.slice(0, MAX_FIELD) : undefined;
  };
  const out = { error: pick('error'), error_description: pick('error_description'), code: pick('code'), message: pick('message') };
  return out.error || out.error_description || out.code || out.message ? out : undefined;
}

export interface TokenRequestInfo {
  grantType: string;
  codeFingerprint?: string | undefined;
  hasCodeVerifier: boolean;
  redirectUri?: string | undefined;
  clientId?: string | undefined;
  scope?: string | undefined;
}

/**
 * Describes a `/token` request body WITHOUT keeping any secret: grant type, a fingerprint of the `code`
 * (to detect a replayed code), presence of the PKCE verifier. Only form-encoded bodies carrying `grant_type` are read.
 */
export function describeTokenRequest(body: unknown): TokenRequestInfo | null {
  let get: ((name: string) => string | null) | null = null;
  if (typeof body === 'string' && body.length < 8192 && body.includes('grant_type=')) {
    const params = new URLSearchParams(body);
    get = (name) => params.get(name);
  } else if (body instanceof HttpParams) {
    get = (name) => body.get(name);
  } else if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    get = (name) => body.get(name);
  }
  const grantType = get?.('grant_type');
  if (!get || !grantType) {
    return null;
  }
  const code = get('code');
  return {
    grantType,
    codeFingerprint: code ? fingerprintOf(code) : undefined,
    hasCodeVerifier: !!get('code_verifier'),
    redirectUri: get('redirect_uri') ?? undefined,
    clientId: get('client_id') ?? undefined,
    scope: get('scope') ?? undefined,
  };
}

export function matchesApi(url: string, patterns: readonly (string | RegExp)[]): boolean {
  const absolute = absoluteUrl(url);
  return patterns.some((pattern) => {
    if (pattern instanceof RegExp) {
      pattern.lastIndex = 0;
      return pattern.test(absolute);
    }
    const base = absoluteUrl(pattern).replace(/\/+$/, '').toLowerCase();
    const candidate = absolute.toLowerCase();
    return candidate === base || candidate.startsWith(base + '/') || candidate.startsWith(base + '?');
  });
}

export interface ClassifyContext {
  issuer?: string | undefined;
  tokenEndpoint?: string | undefined;
  userinfoEndpoint?: string | undefined;
  revocationEndpoint?: string | undefined;
  logoutUrl?: string | undefined;
  loginUrl?: string | undefined;
  doc?: Dict | undefined;
  apiPatterns: readonly (string | RegExp)[];
}

/** Tells OAuth/OIDC protocol traffic from the host's API calls. */
export function classifyHttp(record: Pick<HttpRecord, 'url' | 'urlKey' | 'authScheme' | 'grantType'>, ctx: ClassifyContext): HttpKind {
  const same = (candidate: string | undefined): boolean => !!candidate && urlKeyOf(candidate) === record.urlKey;
  const doc = ctx.doc;
  if (record.urlKey.endsWith('/.well-known/openid-configuration')) {
    return 'discovery';
  }
  if (same(asString(doc?.['jwks_uri']))) {
    return 'jwks';
  }
  if (same(ctx.tokenEndpoint) || same(asString(doc?.['token_endpoint']))) {
    return 'token';
  }
  if (same(ctx.userinfoEndpoint) || same(asString(doc?.['userinfo_endpoint']))) {
    return 'userinfo';
  }
  if (same(ctx.revocationEndpoint) || same(asString(doc?.['revocation_endpoint']))) {
    return 'revocation';
  }
  if (same(ctx.logoutUrl) || same(asString(doc?.['end_session_endpoint']))) {
    return 'logout';
  }
  if (same(ctx.loginUrl) || same(asString(doc?.['authorization_endpoint']))) {
    return 'authorize';
  }
  if (record.grantType) {
    return 'token';
  }
  if (matchesApi(record.url, ctx.apiPatterns) || (record.authScheme !== null && record.urlKey !== '')) {
    return 'api';
  }
  return 'other';
}

export function toView(record: HttpRecord, ctx: ClassifyContext): HttpView {
  const kind = classifyHttp(record, ctx);
  return { ...record, kind, oauth: kind !== 'api' && kind !== 'other' };
}

/** Builds the common part of a record. */
export function newRecord(
  base: Pick<HttpRecord, 'id' | 'at' | 'source' | 'method'> & { url: string; authorization?: string | null | undefined },
): HttpRecord {
  const auth = parseAuthorization(base.authorization);
  return {
    id: base.id,
    at: base.at,
    durationMs: null,
    source: base.source,
    method: base.method.toUpperCase(),
    url: maskUrl(base.url),
    urlKey: urlKeyOf(base.url),
    status: null,
    authScheme: auth?.scheme ?? null,
    authLength: auth?.length ?? null,
    tokenKind: 'none',
  };
}
