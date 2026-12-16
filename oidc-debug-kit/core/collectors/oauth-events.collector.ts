import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { Guard } from '../guard';
import { OAuthAccess } from '../oauth-access';
import { maskUrl, scrubDeep, SECRET_PARAMS, maskValue } from '../redact/redactor';
import { DebugStore } from '../state/debug-store';
import type { EventKind, KitEvent } from '../state/model';
import { Dict, asString, isRecord } from '../util';
import { explainOAuthError } from '../oauth-errors';

/** Events whose type says "the library just made an HTTP call": used to tell whether HttpClient is being observed. */
const HTTP_BOUND = new Set([
  'discovery_document_loaded', 'discovery_document_load_error', 'jwks_load_error', 'token_received', 'token_refreshed',
  'token_refresh_error', 'token_error', 'user_profile_loaded', 'user_profile_load_error',
]);

const ERROR_TYPES = new Set([
  'discovery_document_load_error', 'discovery_document_validation_error', 'jwks_load_error', 'invalid_nonce_in_state', 'code_error',
  'token_error', 'token_refresh_error', 'token_validation_error', 'silent_refresh_error', 'silent_refresh_timeout',
  'user_profile_load_error', 'session_error', 'popup_closed', 'popup_blocked', 'token_revoke_error',
]);

const SUCCESS_TYPES = new Set(['discovery_document_loaded', 'token_received', 'token_refreshed', 'silently_refreshed', 'user_profile_loaded']);

/** Form-urlencoded semantics: `+` is a space, then percent-decoding (the library only does the second step). */
export function decodeFormValue(value: string): string {
  const spaced = value.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

/** Redirect parameters (`?error=...&state=...`): secret ones masked, error fields decoded and kept in clear. */
function maskParams(params: unknown): Dict | undefined {
  if (!isRecord(params)) {
    return undefined;
  }
  const out: Dict = {};
  for (const [key, value] of Object.entries(params)) {
    const text = typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value);
    if (key === 'error_description') {
      out[key] = decodeFormValue(text);
    } else if (SECRET_PARAMS.includes(key.toLowerCase())) {
      out[key] = text ? maskValue(text) : '';
    } else {
      out[key] = text;
    }
  }
  return out;
}

/** Digs the useful part out of `reason` (HttpErrorResponse, string, nested OAuthErrorEvent...). */
export function unfoldReason(reason: unknown, depth = 0): Dict | undefined {
  if (reason === null || reason === undefined || depth > 3) {
    return undefined;
  }
  if (typeof reason === 'string') {
    return { message: reason.slice(0, 300) };
  }
  if (reason instanceof HttpErrorResponse) {
    const body = reason.error as unknown;
    return {
      httpStatus: reason.status,
      url: reason.url ? maskUrl(reason.url) : undefined,
      error: isRecord(body) ? asString(body['error']) : undefined,
      error_description: isRecord(body) ? asString(body['error_description']) : undefined,
      message: reason.status === 0 ? 'no HTTP response (network down or blocked by CORS / mixed content / CSP)' : undefined,
    };
  }
  if (reason instanceof Error) {
    return { message: reason.message };
  }
  if (isRecord(reason)) {
    const params = maskParams(reason['params']);
    const inner = unfoldReason(reason['reason'], depth + 1);
    const type = asString(reason['type']);
    return { ...(type ? { eventType: type } : {}), ...(params ? { params } : {}), ...(inner ? { reason: inner } : {}) };
  }
  return undefined;
}

