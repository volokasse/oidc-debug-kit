import { ChangeDetectionStrategy, Component, computed, inject, signal, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../../core/kit-runtime';
import { maskToken } from '../../core/redact/redactor';
import { copyText } from '../../core/report/clipboard';
import type { TokenView } from '../../core/state/model';
import { formatDuration } from '../../core/util';
import { DOCUMENT } from '@angular/common';
import { dateTime, json, KeyValue } from '../../ui/format';
import { STYLES_BASE } from '../../ui/styles';

@Component({
  selector: 'odk-tokens-panel',
  standalone: true,
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_BASE],
  template: `
    <p class="muted">Decoded locally for explanation only. The kit keeps the decoded view, never the raw token; the signature is masked.</p>
    @for (token of tokens(); track token.kind) {
      <section>
        <h3>{{ token.kind === 'access' ? 'Access token' : 'ID token' }} <span class="tag">{{ token.format }}</span></h3>
        @if (token.problem) {
          <p class="warning">{{ token.problem }}</p>
        }
        <table>
          @for (row of rows(token); track row.key) {
            <tr><th scope="row">{{ row.key }}</th><td>{{ row.value }}</td></tr>
          }
        </table>
        @if (token.roleCandidates.length > 0 && token.kind === 'access') {
          <p class="muted">Role-like claims found: @for (c of token.roleCandidates; track c.path) {<code>{{ c.path }}</code> } (configured path: <code>{{ rolesPath }}</code>)</p>
        }
        @if (token.header) {
          <details><summary>Header</summary><pre tabindex="0" role="region" [attr.aria-label]="token.kind === 'access' ? 'Access token header (JSON)' : 'ID token header (JSON)'">{{ pretty(token.header) }}</pre></details>
          <details open><summary>Payload (personal data is visible here, masked in exports)</summary><pre tabindex="0" role="region" [attr.aria-label]="token.kind === 'access' ? 'Access token payload (JSON)' : 'ID token payload (JSON)'">{{ pretty(token.payload) }}</pre></details>
          <p class="muted">Signature: [sig {{ token.signatureLength }} chars] (never shown)</p>
        }
        @if (revealed()?.kind === token.kind) {
          <p class="warning"><strong>Raw token shown for a few seconds:</strong></p>
          <pre tabindex="0" role="region" aria-label="Raw token (revealed for a few seconds)">{{ revealed()?.value }}</pre>
          <div class="row">
            <button type="button" (click)="copyRaw()">Copy raw token</button>
            <button type="button" (click)="hide()">Hide now</button>
          </div>
        } @else if (confirming() === token.kind) {
          <div class="row">
            <span class="warning">Show the raw token on screen for 30 s? Anyone seeing the screen could use it.</span>
            <button type="button" class="danger" (click)="reveal(token.kind)">Yes, reveal</button>
            <button type="button" (click)="confirming.set(null)">Cancel</button>
          </div>
        } @else {
          <button type="button" (click)="confirming.set(token.kind)">Reveal raw token…</button>
        }
      </section>
    } @empty {
      <p><strong>No token</strong>: the user is anonymous (or the library storage is empty).</p>
    }
    <h3>Refresh token</h3>
    @if (refresh().present) {
      <p>Present, opaque, never shown: {{ refresh().length }} chars, fingerprint <code>{{ refresh().fingerprint }}</code>, rotations observed since the kit started: {{ refresh().rotations }}.</p>
    } @else {
      <p class="muted">None stored.</p>
    }
  `,
})
export class TokensPanelComponent {
  private readonly runtime = inject(KitRuntime);
  private readonly doc = inject(DOCUMENT);
  protected readonly rolesPath = this.runtime.config.rolesClaimPath;
  protected readonly confirming = signal<string | null>(null);
  protected readonly revealed = this.runtime.ui.revealed;
  private readonly snapshot = computed(() => this.runtime.store.snapshot());
  protected readonly refresh = computed(() => this.snapshot().tokens.refresh);
  protected readonly tokens = computed(() => [this.snapshot().tokens.access, this.snapshot().tokens.id].filter((token): token is TokenView => token !== null));
  protected readonly pretty = json;

  protected rows(token: TokenView): KeyValue[] {
    const now = this.snapshot().now;
    const rows: KeyValue[] = [];
    const add = (key: string, value: string | undefined): void => {
      if (value !== undefined && value !== '') {
        rows.push({ key, value });
      }
    };
    const date = (seconds: number | undefined): string | undefined => {
      if (seconds === undefined) {
        return undefined;
      }
      const delta = Math.round(seconds - now / 1000);
      return `${dateTime(seconds * 1000)} (${delta >= 0 ? 'in ' + formatDuration(delta) : formatDuration(-delta) + ' ago'})`;
    };
    add('fingerprint', `${token.fingerprint} (${token.length} chars, ${token.headerBytes} bytes in an Authorization header)`);
    add('alg / typ / kid', [token.alg, token.typ, token.kid].filter(Boolean).join(' / '));
    add('iss', token.iss);
    add('aud', token.aud.join(', '));
    add('azp', token.azp);
    add('scopes', token.scopes.join(' '));
    add(`roles at "${this.rolesPath}"`, token.roles.length ? token.roles.join(', ') : '(none)');
    add('iat', date(token.iat));
    add('nbf', date(token.nbf));
    add('exp', date(token.exp));
    add('auth_time', date(token.authTime));
    add('stored by the library at', dateTime(token.storedAt));
    add('library expires_at', token.libExpiresAt !== undefined ? `${dateTime(token.libExpiresAt)} (from expires_in, not from the exp claim)` : undefined);
    if (token.storedAt !== undefined && token.iat !== undefined) {
      add('clock skew (stored_at - iat)', `${Math.round((token.storedAt - token.iat * 1000) / 1000)} s (> 0: browser ahead, < 0: browser behind; a few hundred ms is network latency)`);
    }
    add('nonce / at_hash', `${token.hasNonce ? 'nonce' : 'no nonce'} / ${token.hasAtHash ? 'at_hash' : 'no at_hash'}`);
    add('biggest claims', token.topClaims.map((claim) => `${claim.name} ${claim.bytes}B`).join(', '));
    return rows;
  }

  protected reveal(kind: string): void {
    this.confirming.set(null);
    this.runtime.revealToken(kind === 'id' ? 'id' : 'access');
  }

  protected hide(): void {
    this.runtime.hideToken();
  }

  protected async copyRaw(): Promise<void> {
    const raw = this.revealed();
    if (raw) {
      const ok = await copyText(this.doc, raw.value);
      this.runtime.notify(ok ? `Raw ${raw.kind} token copied (${maskToken(raw.value)})` : 'Copy failed');
    }
  }
}
