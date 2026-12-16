/** Thrown when the kit is asked to call an origin that is not whitelisted. */
export class BlockedProbeError extends Error {
  constructor(readonly origin: string) {
    super(`origin not allowed for kit probes: ${origin}`);
  }
}

export interface SafeFetchInit {
  mode?: RequestMode;
  signal?: AbortSignal;
}

export type SafeFetch = (url: string, init?: SafeFetchInit) => Promise<Response>;

/**
 * The ONLY network door of the kit (apart from the HTTP calls of the host that it merely observes). It:
 *  - refuses any origin that is not whitelisted (issuer, discovered endpoints, API patterns, `allowedProbeOrigins`);
 *  - uses the native `fetch` captured when the kit started, so neither the optional patch nor the host's interceptors
 *    see (or decorate with a Bearer) the kit's own probes;
 *  - sends no credentials and no cookies, never caches, never POSTs: GET only.
 */
export function createSafeFetch(nativeFetch: typeof fetch, allowedOrigins: () => readonly string[]): SafeFetch {
  return (url, init) => {
    let origin: string;
    try {
      origin = new URL(url, typeof location === 'undefined' ? undefined : location.href).origin;
    } catch {
      return Promise.reject(new BlockedProbeError(url));
    }
    if (!allowedOrigins().includes(origin)) {
      return Promise.reject(new BlockedProbeError(origin));
    }
    return nativeFetch(url, { method: 'GET', credentials: 'omit', cache: 'no-store', ...init });
  };
}
