import { isoTime, formatDuration } from '../util';
import type { DebugSnapshot, Severity, TokenView } from '../state/model';

export interface PasteVerdict {
  severity: Severity;
  text: string;
}

/**
 * Applicable `TOK-*` checks on a token the user pasted (decoded locally, never sent anywhere, never stored). It says what
 * is plausible on the client side; it cannot say the token is valid.
 */
export function checkPastedToken(view: TokenView, snapshot: DebugSnapshot): PasteVerdict[] {
  const out: PasteVerdict[] = [];
  const say = (severity: Severity, text: string): void => {
    out.push({ severity, text });
  };
  if (view.format !== 'jwt') {
    say('warning', `Not a readable JWT (${view.format}). ${view.problem ?? 'Opaque tokens cannot be decoded in the browser (TOK-OPAQUE).'}`);
    return out;
  }
  const now = snapshot.now;
  if (view.alg?.toLowerCase() === 'none') {
    say('error', 'alg=none: the token is unsigned, an API must reject it (TOK-ALG).');
  } else if (view.alg && /^HS/i.test(view.alg)) {
    say('warning', `alg=${view.alg}: shared-secret signature, not verifiable with a JWKS (TOK-ALG).`);
  }
  if (view.kid && snapshot.jwks.status === 'ok') {
    const known = snapshot.jwks.keys.some((key) => key.kid === view.kid);
    say(known ? 'ok' : 'error', known ? `kid ${view.kid} is in the current JWKS.` : `kid ${view.kid} is NOT in the current JWKS (TOK-KID).`);
  }
  if (view.exp !== undefined) {
    const left = Math.round(view.exp - now / 1000);
    say(left > 0 ? 'ok' : 'error', left > 0 ? `exp ${isoTime(view.exp * 1000)}: expires in ${formatDuration(left)}.` : `exp ${isoTime(view.exp * 1000)}: EXPIRED ${formatDuration(-left)} ago.`);
  } else {
    say('warning', 'No exp claim.');
  }
  if (view.iat !== undefined && view.iat * 1000 > now + 30_000) {
    say('error', `iat ${isoTime(view.iat * 1000)} is in the future: clock skew (TOK-CLOCK).`);
  }
  if (view.nbf !== undefined && view.nbf * 1000 > now + 30_000) {
    say('error', `nbf ${isoTime(view.nbf * 1000)} is in the future: "token not active yet" (TOK-CLOCK).`);
  }
  if (view.headerBytes > 4096) {
    say(view.headerBytes > 8192 ? 'error' : 'warning', `${view.headerBytes} bytes in an Authorization header (TOK-SIZE).`);
  }
  const expectedAudience = snapshot.kit.expectedAudience;
  if (expectedAudience.length > 0 && view.aud.length > 0) {
    const ok = view.aud.some((value) => expectedAudience.includes(value));
    say(ok ? 'ok' : 'error', ok ? `aud contains the expected audience.` : `aud (${view.aud.join(', ')}) does not contain ${expectedAudience.join(' / ')} (TOK-AUD).`);
  }
  const issuer = snapshot.lib?.configuredIssuer ?? snapshot.config?.issuer;
  if (issuer && view.iss) {
    say(view.iss === issuer ? 'ok' : 'warning', view.iss === issuer ? 'iss equals the configured issuer.' : `iss ${view.iss} differs from the configured issuer ${issuer} (TOK-ISS).`);
  }
  return out;
}
