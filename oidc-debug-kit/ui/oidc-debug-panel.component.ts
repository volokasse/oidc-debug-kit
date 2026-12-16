import { isPlatformBrowser, NgComponentOutlet } from '@angular/common';
import {
  afterNextRender, ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, ElementRef, inject, NgZone, OnDestroy, OnInit, PLATFORM_ID, signal, Type, ViewEncapsulation,
} from '@angular/core';
import { KitRuntime } from '../core/kit-runtime';
import { countdownText, sessionLabel } from '../core/report/report-exporter';
import { OIDC_DEBUG_PANELS, DebugPanelDef } from '../kit-tokens';
import { OIDC_DEBUG_KIT_VERSION } from '../version';
import { ODK_MOUNTED, RenderScheduler } from './render-scheduler';
import { STYLES_BASE, STYLES_TOKENS } from './styles';

const PANEL_CSS = `
:host{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--odk-bg)}
.sum{padding:.5rem .7rem;border-bottom:1px solid var(--odk-border);background:var(--odk-soft)}
.sum .state{font-weight:700;letter-spacing:.03em}
.sum ul{list-style:none;padding:0;margin:.3rem 0 0}
.tabs{display:flex;flex-wrap:wrap;gap:2px;padding:.3rem .5rem 0;border-bottom:1px solid var(--odk-border)}
.tabs button{border-radius:6px 6px 0 0;border-bottom-color:transparent;background:none}
.tabs button[aria-selected=true]{background:var(--odk-bg);border-color:var(--odk-border);border-bottom-color:var(--odk-bg);font-weight:700;margin-bottom:-1px}
.main{flex:1;overflow:auto;padding:.7rem}
footer{padding:.25rem .7rem;border-top:1px solid var(--odk-border);display:flex;justify-content:space-between;gap:.5rem;color:var(--odk-muted);font-size:11px}
`;

/**
 * PUBLIC component `<oidc-debug-panel>`: summary banner + tab bar + the active panel. Used by the floating shell, and
 * usable on its own (`autoMount: false`) in a page of the host, e.g. a `/debug` route.
 *
 * ARIA: `tablist` / `tab` / `tabpanel` with arrow keys, Home and End; the only live region is the findings counter.
 */
@Component({
  selector: 'oidc-debug-panel',
  standalone: true,
  imports: [NgComponentOutlet],
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_TOKENS, STYLES_BASE, PANEL_CSS],
  template: `
    @if (!ready()) {
      <!-- nothing yet: the server and the first browser pass render the same empty view (hydration) -->
    } @else if (runtime?.active) {
      <h2 class="sr-only">OIDC Debug Kit</h2>
      <header class="sum">
        <span class="state" [class]="stateClass()">{{ summary().state }}</span>
        <span class="muted"> · {{ summary().expiry }}</span>
        <span aria-live="polite"> · {{ summary().errors }} error(s), {{ summary().warnings }} warning(s)</span>
        <ul>
          @for (finding of summary().top; track finding.ruleId + finding.title) {
            <li>
              <span [class]="finding.severity">{{ finding.severity === 'error' ? '✖ ERROR' : '▲ WARNING' }}</span>&nbsp;<button type="button" class="link" (click)="select('findings')">{{ finding.ruleId }}: {{ finding.title }}</button>
            </li>
          }
        </ul>
        <div class="muted">Last OAuth call: {{ summary().lastOAuth }} · last API call: {{ summary().lastApi }}{{ summary().skew }}</div>
      </header>
      <div class="tabs" role="tablist" aria-label="Debug panels" (keydown)="onTabKey($event)">
        @for (tab of tabs(); track tab.id) {
          <button
            type="button"
            role="tab"
            [id]="'odk-tab-' + tab.id"
            [attr.aria-selected]="tab.id === active()"
            [attr.aria-controls]="'odk-panel'"
            [attr.tabindex]="tab.id === active() ? 0 : -1"
            (click)="select(tab.id)"
          >
            {{ tab.title }}@if (badgeOf(tab) !== null) { <span class="tag">{{ badgeOf(tab) }}</span> }
          </button>
        }
      </div>
      <div class="main" id="odk-panel" role="tabpanel" tabindex="0" [attr.aria-labelledby]="'odk-tab-' + active()">
        @if (component(); as panel) {
          <ng-container [ngComponentOutlet]="panel" />
        } @else if (loadError()) {
          <p class="error">Could not load this panel: {{ loadError() }}</p>
        } @else {
          <p class="muted">Loading…</p>
        }
      </div>
      <footer>
        <span>OIDC Debug Kit v{{ version }} · timeline complete since the kit started · tokens never exported</span>
        <span>{{ notice() }}</span>
      </footer>
    } @else {
      <p class="muted" style="padding:.7rem">OIDC Debug Kit is inactive (production build, enabled:false, or not in a browser).</p>
    }
  `,
})
export class OidcDebugPanelComponent implements OnInit, OnDestroy {
  protected readonly runtime = inject(KitRuntime, { optional: true });
  private readonly extra = inject(OIDC_DEBUG_PANELS, { optional: true });
  private readonly mounted = inject(ODK_MOUNTED, { optional: true }) === true;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly ngZone = inject(NgZone);
  private scheduler: RenderScheduler | null = null;
  private readonly cache = new Map<string, Type<unknown>>();

  /**
   * Hydration guard: in manual mode the panel renders nothing until the first browser render has happened
   * (never on the server platform), so the server HTML and the first client pass match. Mounted by the
   * floating shell, the view only exists client-side and is ready at once.
   */
  protected readonly ready = signal(this.mounted);

