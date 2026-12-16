import { ChangeDetectionStrategy, Component, computed, inject, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../../core/kit-runtime';
import { previewAuthorizationUrl } from '../../core/probes/auth-url-preview';
import { diffDiscovery } from '../../core/probes/discovery-diff';
import { dateTime, KeyValue, rowsOf } from '../../ui/format';
import { STYLES_BASE } from '../../ui/styles';

@Component({
  selector: 'odk-config-panel',
  standalone: true,
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_BASE],
  template: `
    <h3>Effective configuration of OAuthService</h3>
    @if (s().config?.configured) {
      <table>
        @for (row of config(); track row.key) {
          <tr><th scope="row">{{ row.key }}</th><td>{{ row.value }}</td></tr>
        }
      </table>
      <p class="muted">Secrets are never copied: the client secret is shown as present/absent, custom query parameters as keys only. <code>issuer</code> is overwritten by the library after the discovery: the kit shows the value captured before.</p>
    } @else {
      <p class="warning">OAuthService.configure() has not been called yet (clientId and issuer are still the library defaults).</p>
    }

    <h3>Learned from the discovery document (by the library)</h3>
    <table>
      @for (row of lib(); track row.key) {
        <tr><th scope="row">{{ row.key }}</th><td>{{ row.value }}</td></tr>
      }
    </table>

    <h3>Discovery document fetched by the kit</h3>
    <div class="row">
      <span [class]="discoveryClass()">{{ s().discovery.status }}</span>
      <code>{{ s().discovery.url ?? '-' }}</code>
      @if (s().discovery.fetchedAt) {
        <span class="muted">at {{ time(s().discovery.fetchedAt) }}</span>
      }
      <button type="button" (click)="rerun()">Re-run discovery + JWKS</button>
    </div>
    @if (s().discovery.error) {
      <p class="error">{{ s().discovery.error }}</p>
    }
    @if (diff().length > 0) {
      <table>
        <tr><th>Field</th><th>Configured / learned</th><th>Discovery says</th><th>Status</th></tr>
        @for (row of diff(); track row.field + row.configured) {
          <tr>
            <td>{{ row.field }}</td><td>{{ row.configured }}</td><td>{{ row.discovered }}</td>
            <td [class]="row.status === 'differs' ? 'error' : row.status === 'match' ? 'ok' : 'muted'">{{ row.status }}@if (row.note) { <span class="muted"> · {{ row.note }}</span> }</td>
          </tr>
        }
      </table>
    }

    <h3>JWKS fetched by the kit</h3>
    <p>
      <span [class]="jwksClass()">{{ s().jwks.status }}</span> <code>{{ s().jwks.url ?? '-' }}</code>
      @if (s().jwks.cacheControl) { · Cache-Control: {{ s().jwks.cacheControl }} }
    </p>
    @if (s().jwks.error) {
      <p class="error">{{ s().jwks.error }}</p>
    }
    @if (s().jwks.keys.length > 0) {
      <table>
        <tr><th>kid</th><th>kty</th><th>use</th><th>alg</th><th>x5t</th></tr>
        @for (key of s().jwks.keys; track key.kid) {
          <tr><td>{{ key.kid }}</td><td>{{ key.kty }}</td><td>{{ key.use }}</td><td>{{ key.alg }}</td><td>{{ key.x5t }}</td></tr>
        }
      </table>
      <p class="muted">The key material (n, e) is deliberately not displayed.</p>
    }

    <h3>Predicted authorization request</h3>
    @if (preview(); as p) {
      <p class="muted">Computed from the configuration: state, nonce and PKCE values are random per login (placeholders here). Nothing is sent.</p>
      <pre tabindex="0" role="region" aria-label="Predicted authorization URL">{{ p.url }}</pre>
      <table>
        @for (param of p.params; track param.name) {
          <tr><th scope="row">{{ param.name }}</th><td>{{ param.value }}@if (param.generated) { <span class="muted"> (generated at login)</span> }</td></tr>
        }
      </table>
      <p>Then <code>POST {{ s().lib?.tokenEndpoint ?? 'token_endpoint' }}</code> with: @for (item of p.tokenRequest; track item.name) { <code>{{ item.name }}={{ item.value }}</code> }</p>
    } @else {
      <p class="muted">Not available yet (no authorization endpoint known).</p>
    }
  `,
})
export class ConfigPanelComponent {
  private readonly runtime = inject(KitRuntime);
  protected readonly s = computed(() => this.runtime.store.snapshot());
  protected readonly time = dateTime;
  protected readonly config = computed<KeyValue[]>(() => rowsOf(this.s().config, undefined).filter((row) => row.value !== ''));
  protected readonly lib = computed<KeyValue[]>(() => {
    const lib = this.s().lib;
    return lib
      ? rowsOf(lib, ['loginUrl', 'tokenEndpoint', 'userinfoEndpoint', 'logoutUrl', 'revocationEndpoint', 'discoveryDocumentLoaded', 'jwksKeyCount', 'validationHandler', 'storageKind', 'automaticRefresh', 'resourceServer'])
      : [];
  });
  protected readonly diff = computed(() => diffDiscovery(this.s().config, this.s().lib, this.s().discovery.doc));
  protected readonly preview = computed(() => previewAuthorizationUrl(this.s().config, this.s().lib, this.s().discovery.doc));

  protected discoveryClass(): string {
    const status = this.s().discovery.status;
    return status === 'ok' ? 'ok' : status === 'error' ? 'error' : 'muted';
  }

  protected jwksClass(): string {
    const status = this.s().jwks.status;
    return status === 'ok' ? 'ok' : status === 'error' ? 'error' : 'muted';
  }

  protected rerun(): void {
    void this.runtime.rerunDiscovery();
  }
}
