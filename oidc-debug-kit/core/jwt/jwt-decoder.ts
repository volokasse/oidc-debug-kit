import { Dict, fnv1a, isRecord } from '../util';

/**
 * Decoding is NOT verifying: anybody can read a JWT payload. The kit only decodes to explain; the real validation
 * (signature, iss, aud, clock) is done by the API and is invisible from the browser.
 */
export type TokenFormat = 'jwt' | 'jwe' | 'opaque' | 'malformed';

export interface DecodedToken {
  format: TokenFormat;
  header: Dict | null;
  payload: Dict | null;
  /** Characters of the whole token. */
  length: number;
  signatureLength: number;
  fingerprint: string;
  problem?: string | undefined;
}

export function base64UrlDecodeToText(input: string): string {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Never throws. */
export function decodeToken(raw: string | null | undefined): DecodedToken | null {
  if (!raw) {
    return null;
  }
  const base = { length: raw.length, fingerprint: fnv1a(raw), signatureLength: 0, header: null, payload: null };
  const segments = raw.split('.');
  if (segments.length === 5) {
    return { ...base, format: 'jwe', problem: 'Encrypted JWT (5 segments): the payload cannot be read by the client.' };
  }
  if (segments.length !== 3) {
    return { ...base, format: 'opaque' };
  }
  try {
    const header: unknown = JSON.parse(base64UrlDecodeToText(segments[0] ?? ''));
    const payload: unknown = JSON.parse(base64UrlDecodeToText(segments[1] ?? ''));
    if (!isRecord(header) || !isRecord(payload)) {
      return { ...base, format: 'malformed', problem: 'Header or payload is not a JSON object.' };
    }
    return { ...base, format: 'jwt', header, payload, signatureLength: (segments[2] ?? '').length };
  } catch {
    // 3 dot-separated segments that are not base64url JSON: most likely an opaque token that happens to contain dots.
    return { ...base, format: 'malformed', problem: 'Three segments but not base64url-encoded JSON.' };
  }
}