  constructor() {
    if (!this.mounted && isPlatformBrowser(inject(PLATFORM_ID))) {
      afterNextRender(() => this.ready.set(true));
    }
  }

  protected readonly version = OIDC_DEBUG_KIT_VERSION;
  protected readonly component = signal<Type<unknown> | null>(null);
  protected readonly loadError = signal<string | null>(null);

  protected readonly tabs = computed(() => {
    const exclude = this.runtime?.config.panels.exclude ?? [];
    const order = this.runtime?.config.panels.order ?? [];
    const defs = ((this.extra ?? []) as readonly (DebugPanelDef | readonly DebugPanelDef[])[]).flat() as DebugPanelDef[];
    const rank = (def: DebugPanelDef): number => {
      const index = order.indexOf(def.id);
      return index >= 0 ? index - 1000 : def.order;
    };
    return defs.filter((def) => !exclude.includes(def.id)).sort((a, b) => rank(a) - rank(b));
  });

  protected readonly active = computed(() => {
    const wanted = this.runtime?.ui.tab() ?? 'findings';
    const tabs = this.tabs();
    return tabs.some((tab) => tab.id === wanted) ? wanted : (tabs[0]?.id ?? wanted);
  });

  protected readonly summary = computed(() => {
    const runtime = this.runtime;
    if (!runtime?.active) {
      return { state: '', expiry: '', errors: 0, warnings: 0, top: [], lastOAuth: '-', lastApi: '-', skew: '' };
    }
    const snapshot = runtime.store.snapshot();
    const findings = runtime.findings();
    const access = snapshot.tokens.access;
    const expMs = access?.exp !== undefined ? access.exp * 1000 : access?.libExpiresAt;
    const describe = (kind: 'oauth' | 'api'): string => {
      const record = [...snapshot.http].reverse().find((item) => (kind === 'oauth' ? item.oauth : item.kind === 'api'));
      return record ? `${record.method} ${record.kind} → ${record.status ?? '…'}` : '-';
    };
    const skewSeconds = access?.storedAt !== undefined && access.iat !== undefined ? Math.round((access.storedAt - access.iat * 1000) / 1000) : undefined;
    return {
      state: sessionLabel(snapshot),
      expiry: access ? countdownText(expMs, snapshot.now) : 'no access token',
      errors: findings.filter((finding) => finding.severity === 'error').length,
      warnings: findings.filter((finding) => finding.severity === 'warning').length,
      top: findings.filter((finding) => finding.severity === 'error' || finding.severity === 'warning').slice(0, 3),
      lastOAuth: describe('oauth'),
      lastApi: describe('api'),
      skew: skewSeconds === undefined ? '' : ` · clock skew ≈ ${skewSeconds}s`,
    };
  });

  protected notice(): string | null {
    return this.runtime?.ui.notice() ?? null;
  }

  protected stateClass(): string {
    const state = this.summary().state;
    return state === 'EXPIRED' || state === 'REFRESH FAILED' ? 'error' : state === 'EXPIRING' ? 'warning' : state === 'LOGGED IN' ? 'ok' : 'muted';
  }

  ngOnInit(): void {
    const runtime = this.runtime;
    if (!runtime?.active) {
      return;
    }
    if (!this.mounted) {
      // Manual mode: the view is attached to the host's tree. The kit asks for a check of THIS view, coalesced, inside the zone.
      this.scheduler = new RenderScheduler(() => this.ngZone.run(() => this.cdr.markForCheck()), runtime.guard, this.ngZone);
      runtime.ui.setRenderer(() => this.scheduler?.request());
      runtime.rescan();
      runtime.startTicker();
    }
    this.load(this.active());
  }

  ngOnDestroy(): void {
    if (!this.mounted && this.runtime) {
      this.scheduler?.destroy();
      this.runtime.ui.setRenderer(null);
      this.runtime.stopTicker();
    }
  }

  protected select(id: string): void {
    this.runtime?.setTab(id);
    this.load(id);
  }

  protected badgeOf(tab: DebugPanelDef): number | string | null {
    const runtime = this.runtime;
    if (!tab.badge || !runtime?.active) {
      return null;
    }
    const value = runtime.guard.run('badge', () => tab.badge?.(runtime.store.snapshot(), runtime.findings()) ?? null, null);
    return value === 0 ? null : value;
  }

  protected onTabKey(event: KeyboardEvent): void {
    const tabs = this.tabs();
    const index = tabs.findIndex((tab) => tab.id === this.active());
    let next = index;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        next = (index - 1 + tabs.length) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = tabs[next];
    if (target) {
      this.select(target.id);
      setTimeout(() => this.host.nativeElement.shadowRoot?.getElementById('odk-tab-' + target.id)?.focus());
    }
  }

  private load(id: string): void {
    const cached = this.cache.get(id);
    if (cached) {
      this.component.set(cached);
      this.loadError.set(null);
      return;
    }
    const def = this.tabs().find((tab) => tab.id === id);
    if (!def) {
      return;
    }
    this.component.set(null);
    this.loadError.set(null);
    def
      .load()
      .then((type) => {
        this.cache.set(id, type);
        if (this.active() === id) {
          this.component.set(type);
        }
        this.runtime?.ui.requestRender();
      })
      .catch((error: unknown) => {
        this.loadError.set(error instanceof Error ? error.message : String(error));
        this.runtime?.ui.requestRender();
      });
  }
}
