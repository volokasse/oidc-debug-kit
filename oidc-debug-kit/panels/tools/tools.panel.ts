import { ChangeDetectionStrategy, Component, computed, inject, signal, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../../core/kit-runtime';
import { buildTokenView } from '../../core/jwt/token-view';
import { checkPastedToken } from '../../core/jwt/paste-check';
import { errorMessage } from '../../core/util';
import type { ProbeResult } from '../../kit-tokens';
import { json, severityLabel } from '../../ui/format';
import { STYLES_BASE } from '../../ui/styles';

type Pending = 'refresh' | 'clear-lib' | 'clear-raw' | null;

@Component({
  selector: 'odk-tools-panel',
  standalone: true,
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_BASE],
  template: `
    <h3>Report (for a ticket)</h3>
    <p class="muted">Masked: no token, refresh token, code, state or verifier; personal claims {{ policy === 'strict' ? 'masked' : 'INCLUDED (redact: relaxed)' }}.</p>
    <div class="row">
      <button type="button" class="primary" (click)="copy('markdown')">Copy report (Markdown)</button>
      <button type="button" (click)="copy('json')">Copy report (JSON)</button>
      <button type="button" (click)="download('markdown')">Download .md</button>
      <button type="button" (click)="download('json')">Download .json</button>
    </div>

    <h3>Actions on the library</h3>
    <div class="row">
      <button type="button" (click)="rerun()">Re-run discovery + JWKS (read-only)</button>
      <button type="button" (click)="pending.set('refresh')">Force a refresh…</button>
      <button type="button" (click)="pending.set('clear-lib')">Clear OAuth storage (oauth.logOut(true))…</button>
      <button type="button" (click)="pending.set('clear-raw')">Remove the library keys (raw)…</button>
    </div>
    @if (pending(); as action) {
      <div class="row" role="alert">
        <strong class="warning">{{ question(action) }}</strong>
        <button type="button" class="danger" (click)="confirm(action)">Yes, do it</button>
        <button type="button" (click)="pending.set(null)">Cancel</button>
      </div>
    }
    @if (result()) {
      <p [class]="resultClass()">{{ result()?.text }}</p>
    }

    <h3>Decode a pasted JWT</h3>
    <p class="muted">Decoded in this page only: nothing is sent, nothing is stored.</p>
    <textarea aria-label="JWT to decode" placeholder="eyJhbGciOi..." (input)="paste($event)"></textarea>
    @if (decoded(); as view) {
      <ul>
        @for (verdict of verdicts(); track verdict.text) {
          <li><span [class]="verdict.severity">{{ label(verdict.severity) }}</span> {{ verdict.text }}</li>
        }
      </ul>
      @if (view.header) {
        <details open><summary>Header and payload</summary><pre tabindex="0" role="region" aria-label="Decoded header and payload (JSON)">{{ pretty({ header: view.header, payload: view.payload }) }}</pre></details>
      }
    }

    @if (runtime.probes.length > 0) {
      <h3>Probes</h3>
      @for (probe of runtime.probes; track probe.id) {
        <div class="row">
          <button type="button" (click)="runProbe(probe.id)">{{ probe.title }}</button>
          <span class="muted">{{ probe.description }}</span>
        </div>
        @if (probeResult(probe.id); as outcome) {
          <p [class]="outcome === 'running' ? 'muted' : outcome.ok ? 'ok' : 'error'">{{ outcome === 'running' ? 'running…' : outcome.summary }}</p>
        }
      }
    }
  `,
})
export class ToolsPanelComponent {
  protected readonly runtime = inject(KitRuntime);
  protected readonly policy = this.runtime.config.redact;
  protected readonly pending = signal<Pending>(null);
  protected readonly result = signal<{ ok: boolean; text: string } | null>(null);
  private readonly pasted = signal('');
  protected readonly pretty = json;
  protected readonly label = severityLabel;

  protected readonly decoded = computed(() => {
    const raw = this.pasted().trim();
    return raw ? buildTokenView('access', raw, { rolesClaimPath: this.runtime.config.rolesClaimPath, clientId: this.runtime.store.scan()?.config.clientId }) : null;
  });
  protected readonly verdicts = computed(() => {
    const view = this.decoded();
    return view ? checkPastedToken(view, this.runtime.store.snapshot()) : [];
  });

  protected resultClass(): string {
    return this.result()?.ok ? 'ok' : 'error';
  }

  protected question(action: Exclude<Pending, null>): string {
    switch (action) {
      case 'refresh':
        return 'Force a refresh? A rotating refresh token is CONSUMED: the previous one stops working.';
      case 'clear-lib':
        return 'Clear the OAuth storage with oauth.logOut(true)? You will be logged out locally (no redirect, the IdP session stays).';
      default:
        return 'Remove all the library keys from the storage? You will be logged out locally.';
    }
  }

  protected async confirm(action: Exclude<Pending, null>): Promise<void> {
    this.pending.set(null);
    try {
      if (action === 'refresh') {
        const mode = await this.runtime.forceRefresh();
        this.result.set({ ok: true, text: `Refresh done (${mode}).` });
      } else {
        this.runtime.clearOAuthStorage(action === 'clear-lib' ? 'library' : 'raw');
        this.result.set({ ok: true, text: 'OAuth storage cleared.' });
      }
    } catch (error) {
      this.result.set({ ok: false, text: `Failed: ${errorMessage(error)}` });
    }
    this.runtime.ui.requestRender();
  }

  protected copy(format: 'markdown' | 'json'): void {
    void this.runtime.copyReport(format);
  }

  protected download(format: 'markdown' | 'json'): void {
    this.runtime.downloadReport(format);
  }

  protected rerun(): void {
    void this.runtime.rerunDiscovery().then(() => this.runtime.notify('Discovery + JWKS refreshed'));
  }

  protected paste(event: Event): void {
    this.pasted.set((event.target as HTMLTextAreaElement).value);
  }

  protected runProbe(id: string): void {
    void this.runtime.runProbe(id);
  }

  protected probeResult(id: string): ProbeResult | "running" | undefined {
    return this.runtime.probeResults()[id];
  }
}
