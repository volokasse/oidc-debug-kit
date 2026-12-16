import { Guard } from '../guard';
import { urlKeyOf } from '../http/http-record';
import { maskUrl } from '../redact/redactor';
import { DebugStore } from '../state/debug-store';
import { HttpRecorder } from './http-recorder';

const MATCH_WINDOW_MS = 3000;

/**
 * Passive safety net (PerformanceObserver, no patching): the browser's own record of requests to the IdP / the API.
 * It sees what HttpClient interceptors cannot: the hidden silent-refresh iframe, and requests made with raw `fetch`/XHR
 * when the optional patch is off. It carries no headers and no body.
 *
 * An entry is listed only if no richer record (interceptor / patch) matches it. Entries from `fetch`/XHR with no
 * interceptor record are counted as "untracked": evidence for the `KIT-INTERCEPTOR` finding.
 */
export function startResourceTiming(win: Window, store: DebugStore, recorder: HttpRecorder, guard: Guard, isRelevant: (url: string) => boolean): () => void {
  if (typeof PerformanceObserver === 'undefined') {
    return () => undefined;
  }
  const handle = (entry: PerformanceResourceTiming): void => {
    if (!isRelevant(entry.name)) {
      return;
    }
    const at = Math.round(win.performance.timeOrigin + entry.startTime);
    const key = urlKeyOf(entry.name);
    const covered = store.http().some((record) => record.urlKey === key && Math.abs(record.at - at) < MATCH_WINDOW_MS && record.source !== 'resource-timing');
    if (covered) {
      return;
    }
    const initiator = entry.initiatorType;
    const raw = initiator === 'fetch' || initiator === 'xmlhttprequest';
    if (raw && !store.flags().interceptorSeen) {
      store.patchFlags({ untrackedRequests: store.flags().untrackedRequests + 1 });
    }
    const status = (entry as PerformanceResourceTiming & { responseStatus?: number }).responseStatus;
    recorder.addPassive({
      at,
      durationMs: Math.round(entry.duration),
      source: 'resource-timing',
      method: initiator === 'iframe' ? 'GET (iframe)' : 'GET (timing only)',
      url: maskUrl(entry.name),
      urlKey: key,
      status: status ? status : null,
      authScheme: null,
      authLength: null,
      tokenKind: 'none',
      initiator,
    });
  };
  const observer = new PerformanceObserver((list) => {
    guard.run('collector.resource-timing', () => {
      for (const entry of list.getEntries()) {
        handle(entry as PerformanceResourceTiming);
      }
    });
  });
  try {
    observer.observe({ type: 'resource', buffered: true });
  } catch {
    return () => undefined;
  }
  store.patchFlags({ resourceTimingActive: true });
  return () => observer.disconnect();
}
