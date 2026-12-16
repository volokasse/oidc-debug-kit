import { urlKeyOf } from '../../http/http-record';
import type { DebugSnapshot, DiagnosticRule, Finding, HttpView, KitEvent, Severity, EvidenceValue, TokenView } from '../../state/model';
import { inferFailedGrant, isKnownGrant, type FailedGrant } from '../../state/token-failure';
import { asString, isRecord } from '../../util';

type Evaluate = (snapshot: DebugSnapshot) => Finding | readonly Finding[] | null;

export function rule(id: string, category: string, severity: Severity, evaluate: Evaluate): DiagnosticRule {
  return { id, category, severity, evaluate };
}

export function finding(ruleId: string, severity: Severity, title: string, extra: Omit<Finding, 'ruleId' | 'severity' | 'title'> = {}): Finding {
  return { ruleId, severity, title, ...extra };
}

export type Evidence = Record<string, EvidenceValue>;

/** Most recent event whose type is in `types`. */
export function lastEvent(events: readonly KitEvent[], ...types: string[]): KitEvent | undefined {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event && types.includes(event.type)) {
      return event;
    }
  }
  return undefined;
}

export function hasEvent(events: readonly KitEvent[], ...types: string[]): boolean {
  return lastEvent(events, ...types) !== undefined;
}

/** Reads `details.reason.<field>` / `details.params.<field>` of a timeline event. */
export function eventField(event: KitEvent | undefined, field: string): string | undefined {
  const details = event?.details;
  if (!details) {
    return undefined;
  }
  const reason = isRecord(details['reason']) ? details['reason'] : undefined;
  const nestedValue = reason?.['reason'];
  const nested = isRecord(nestedValue) ? nestedValue : undefined;
  const params = isRecord(details['params']) ? details['params'] : undefined;
  const nestedParamsValue = reason?.['params'];
  const nestedParams = isRecord(nestedParamsValue) ? nestedParamsValue : undefined;
  return asString(reason?.[field]) ?? asString(params?.[field]) ?? asString(nestedParams?.[field]) ?? asString(nested?.[field]);
}

export function apiCalls(snapshot: DebugSnapshot): HttpView[] {
  return snapshot.http.filter((record) => record.kind === 'api');
}

export function tokenCalls(snapshot: DebugSnapshot): HttpView[] {
  return snapshot.http.filter((record) => record.kind === 'token');
}

export type { FailedGrant };

/** The grant stored in the event wins; a restored event without one is `unknown`; a live undecided one is judged from the HTTP records. */
export function grantOfTokenFailure(snapshot: DebugSnapshot, failure: KitEvent): FailedGrant {
  if (isKnownGrant(failure.grant)) {
    return failure.grant;
  }
  if (failure.restored) {
    return 'unknown';
  }
  return inferFailedGrant({ http: tokenCalls(snapshot), callback: snapshot.callback, startedAt: snapshot.flags.startedAt, failureAt: failure.at, restored: false });
}

/** Evidence about the REFRESH: a `token_refresh_error` counts only when its grant is KNOWN to be refresh_token (not a code exchange, not unknown). */
export function isRefreshFailureEvent(snapshot: DebugSnapshot, event: KitEvent): boolean {
  return event.type !== 'token_refresh_error' || grantOfTokenFailure(snapshot, event) === 'refresh_token';
}

const REFRESH_OUTCOMES = ['token_refresh_error', 'silent_refresh_error', 'silent_refresh_timeout', 'token_received', 'token_refreshed', 'silently_refreshed'];
const REFRESH_SUCCESSES = ['token_received', 'token_refreshed', 'silently_refreshed'];

/** The access token held now was stored after `at`: what failed before is history. */
export function tokenStoredAfter(snapshot: DebugSnapshot, at: number): boolean {
  const storedAt = snapshot.storage?.accessTokenStoredAt;
  return storedAt !== undefined && storedAt > at;
}

/** The refresh failure defining the CURRENT state: the LATEST refresh outcome, if a failure not superseded by a success or a newer token. */
export function activeRefreshFailure(snapshot: DebugSnapshot): KitEvent | undefined {
  for (let index = snapshot.events.length - 1; index >= 0; index--) {
    const event = snapshot.events[index];
    if (!event || !REFRESH_OUTCOMES.includes(event.type) || !isRefreshFailureEvent(snapshot, event)) {
      continue;
    }
    if (REFRESH_SUCCESSES.includes(event.type) || tokenStoredAfter(snapshot, event.at)) {
      return undefined;
    }
    return event;
  }
  return undefined;
}


export function latestOf<T>(items: readonly T[]): T | undefined {
  return items[items.length - 1];
}

export function probeFor(snapshot: DebugSnapshot, url: string): 'reachable' | 'unreachable' | 'blocked' | 'pending' | undefined {
  return snapshot.probes[urlKeyOf(url)]?.result;
}

/** The access token if present, else the ID token (for rules that only need "some JWT of the session"). */
export function anyJwt(snapshot: DebugSnapshot): TokenView | null {
  const access = snapshot.tokens.access;
  if (access?.format === 'jwt') {
    return access;
  }
  const id = snapshot.tokens.id;
  return id?.format === 'jwt' ? id : null;
}

/** Explains why two issuer strings differ (the classic characters that break the comparison). */
export function explainStringDiff(a: string, b: string): string {
  if (a === b) {
    return 'identical';
  }
  const causes: string[] = [];
  if (a.replace(/\/+$/, '') === b.replace(/\/+$/, '')) {
    causes.push('trailing slash');
  }
  try {
    const first = new URL(a);
    const second = new URL(b);
    if (first.protocol !== second.protocol) {
      causes.push(`scheme (${first.protocol} vs ${second.protocol})`);
    }
    if (first.hostname !== second.hostname) {
      const loopback = ['localhost', '127.0.0.1', '[::1]'];
      causes.push(loopback.includes(first.hostname) && loopback.includes(second.hostname) ? 'localhost vs 127.0.0.1' : `host (${first.hostname} vs ${second.hostname})`);
    }
    if (first.port !== second.port) {
      causes.push(`port (${first.port || 'default'} vs ${second.port || 'default'})`);
    }
    if (first.pathname.replace(/\/+$/, '') !== second.pathname.replace(/\/+$/, '')) {
      causes.push(`path (${first.pathname} vs ${second.pathname})`);
    }
  } catch {
    causes.push('not both valid URLs');
  }
  if (causes.length === 0 && a.toLowerCase() === b.toLowerCase()) {
    causes.push('letter case');
  }
  return causes.length ? causes.join(', ') : 'different strings';
}

/** Same test as the library's `validateUrlForHttps` with `requireHttps: 'remoteOnly'`: ONLY the host "localhost" is exempt. */
export function isLocalhostUrl(url: string): boolean {
  return /^http:\/\/localhost($|[:/])/i.test(url);
}

export function shortList(values: readonly string[], max = 6): string {
  return values.length > max ? `${values.slice(0, max).join(', ')}, … (+${values.length - max})` : values.join(', ');
}
