import { computed, signal } from '@angular/core';
import { Guard } from '../guard';
import { pushBounded } from '../util';
import { refineGrantSummary } from '../oauth-errors';
import { buildSnapshot } from './snapshot';
import { inferFailedGrant, isKnownGrant } from './token-failure';
import type {
  CallbackInfo, DebugSnapshot, DiscoveryState, EnvView, HttpRecord, JwksState, KitEvent, KitFlags, KitView, LibScan, ProbeOutcome,
} from './model';

export interface StoreContext {
  kitVersion: string;
  env: EnvView;
  kit: KitView;
  apiPatterns: readonly (string | RegExp)[];
  maxEvents: number;
  maxHttpRecords: number;
  guard: Guard;
  /** Injectable clock (tests). */
  now?: () => number;
}

/**
 * Single source of truth, in signals. Bounded buffers, and NEVER a raw token: the library keeps the tokens, the store
 * only keeps decoded + fingerprinted views (see `LibScan`).
 *
 * Every mutation also calls the registered listeners (render scheduling, persistence): the UI view is detached from
 * Angular's change detection, so the kit has to tell it when to re-render.
 */
export class DebugStore {
  private readonly now: () => number;
  private nextEventId = 1;
  private readonly listeners = new Set<() => void>();

  /** Bumped by `touch()` and by every mutation: makes `snapshot` re-evaluate (it depends on `now`). */
  readonly clock = signal(0);
  readonly oauth = signal<DebugSnapshot['oauth']>({ status: 'pending' });
  readonly scan = signal<LibScan | null>(null);
  readonly events = signal<readonly KitEvent[]>([]);
  readonly http = signal<readonly HttpRecord[]>([]);
  readonly discovery = signal<DiscoveryState>({ status: 'idle' });
  readonly jwks = signal<JwksState>({ status: 'idle', keys: [] });
  readonly callback = signal<CallbackInfo | null>(null);
  readonly probes = signal<Readonly<Record<string, ProbeOutcome>>>({});
  readonly flags: ReturnType<typeof signal<KitFlags>>;
  readonly degraded = signal<readonly string[]>([]);

  readonly snapshot = computed<DebugSnapshot>(() =>
    buildSnapshot({
      now: this.clock(),
      kitVersion: this.context.kitVersion,
      env: this.context.env,
      kit: this.context.kit,
      apiPatterns: this.context.apiPatterns,
      oauth: this.oauth(),
      scan: this.scan(),
      discovery: this.discovery(),
      jwks: this.jwks(),
      callback: this.callback(),
      events: this.events(),
      http: this.http(),
      probes: this.probes(),
      flags: this.flags(),
      degraded: this.degraded(),
    }),
  );

  constructor(readonly context: StoreContext) {
    this.now = context.now ?? Date.now;
    this.clock.set(this.now());
    this.flags = signal<KitFlags>({
      startedAt: this.now(),
      interceptorSeen: false,
      patchActive: false,
      resourceTimingActive: false,
      untrackedRequests: 0,
      wasLoggedIn: false,
    });
  }

  /** Registers a function called after every mutation. Returns the unsubscribe function. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Advances the clock so time-dependent findings (token expiry...) are re-evaluated. */
  touch(): void {
    this.clock.set(this.now());
    this.notify();
  }

  addEvent(event: Omit<KitEvent, 'id' | 'at'> & { at?: number }): KitEvent {
    const at = event.at ?? this.now();
    const stored: KitEvent = { ...event, id: this.nextEventId++, at };
    if (event.type === 'token_refresh_error' && event.grant === undefined) {
      // Decided now from the live HTTP records; persisted with the event.
      stored.grant = inferFailedGrant({ http: this.http(), callback: this.callback(), startedAt: this.flags().startedAt, failureAt: at, restored: false });
      stored.summary = refineGrantSummary(stored.summary, stored.grant);
    }
    this.events.update((list) => pushBounded(list, stored, this.context.maxEvents));
    this.touch();
    return stored;
  }

  /** Replaces the timeline (restoring the events persisted before a page reload). Ids are re-numbered. */
  restoreEvents(events: readonly KitEvent[]): void {
    const restored = events.map((event): KitEvent => {
      const { grant, ...rest } = event;
      // Only known values come back from the storage; anything else is `unknown`.
      const known = isKnownGrant(grant) ? grant : event.type === 'token_refresh_error' ? 'unknown' : undefined;
      return { ...rest, id: this.nextEventId++, restored: true, ...(known ? { grant: known } : {}) };
    });
    this.events.update((list) => [...restored, ...list].slice(-this.context.maxEvents));
    this.touch();
  }

  clearEvents(): void {
    this.events.set([]);
    this.touch();
  }

  addHttp(record: HttpRecord): void {
    this.http.update((list) => pushBounded(list, record, this.context.maxHttpRecords));
    this.touch();
  }

  patchHttp(id: number, patch: Partial<HttpRecord>): void {
    this.http.update((list) => list.map((record) => (record.id === id ? { ...record, ...patch } : record)));
    this.touch();
  }

  setScan(scan: LibScan): void {
    this.scan.set(scan);
    this.touch();
  }

  setOAuth(status: DebugSnapshot['oauth']): void {
    this.oauth.set(status);
    this.touch();
  }

  setDiscovery(state: DiscoveryState): void {
    this.discovery.set(state);
    this.touch();
  }

  setJwks(state: JwksState): void {
    this.jwks.set(state);
    this.touch();
  }

  setCallback(info: CallbackInfo | null): void {
    this.callback.set(info);
    this.touch();
  }

  setProbe(outcome: ProbeOutcome): void {
    this.probes.update((map) => ({ ...map, [outcome.url]: outcome }));
    this.touch();
  }

  patchFlags(patch: Partial<KitFlags>): void {
    this.flags.update((flags) => ({ ...flags, ...patch }));
    this.touch();
  }

  setDegraded(labels: readonly string[]): void {
    this.degraded.set(labels);
    this.touch();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      this.context.guard.run('store.listener', listener);
    }
  }
}
