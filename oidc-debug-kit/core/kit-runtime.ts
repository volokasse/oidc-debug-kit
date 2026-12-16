import { isPlatformBrowser, DOCUMENT } from '@angular/common';
import { computed, DestroyRef, inject, Injectable, Injector, isDevMode, NgZone, PLATFORM_ID, Signal, signal, VERSION } from '@angular/core';
import { OIDC_DEBUG_KIT_CONFIG, resolveConfig, ResolvedKitConfig } from '../kit-config';
import { DebugProbe, OIDC_DEBUG_PROBES, OIDC_DEBUG_RULES, ProbeResult } from '../kit-tokens';
import { OIDC_DEBUG_KIT_VERSION } from '../version';
import { HttpRecorder } from './collectors/http-recorder';
import { KitPersistence } from './collectors/persistence';
import { Guard } from './guard';
import type { KitCore } from './kit-core';
import { resolveOAuth, ResolvedOAuth } from './oauth-resolve';
import { maskUrl } from './redact/redactor';
import { DebugStore } from './state/debug-store';
import type { DebugSnapshot, EnvView, Finding, KitView } from './state/model';
import { KitUiState } from './state/ui-state';

export interface MountHandle {
  destroy(): void;
}

/** What has to be captured from the very first millisecond, before the heavy part of the kit is loaded. */
export interface EarlyCapture {
  /** Library events (NOT replayed by the library) with the time they were emitted. */
  events: { event: unknown; at: number }[];
  /** Page load, and the OAuth bits of the storage as they were BEFORE the library processed the callback URL. */
  loadUrl: string;
  currentUrl: string;
  separator: string;
  nonceInStorage: string | null;
  verifierInStorage: boolean;
  startedAt: number;
}

/**
 * The light half of the kit (it is part of the application's initial bundle: keep it small). It decides whether the kit is
 * active at all, owns the store, the HTTP recorder (used by the interceptor) and the early capture of library events, then
 * loads the heavy half (`KitCore`: collectors, rules, report, probes, patch) with a dynamic `import()`.
 *
 * It does NOTHING until `start()` is called by the environment initializer, and `start()` does nothing outside a browser,
 * or when the kit is not enabled (production build without `enabled: true`, or `enabled: false`): that is the "total
 * no-op" guarantee. In that case the heavy chunk is never even requested.
 */
@Injectable()
export class KitRuntime {
  readonly config: ResolvedKitConfig = resolveConfig(inject(OIDC_DEBUG_KIT_CONFIG));
  readonly guard = new Guard();
  readonly ui = new KitUiState();

  readonly injector = inject(Injector);
  readonly ngZone = inject(NgZone);
  private readonly platformId = inject(PLATFORM_ID);
  readonly doc = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  readonly extraRules = ((inject(OIDC_DEBUG_RULES, { optional: true }) ?? []) as readonly unknown[]).flat();
  readonly probes: readonly DebugProbe[] = ((inject(OIDC_DEBUG_PROBES, { optional: true }) ?? []) as readonly (DebugProbe | readonly DebugProbe[])[]).flat() as DebugProbe[];

  /** `true` once started in an enabled browser. */
  active = false;
  store!: DebugStore;
  recorder: HttpRecorder | null = null;
  persistence!: KitPersistence;
  win: (Window & typeof globalThis) | null = null;
  /** The heavy half, `null` until its chunk is loaded (and forever when the kit is inactive). */
  readonly core = signal<KitCore | null>(null);
  /** Findings of the rules; empty until the core is loaded. */
  findings: Signal<readonly Finding[]> = signal<readonly Finding[]>([]);
  readonly probeResults = signal<Readonly<Record<string, ProbeResult | 'running'>>>({});
  /** Resolves when the kit is fully started (immediately when inactive). */
  readonly ready: Promise<void>;
  private resolveReady!: () => void;

