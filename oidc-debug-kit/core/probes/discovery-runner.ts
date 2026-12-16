import { Guard } from '../guard';
import { DebugStore } from '../state/debug-store';
import type { JwksKeyView } from '../state/model';
import { Dict, asString, errorMessage, isRecord } from '../util';
import { urlKeyOf } from '../http/http-record';
import { BlockedProbeError, SafeFetch } from './safe-fetch';

const TIMEOUT_MS = 8000;

/** The library appends `/.well-known/openid-configuration` after removing nothing but ensuring one `/`: same here. */
export function discoveryUrlFor(issuer: string): string {
  return `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
}

async function fetchJson(safeFetch: SafeFetch, url: string): Promise<{ status: number; json: unknown; cacheControl?: string | undefined }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await safeFetch(url, { signal: controller.signal });
    const cacheControl = response.headers.get('cache-control') ?? undefined;
    if (!response.ok) {
      return { status: response.status, json: undefined, cacheControl };
    }
    return { status: response.status, json: (await response.json()) as unknown, cacheControl };
  } finally {
    clearTimeout(timer);
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof BlockedProbeError) {
    return error.message;
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return `timeout after ${TIMEOUT_MS / 1000}s`;
  }
  if (error instanceof TypeError) {
    return 'no response: network error, or blocked by CORS / mixed content / CSP (see the reachability probe)';
  }
  if (error instanceof SyntaxError) {
    return 'the response is not valid JSON';
  }
  return errorMessage(error);
}

/**
 * The kit's OWN fetch of the discovery document and of the JWKS (the library's `events` are not replayed and its state
 * can be overwritten): read-only, and independent from `oauth.loadDiscoveryDocument()`, which would rewrite the library
 * state and re-emit events.
 */
export async function runDiscovery(store: DebugStore, safeFetch: SafeFetch, guard: Guard, issuer: string | undefined): Promise<void> {
  if (!issuer) {
    store.setDiscovery({ status: 'error', error: 'No issuer configured yet (OAuthService.configure() has not been called).' });
    return;
  }
  const url = discoveryUrlFor(issuer);
  store.setDiscovery({ status: 'loading', url });
  store.setJwks({ status: 'idle', keys: [] });
  const doc = await guard.runAsync('probe.discovery', async () => {
    try {
      const result = await fetchJson(safeFetch, url);
      if (!isRecord(result.json)) {
        store.setDiscovery({
          status: 'error',
          url,
          fetchedAt: Date.now(),
          httpStatus: result.status,
          error: result.status >= 400 ? `HTTP ${result.status}` : 'the response is not a JSON object',
        });
        return undefined;
      }
      store.setDiscovery({ status: 'ok', url, fetchedAt: Date.now(), httpStatus: result.status, doc: result.json });
      return result.json;
    } catch (error) {
      store.setDiscovery({ status: 'error', url, fetchedAt: Date.now(), error: describeFailure(error), blocked: error instanceof BlockedProbeError });
      return undefined;
    }
  });
  const jwksUri = asString((doc as Dict | undefined)?.['jwks_uri']);
  if (!doc) {
    return;
  }
  if (!jwksUri) {
    store.setJwks({ status: 'error', keys: [], error: 'the discovery document has no jwks_uri' });
    return;
  }
  store.setJwks({ status: 'loading', url: jwksUri, keys: [] });
  await guard.runAsync('probe.jwks', async () => {
    try {
      const result = await fetchJson(safeFetch, jwksUri);
      const keys = isRecord(result.json) && Array.isArray(result.json['keys']) ? result.json['keys'] : undefined;
      if (!keys) {
        store.setJwks({ status: 'error', url: jwksUri, fetchedAt: Date.now(), httpStatus: result.status, keys: [], error: result.status >= 400 ? `HTTP ${result.status}` : 'no "keys" array in the response' });
        return;
      }
      const views: JwksKeyView[] = keys.filter(isRecord).map((key) => ({
        kid: asString(key['kid']),
        kty: asString(key['kty']),
        use: asString(key['use']),
        alg: asString(key['alg']),
        x5t: asString(key['x5t']),
      }));
      store.setJwks({ status: 'ok', url: jwksUri, fetchedAt: Date.now(), httpStatus: result.status, keys: views, cacheControl: result.cacheControl });
    } catch (error) {
      store.setJwks({ status: 'error', url: jwksUri, fetchedAt: Date.now(), keys: [], error: describeFailure(error) });
    }
  });
}

/**
 * CORS or network? A `no-cors` request resolves (opaque response) when the server answered, and rejects when nothing
 * answered. So: status 0 on a normal request + reachable here = CORS (or preflight) refusal; unreachable = DNS, refused
 * connection, offline, mixed content, CSP `connect-src`, or an extension blocking the request.
 */
export async function probeReachability(store: DebugStore, safeFetch: SafeFetch, guard: Guard, url: string): Promise<void> {
  const key = urlKeyOf(url);
  if (store.probes()[key]) {
    return;
  }
  store.setProbe({ url: key, result: 'pending', at: Date.now() });
  const result = await guard.runAsync('probe.reachability', async () => {
    try {
      await safeFetch(key, { mode: 'no-cors' });
      return 'reachable' as const;
    } catch (error) {
      return error instanceof BlockedProbeError ? ('blocked' as const) : ('unreachable' as const);
    }
  });
  store.setProbe({ url: key, result: result ?? 'unreachable', at: Date.now() });
}
