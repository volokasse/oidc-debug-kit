import { maskUrl } from '../redact/redactor';
import type { CallbackInfo } from '../state/model';
import { decodeFormValue } from './oauth-events.collector';

export interface CallbackInput {
  /** What the browser really loaded (navigation entry): `?code&state` survive here even if the router rewrote the URL. */
  loadUrl: string;
  currentUrl: string;
  separator: string;
  /** `nonce` and `PKCE_verifier` read from the storage when the kit started (BEFORE the library handled the URL). */
  nonceInStorage: string | null;
  verifierInStorage: boolean;
  now: number;
}

function paramsOf(url: string): URLSearchParams {
  try {
    const parsed = new URL(url, 'http://odk.invalid');
    const merged = new URLSearchParams(parsed.search);
    if (parsed.hash.includes('=')) {
      new URLSearchParams(parsed.hash.slice(1)).forEach((value, key) => merged.set(key, value));
    }
    return merged;
  } catch {
    return new URLSearchParams();
  }
}

/**
 * Analyses the URL the page was loaded with. Returns `null` when it is not an OAuth callback (no `code`, `state` or
 * `error`). Only booleans and the OAuth error fields are kept: the values of `code` and `state` are never stored.
 */
export function analyzeCallback(input: CallbackInput): CallbackInfo | null {
  const params = paramsOf(input.loadUrl);
  const hasCode = params.has('code');
  const hasState = params.has('state');
  const error = params.get('error') ?? undefined;
  if (!hasCode && !hasState && !error) {
    return null;
  }
  const state = params.get('state');
  let stateMatchesNonce: boolean | undefined;
  if (state && input.nonceInStorage) {
    const nonceInState = state.split(input.separator)[0];
    stateMatchesNonce = nonceInState === input.nonceInStorage;
  }
  const description = params.get('error_description');
  return {
    at: input.now,
    loadUrl: maskUrl(input.loadUrl),
    currentUrl: maskUrl(input.currentUrl),
    hasCode,
    hasState,
    hasSessionState: params.has('session_state'),
    hasIss: params.has('iss'),
    error,
    errorDescription: description ? decodeFormValue(description) : undefined,
    errorUri: params.get('error_uri') ?? undefined,
    nonceInStorageAtLoad: !!input.nonceInStorage,
    verifierInStorageAtLoad: input.verifierInStorage,
    stateMatchesNonce,
    stateSeparator: input.separator,
  };
}

/** URL of the document load (navigation entry), falling back to `location.href`. */
export function pageLoadUrl(win: Window): string {
  try {
    const entry = win.performance.getEntriesByType('navigation')[0];
    return entry?.name ?? win.location.href;
  } catch {
    return win.location.href;
  }
}