  private started = false;
  private lastSavedEvents: unknown = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private mounted: MountHandle | null = null;
  private mounting = false;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private unsubscribers: (() => void)[] = [];
  private stopEarlySubscription: (() => void) | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    this.ready = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });
  }

  // ---- life cycle -------------------------------------------------------------------------------------------------

  /** Called by the environment initializer. Safe to call twice. */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    const config = this.config;
    const win = this.doc.defaultView as (Window & typeof globalThis) | null;
    if (!isPlatformBrowser(this.platformId) || config.enabled === false || (config.enabled !== true && !isDevMode()) || !win) {
      this.resolveReady();
      return;
    }
    this.win = win;
    this.active = true;
    const guard = this.guard;
    const nativeFetch = win.fetch.bind(win);

    this.persistence = new KitPersistence(guard, config.maxEvents, win);
    const store = new DebugStore({
      kitVersion: OIDC_DEBUG_KIT_VERSION,
      env: this.readEnv(win),
      kit: this.kitView(),
      apiPatterns: config.apiUrlPatterns,
      maxEvents: config.maxEvents,
      maxHttpRecords: config.maxHttpRecords,
      guard,
    });
    this.store = store;
    store.patchFlags({ wasLoggedIn: this.persistence.readWasLoggedIn() });
    // Events persisted before the last page load (an OAuth redirect reloads the whole page).
    store.restoreEvents(this.persistence.loadEvents());
    store.addEvent({ source: 'kit', type: 'page_load', kind: 'info', summary: `Page loaded: ${maskUrl(win.location.href)}` });
    guard.onChange(() => store.setDegraded(guard.degraded()));

    // Authorization codes already exchanged before THIS page load: a replayed callback URL (reload, back button) is a reuse.
    const earlierCodes = new Set(this.persistence.loadCodeFingerprints());
    const codeLedger = { seenOnEarlierLoad: (fingerprint: string) => earlierCodes.has(fingerprint), remember: (fingerprint: string) => this.persistence.rememberCodeFingerprint(fingerprint) };
    this.recorder = new HttpRecorder(
      store,
      guard,
      () => this.core()?.access ?? null,
      (url) => this.core()?.onNoResponse(url),
      codeLedger,
    );
    this.findings = computed(() => this.core()?.evaluate(store.snapshot()) ?? []);
    this.unsubscribers.push(store.onChange(() => this.scheduleSave()), store.onChange(() => this.ui.requestRender()));
    const prefs = this.persistence.loadUi();
    this.ui.tab.set(prefs.tab ?? 'findings');

    // Early capture: everything that cannot wait for the heavy chunk.
    const resolution = resolveOAuth(this.injector, config.oauthService);
    const resolved = resolution.resolved;
    store.setOAuth(resolved ? { status: 'ok' } : { status: 'not-found', cause: resolution.cause });
    const early: EarlyCapture = {
      events: [],
      loadUrl: win.location.href,
      currentUrl: win.location.href,
      separator: typeof resolved?.lib['nonceStateSeparator'] === 'string' ? resolved.lib['nonceStateSeparator'] : ';',
      nonceInStorage: this.readStorage(resolved, 'nonce'),
      verifierInStorage: !!this.readStorage(resolved, 'PKCE_verifier'),
      startedAt: Date.now(),
    };
    if (resolved?.lib.events) {
      const subscription = this.ngZone.runOutsideAngular(() =>
        resolved.lib.events?.subscribe((event) => {
          early.events.push({ event, at: Date.now() });
        }),
      );
      if (subscription) {
        this.stopEarlySubscription = () => subscription.unsubscribe();
      }
    }

    this.destroyRef.onDestroy(() => this.destroy());
    void this.loadCore(resolved, early, nativeFetch);
    if (config.initiallyOpen || prefs.open) {
      this.setOpen(true);
    }
  }

  private async loadCore(resolved: ResolvedOAuth | null, early: EarlyCapture, nativeFetch: typeof fetch): Promise<void> {
    try {
      const module = await import('./kit-core');
      if (!this.active) {
        return;
      }
      // Hand over: from now on the core subscribes by itself (the early subscription is dropped, nothing is lost: the
      // buffered events are replayed first, synchronously).
      this.stopEarlySubscription?.();
      this.stopEarlySubscription = null;
      const core = new module.KitCore(this, resolved, early, nativeFetch);
      this.core.set(core);
      core.start();
    } catch (error) {
      this.guard.run('core.load', () => {
        throw error;
      });
    } finally {
      this.resolveReady();
    }
  }

  private readStorage(resolved: ResolvedOAuth | null, key: string): string | null {
    try {
      const own = resolved?.lib['_storage'];
      const storage = own && typeof (own as { getItem?: unknown }).getItem === 'function' ? (own as { getItem(key: string): string | null }) : resolved?.storage;
      return (storage as { getItem?(key: string): string | null } | null | undefined)?.getItem?.(key) ?? null;
    } catch {
      return null;
    }
  }

  /** Mounts the floating panel (lazy chunk). No-op when inactive or `autoMount: false`. */
  async mount(): Promise<void> {
    if (!this.active || !this.config.autoMount || this.mounted || this.mounting) {
      return;
    }
    this.mounting = true;
    try {
      const ui = await import('../ui/kit-mount');
      if (this.active) {
        this.mounted = ui.mountKitUi(this);
      }
    } catch (error) {
      this.guard.run('mount', () => {
        throw error;
      });
    } finally {
      this.mounting = false;
    }
  }

  destroy(): void {
    if (!this.active) {
      return;
    }
    this.active = false;
    this.stopTicker();
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers = [];
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
    }
    this.unsubscribers.forEach((fn) => fn());
    this.unsubscribers = [];
    this.stopEarlySubscription?.();
    this.stopEarlySubscription = null;
    this.core()?.destroy();
    this.mounted?.destroy();
    this.mounted = null;
    this.ui.setRenderer(null);
    this.resolveReady();
  }

  recorderIfActive(): HttpRecorder | null {
    return this.active ? this.recorder : null;
  }

  /** Runs `fn` after `delay` ms outside the Angular zone; cleared on destroy. */
  later(fn: () => void, delay: number): void {
    this.ngZone.runOutsideAngular(() => this.timers.push(setTimeout(fn, delay)));
  }

  // ---- data and actions (delegated to the core once loaded) ---------------------------------------------------------

  snapshot(): DebugSnapshot {
    return this.store.snapshot();
  }

  rescan(): void {
    this.core()?.rescan();
  }

  async rerunDiscovery(): Promise<void> {
    await this.core()?.rerunDiscovery();
  }

  async forceRefresh(): Promise<string> {
    const core = this.core();
    if (!core) {
      throw new Error('The kit is still loading');
    }
    return core.forceRefresh();
  }

  clearOAuthStorage(mode: 'library' | 'raw'): void {
    this.core()?.clearOAuthStorage(mode);
  }

  clearTimeline(): void {
    this.store.clearEvents();
    this.persistence.clearEvents();
  }

  async runProbe(id: string): Promise<void> {
    await this.core()?.runProbe(id);
  }

  revealToken(kind: 'access' | 'id'): void {
    this.core()?.revealToken(kind);
  }

  hideToken(): void {
    this.ui.revealed.set(null);
    this.ui.requestRender();
  }

  exportReport(format: 'markdown' | 'json' = 'markdown'): string {
    return this.core()?.exportReport(format) ?? '';
  }

  async copyReport(format: 'markdown' | 'json'): Promise<boolean> {
    return (await this.core()?.copyReport(format)) ?? false;
  }

  downloadReport(format: 'markdown' | 'json'): void {
    this.core()?.downloadReport(format);
  }

  notify(message: string): void {
    this.ui.notice.set(message);
    this.ui.requestRender();
    this.later(() => {
      if (this.ui.notice() === message) {
        this.ui.notice.set(null);
        this.ui.requestRender();
      }
    }, 4000);
  }

  // ---- panel state ------------------------------------------------------------------------------------------------

  setOpen(open: boolean): void {
    if (!this.active) {
      return;
    }
    this.ui.open.set(open);
    if (open) {
      this.rescan();
      this.startTicker();
    } else {
      this.stopTicker();
    }
    this.persistence.saveUi({ open, tab: this.ui.tab() });
    this.ui.requestRender();
  }

  setTab(tab: string): void {
    this.ui.tab.set(tab);
    this.persistence.saveUi({ open: this.ui.open(), tab });
    this.ui.requestRender();
  }

  // ---- ticker (only while the panel is open) ----------------------------------------------------------------------

  startTicker(): void {
    if (this.ticker !== null || !this.active) {
      return;
    }
    this.ngZone.runOutsideAngular(() => {
      this.ticker = setInterval(() => {
        this.guard.run('ticker', () => {
          this.rescan();
          this.store.touch();
        });
      }, 1000);
    });
  }

  stopTicker(): void {
    if (this.ticker !== null) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  // ---- helpers ----------------------------------------------------------------------------------------------------

  private kitView(): KitView {
    const config = this.config;
    return {
      version: OIDC_DEBUG_KIT_VERSION,
      rolesClaimPath: config.rolesClaimPath,
      expectedAudience: config.expectedAudience,
      expectedIssuer: config.expectedIssuer,
      expectedScopes: config.expectedScopes,
      apiUrlPatterns: config.apiUrlPatterns.map((pattern) => String(pattern)),
      redact: config.redact,
      patchFetchXhr: config.patchFetchXhr,
      libVersion: config.libVersion,
      noDiscoveryAfterMs: config.noDiscoveryAfterMs,
      interceptorWarningAfterMs: config.interceptorWarningAfterMs,
    };
  }

  private readEnv(win: Window): EnvView {
    const hostname = win.location.hostname;
    let writable = false;
    try {
      win.sessionStorage.setItem('oidc-debug-kit:probe', '1');
      win.sessionStorage.removeItem('oidc-debug-kit:probe');
      writable = true;
    } catch {
      writable = false;
    }
    let timeZone = 'unknown';
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      /* keep unknown */
    }
    return {
      origin: win.location.origin,
      protocol: win.location.protocol,
      hostname,
      isLocalhost: ['localhost', '127.0.0.1', '[::1]'].includes(hostname),
      isSecureContext: win.isSecureContext,
      baseHref: this.doc.baseURI,
      userAgent: win.navigator.userAgent,
      language: win.navigator.language,
      timeZone,
      cookieEnabled: win.navigator.cookieEnabled,
      angularVersion: VERSION.full,
      storageWritable: writable,
      referrer: this.doc.referrer ? maskUrl(this.doc.referrer) : '',
    };
  }

  /** Debounced write of the timeline to sessionStorage. */
  private scheduleSave(): void {
    const events = this.store.events();
    if (events === this.lastSavedEvents || this.saveTimer !== null) {
      return;
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.lastSavedEvents = this.store.events();
      this.persistence.saveEvents(this.store.events());
    }, 300);
  }
}
