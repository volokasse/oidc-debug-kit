import { asNumber, asString } from '../util';
import { decodeToken } from './jwt-decoder';
import { audiences, rolesAt, roleCandidates, scopesOf, topClaimsBySize } from './claims';
import type { TokenView } from '../state/model';

export interface TokenViewOptions {
  rolesClaimPath: string;
  clientId?: string | undefined;
  storedAt?: number | undefined;
  libExpiresAt?: number | undefined;
}

/**
 * Builds the decoded view of a token. The raw string is read, decoded and fingerprinted here and NOT kept: the
 * returned object only holds the decoded header/payload and sizes.
 */
export function buildTokenView(kind: 'access' | 'id', raw: string | null | undefined, options: TokenViewOptions): TokenView | null {
  const decoded = decodeToken(raw);
  if (!decoded) {
    return null;
  }
  const { header, payload } = decoded;
  return {
    kind,
    format: decoded.format,
    length: decoded.length,
    headerBytes: decoded.length + 'Bearer '.length,
    fingerprint: decoded.fingerprint,
    problem: decoded.problem,
    header,
    payload,
    alg: asString(header?.['alg']),
    typ: asString(header?.['typ']),
    kid: asString(header?.['kid']),
    iss: asString(payload?.['iss']),
    sub: asString(payload?.['sub']),
    aud: audiences(payload),
    azp: asString(payload?.['azp']),
    scopes: scopesOf(payload),
    exp: asNumber(payload?.['exp']),
    iat: asNumber(payload?.['iat']),
    nbf: asNumber(payload?.['nbf']),
    authTime: asNumber(payload?.['auth_time']),
    hasNonce: typeof payload?.['nonce'] === 'string',
    hasAtHash: typeof payload?.['at_hash'] === 'string',
    roles: rolesAt(payload, options.rolesClaimPath),
    roleCandidates: roleCandidates(payload, options.clientId),
    topClaims: topClaimsBySize(payload),
    signatureLength: decoded.signatureLength,
    storedAt: options.storedAt,
    libExpiresAt: options.libExpiresAt,
  };
}
