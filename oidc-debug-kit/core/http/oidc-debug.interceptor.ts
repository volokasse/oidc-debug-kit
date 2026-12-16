import { HttpErrorResponse, HttpEvent, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize, tap } from 'rxjs';
import { describeTokenRequest } from './http-record';
import { KitRuntime } from '../kit-runtime';

/**
 * Passive HttpClient observer: registers every request (method, masked URL, status, duration, which token travelled in
 * `Authorization`, error fields of OAuth/API error bodies) so the kit can explain 401/403/CORS/expiry problems.
 *
 * Install it LAST in the interceptor list, so it sees the headers that are really sent:
 *
 *     provideHttpClient(withInterceptors([authInterceptor, oidcDebugInterceptor]))
 *
 * Guarantees: the request and the response stream are never modified (no clone, no retry, no extra subscription, no
 * pending task), nothing is thrown into the host, and when the kit is inactive (production build, `enabled: false`,
 * SSR) the interceptor is a plain `next(req)`.
 */
export const oidcDebugInterceptor: HttpInterceptorFn = (req, next) => {
  const runtime = inject(KitRuntime, { optional: true });
  const recorder = runtime?.recorderIfActive() ?? null;
  if (!runtime || !recorder) {
    return next(req);
  }
  const handle = runtime.guard.run('interceptor.begin', () =>
    recorder.beginHttpClient({
      method: req.method,
      url: req.urlWithParams,
      authorization: req.headers.get('Authorization'),
      tokenRequest: describeTokenRequest(req.body),
    }),
  );
  if (!handle) {
    return next(req);
  }
  return next(req).pipe(
    tap({
      next: (event: HttpEvent<unknown>) => {
        if (event instanceof HttpResponse) {
          // No header is read on success: Angular's HttpTransferCache warns (NG02802) about any header the host did not
          // read itself. WWW-Authenticate is only meaningful on a 401/403, i.e. in the error branch below.
          runtime.guard.run('interceptor.end', () => recorder.end(handle.id, { status: event.status }));
        }
      },
      error: (error: unknown) => {
        runtime.guard.run('interceptor.error', () => {
          if (error instanceof HttpErrorResponse) {
            recorder.end(handle.id, { status: error.status, wwwAuthenticate: error.headers?.get('WWW-Authenticate'), body: error.error });
          } else {
            recorder.end(handle.id, { status: 0 });
          }
        });
      },
    }),
    finalize(() => {
      runtime.guard.run('interceptor.release', () => {
        recorder.releaseHttpClient(handle.key);
        recorder.cancel(handle.id);
      });
    }),
  );
};
