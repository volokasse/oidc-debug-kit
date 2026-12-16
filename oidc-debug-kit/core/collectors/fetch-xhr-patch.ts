import { Guard } from '../guard';
import { HttpRecorder } from './http-recorder';

export interface PatchHandle {
  /** Puts the original `fetch` / XHR methods back (only if nobody patched them after us; otherwise becomes pass-through). */
  restore(): void;
  readonly active: () => boolean;
}

interface XhrMeta {
  method: string;
  url: string;
  authorization: string | null;
  id: number | null;
}

const MAX_BODY = 4096;

function headerOf(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) {
    return null;
  }
  try {
    return new Headers(headers).get(name);
  } catch {
    return null;
  }
}

/**
 * Optional (config `patchFetchXhr`): observes raw `fetch` and `XMLHttpRequest` calls (axios, third-party code) that never
 * go through HttpClient.
 *
 * Safety rules:
 *  - the original function is ALWAYS called with the original arguments and its result is returned as it is; our work
 *    happens on a side branch of the promise (`then` with handlers that cannot throw) or in event listeners;
 *  - everything we do is wrapped in the Guard: an exception never reaches the host;
 *  - no body is read, except the JSON error fields (`error`, `error_description`...) of responses of OAuth endpoints
 *    (`isOAuthUrl`), from a clone, bounded to a few KB;
 *  - requests already recorded by the HttpClient interceptor are skipped (see `HttpRecorder.beginPatched`);
 *  - `restore()` puts the originals back, unless someone wrapped our wrapper meanwhile, in which case we turn into a
 *    transparent pass-through.
 */
export function installFetchXhrPatch(win: Window & typeof globalThis, recorder: HttpRecorder, guard: Guard, isOAuthUrl: (url: string) => boolean): PatchHandle {
  let alive = true;

  // ---- fetch --------------------------------------------------------------------------------------------------
  const originalFetch = win.fetch;
  const wrappedFetch = function (this: unknown, ...args: Parameters<typeof fetch>): Promise<Response> {
    const call = (): Promise<Response> => Reflect.apply(originalFetch, this ?? win, args) as Promise<Response>;
    if (!alive) {
      return call();
    }
    let id: number | null = null;
    let requestUrl = '';
    guard.run('patch.fetch.begin', () => {
      const [input, init] = args;
      const isRequest = typeof Request !== 'undefined' && input instanceof Request;
      requestUrl = isRequest ? input.url : input instanceof URL ? input.href : String(input);
      const method = init?.method ?? (isRequest ? input.method : 'GET');
      const authorization = headerOf(init?.headers, 'authorization') ?? (isRequest ? input.headers.get('authorization') : null);
      id = recorder.beginPatched('fetch', method, requestUrl, authorization);
    });
    const promise = call();
    const recordId = id as number | null;
    if (recordId !== null) {
      guard.run('patch.fetch.attach', () => {
        void promise.then(
          (response) => {
            guard.run('patch.fetch.end', () => {
              const challenge = response.headers.get('www-authenticate');
              if (response.status >= 400 && isOAuthUrl(requestUrl) && /json/i.test(response.headers.get('content-type') ?? '')) {
                void response
                  .clone()
                  .text()
                  .then(
                    (text) => guard.run('patch.fetch.body', () => recorder.end(recordId, { status: response.status, wwwAuthenticate: challenge, body: text.slice(0, MAX_BODY) })),
                    () => guard.run('patch.fetch.body', () => recorder.end(recordId, { status: response.status, wwwAuthenticate: challenge })),
                  );
              } else {
                recorder.end(recordId, { status: response.status, wwwAuthenticate: challenge });
              }
            });
          },
          () => {
            guard.run('patch.fetch.error', () => recorder.end(recordId, { status: 0 }));
          },
        );
      });
    }
    return promise;
  };
  win.fetch = wrappedFetch as typeof fetch;

  // ---- XMLHttpRequest -------------------------------------------------------------------------------------------
  const proto = win.XMLHttpRequest.prototype;
  const originalOpen = proto.open;
  const originalSend = proto.send;
  const originalSetHeader = proto.setRequestHeader;
  const metas = new WeakMap<XMLHttpRequest, XhrMeta>();

  const wrappedOpen = function (this: XMLHttpRequest, ...args: unknown[]): void {
    if (alive) {
      guard.run('patch.xhr.open', () => {
        metas.set(this, { method: String(args[0] ?? 'GET'), url: String(args[1] ?? ''), authorization: null, id: null });
      });
    }
    return Reflect.apply(originalOpen, this, args) as void;
  };
  const wrappedSetHeader = function (this: XMLHttpRequest, ...args: unknown[]): void {
    if (alive) {
      guard.run('patch.xhr.header', () => {
        const meta = metas.get(this);
        if (meta && String(args[0]).toLowerCase() === 'authorization') {
          meta.authorization = String(args[1] ?? '');
        }
      });
    }
    return Reflect.apply(originalSetHeader, this, args) as void;
  };
  const wrappedSend = function (this: XMLHttpRequest, ...args: unknown[]): void {
    if (alive) {
      guard.run('patch.xhr.send', () => {
        const meta = metas.get(this);
        if (!meta) {
          return;
        }
        meta.id = recorder.beginPatched('xhr', meta.method, meta.url, meta.authorization);
        if (meta.id === null) {
          return;
        }
        this.addEventListener('loadend', () => {
          guard.run('patch.xhr.end', () => {
            if (meta.id === null) {
              return;
            }
            let body: unknown;
            if (this.status >= 400 && isOAuthUrl(meta.url)) {
              body = this.responseType === '' || this.responseType === 'text' ? this.responseText.slice(0, MAX_BODY) : this.responseType === 'json' ? this.response : undefined;
            }
            recorder.end(meta.id, { status: this.status, wwwAuthenticate: this.getResponseHeader('www-authenticate'), body });
          });
        });
      });
    }
    return Reflect.apply(originalSend, this, args) as void;
  };
  proto.open = wrappedOpen as typeof proto.open;
  proto.send = wrappedSend as typeof proto.send;
  proto.setRequestHeader = wrappedSetHeader as typeof proto.setRequestHeader;

  return {
    active: () => alive,
    restore: () => {
      alive = false;
      if (win.fetch === (wrappedFetch as unknown)) {
        win.fetch = originalFetch;
      }
      if (proto.open === (wrappedOpen as unknown)) {
        proto.open = originalOpen;
      }
      if (proto.send === (wrappedSend as unknown)) {
        proto.send = originalSend;
      }
      if (proto.setRequestHeader === (wrappedSetHeader as unknown)) {
        proto.setRequestHeader = originalSetHeader;
      }
    },
  };
}