/** Pure mapping of a library event to a timeline line. */
export function mapOAuthEvent(event: unknown): Omit<KitEvent, 'id' | 'at'> {
  const type = isRecord(event) ? (asString(event['type']) ?? 'unknown') : 'unknown';
  const kind: EventKind = ERROR_TYPES.has(type) ? 'error' : SUCCESS_TYPES.has(type) ? 'success' : 'info';
  const record = isRecord(event) ? event : {};
  const details: Dict = {};
  const reason = unfoldReason(record['reason']);
  const params = maskParams(record['params']);
  if (reason) {
    details['reason'] = reason;
  }
  if (params) {
    details['params'] = params;
  }
  if (type === 'discovery_document_loaded' && isRecord(record['info'])) {
    const info = record['info'];
    const doc = isRecord(info['discoveryDocument']) ? info['discoveryDocument'] : undefined;
    const jwks = isRecord(info['jwks']) ? info['jwks'] : undefined;
    details['issuer'] = asString(doc?.['issuer']);
    const keys = jwks?.['keys'];
    details['jwksKeys'] = Array.isArray(keys) ? keys.length : undefined;
  } else if (type === 'token_expires' && typeof record['info'] === 'string') {
    details['which'] = record['info'];
  }
  const oauthError = asString(params?.['error']) ?? asString((reason?.['params'] as Dict | undefined)?.['error']) ?? asString(reason?.['error']);
  const explanation = explainOAuthError(oauthError);
  return {
    source: 'lib',
    type,
    kind,
    summary: summarise(type, details, oauthError, explanation),
    details: Object.keys(details).length ? (scrubDeep(details) as Dict) : undefined,
  };
}

const SUMMARIES: Record<string, string> = {
  discovery_document_loaded: 'Discovery document and JWKS loaded',
  discovery_document_load_error: 'Discovery document or JWKS could not be loaded (the JWKS is fetched inside the discovery step)',
  discovery_document_validation_error:
    'Discovery document rejected by the library (reason is null: see the library console.error, or DISC-ISSUER / DISC-HOST here)',
  jwks_load_error: 'JWKS could not be loaded',
  invalid_nonce_in_state: 'The nonce in the returned `state` does not match the stored nonce (reason is null)',
  code_error: 'The authorization server returned an error instead of a code',
  token_received: 'Tokens received (login, refresh or silent refresh)',
  token_refreshed: 'Tokens refreshed (also emitted after the FIRST code exchange, not only after a refresh)',
  token_error: 'Token endpoint error (implicit flow / custom grant)',
  token_refresh_error: 'Token request failed (the library uses this name for a failed refresh AND a failed first code exchange)',
  token_validation_error: 'ID token validation failed',
  silently_refreshed: 'Silent refresh (hidden iframe) succeeded',
  silent_refresh_error: 'Silent refresh failed (wraps the FIRST error seen: may be unrelated to the iframe)',
  silent_refresh_timeout: 'Silent refresh timed out: no message from the hidden iframe',
  token_expires: 'Token reached its refresh point (timeoutFactor of its life)',
  user_profile_loaded: 'User profile loaded',
  user_profile_load_error: 'User profile could not be loaded',
  logout: 'Logout: tokens cleared from the storage',
  session_changed: 'Session changed at the IdP',
  session_error: 'Session check error',
  session_terminated: 'Session terminated at the IdP',
  session_unchanged: 'Session unchanged',
  popup_closed: 'Login popup closed',
  popup_blocked: 'Login popup blocked',
  token_revoke_error: 'Token revocation failed',
};

function summarise(type: string, details: Dict, oauthError: string | undefined, explanation: string | undefined): string {
  let text = SUMMARIES[type] ?? type;
  const reason = details['reason'];
  if (isRecord(reason) && typeof reason['message'] === 'string' && type === 'token_validation_error') {
    text += `: ${reason['message']}`;
  }
  if (oauthError) {
    text += ` [error=${oauthError}${explanation ? ': ' + explanation : ''}]`;
  }
  return text;
}

export interface EventsCollectorHooks {
  /** Called after each event so the runtime can re-scan the library state. */
  onEvent: (type: string) => void;
}

/** Subscribes to `oauth.events` (NOT replayed by the library: the kit starts at bootstrap to miss nothing). */
export function startOAuthEvents(access: OAuthAccess, store: DebugStore, guard: Guard, hooks: EventsCollectorHooks): Subscription | null {
  const events = access.events();
  if (!events) {
    return null;
  }
  return events.subscribe({
    next: (event) =>
      guard.run('collector.oauth-events', () => {
        const mapped = mapOAuthEvent(event);
        store.addEvent(mapped);
        if (HTTP_BOUND.has(mapped.type) && store.flags().firstOAuthActivityAt === undefined) {
          store.patchFlags({ firstOAuthActivityAt: Date.now() });
        }
        if (mapped.type === 'discovery_document_loaded') {
          access.markDiscoveryApplied();
        }
        hooks.onEvent(mapped.type);
      }),
  });
}
