import { ChangeDetectionStrategy, Component, computed, inject, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../../core/kit-runtime';
import { parseWwwAuthenticate } from '../../core/http/http-record';
import { explainOAuthErrorForGrant } from '../../core/oauth-errors';
import type { HttpView } from '../../core/state/model';
import { clock } from '../../ui/format';
import { STYLES_BASE } from '../../ui/styles';

@Component({
  selector: 'odk-network-panel',
  standalone: true,
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_BASE, 'td.nw{white-space:nowrap;overflow-wrap:normal;min-width:6.5em}'],
  template: `
    @if (!s().flags.interceptorSeen && s().flags.patchActive) {
      <p class="muted">
        Traffic is seen through the fetch/XHR patch only. Register <code>oidcDebugInterceptor</code> LAST for the full detail (final headers, /token request details).
      </p>
    } @else if (!s().flags.interceptorSeen) {
      <p class="warning">
        <strong>HttpClient traffic is not observed.</strong> Register <code>oidcDebugInterceptor</code> LAST:
        <code>provideHttpClient(withInterceptors([..., oidcDebugInterceptor]))</code>.
        @if (!s().flags.patchActive) { For raw fetch / axios calls set <code>patchFetchXhr: true</code>. }
      </p>
    }
    <p class="muted">
      Sources: HttpClient interceptor {{ s().flags.interceptorSeen ? 'active' : 'NOT seen' }} · fetch/XHR patch {{ s().flags.patchActive ? 'on' : 'off' }} · Resource Timing {{ s().flags.resourceTimingActive ? 'on (no headers, no bodies)' : 'unavailable' }}.
      Bodies are never captured: only methods, masked URLs, statuses, the shape of Authorization, and the standard error fields.
    </p>
    <table>
      <tr><th>Time</th><th>Kind</th><th>Request</th><th>Status</th><th>ms</th><th>Authorization</th></tr>
      @for (record of records(); track record.id) {
        <tr>
          <td class="nw">{{ time(record.at) }}</td>
          <td><span class="tag">{{ record.kind }}</span> <span class="muted">{{ record.source }}</span></td>
          <td>
            {{ record.method }} <code>{{ record.url }}</code>
            @if (record.grantType) { <span class="tag">grant_type={{ record.grantType }}</span> }
            @if (details(record); as text) { <div class="muted">{{ text }}</div> }
          </td>
          <td [class]="statusClass(record)">{{ record.status === null ? '…' : record.status }}@if (record.status === 0) { <div class="muted">{{ zeroText(record) }}</div> }</td>
          <td class="nw">{{ record.durationMs ?? '' }}</td>
          <td>{{ authText(record) }}</td>
        </tr>
      } @empty {
        <tr><td colspan="6" class="muted">Nothing recorded yet.</td></tr>
      }
    </table>
  `,
})
export class NetworkPanelComponent {
  private readonly runtime = inject(KitRuntime);
  protected readonly s = computed(() => this.runtime.store.snapshot());
  protected readonly time = clock;
  protected readonly records = computed(() => [...this.s().http].reverse());

  protected statusClass(record: HttpView): string {
    return record.status === null ? 'muted' : record.status === 0 || record.status >= 400 ? 'error' : 'ok';
  }

  protected authText(record: HttpView): string {
    if (record.source === 'resource-timing') {
      return 'not visible';
    }
    return record.authScheme ? `${record.authScheme} · ${record.tokenKind} token${record.tokenExpiredAtSend ? ' (EXPIRED when sent)' : ''}` : 'none';
  }

  protected zeroText(record: HttpView): string {
    const probe = this.s().probes[record.urlKey]?.result;
    return probe === 'reachable' ? 'no response, but the server is reachable: CORS' : probe === 'unreachable' ? 'no response, server unreachable' : 'no HTTP response (CORS / network)';
  }

  protected details(record: HttpView): string {
    const parts: string[] = [];
    const challenge = parseWwwAuthenticate(record.wwwAuthenticate);
    if (challenge) {
      parts.push(`WWW-Authenticate: ${challenge.scheme}${challenge.error ? ' error=' + challenge.error : ''}${challenge.error_description ? ' (' + challenge.error_description + ')' : ''}`);
    }
    const error = record.error;
    if (error) {
      const code = error.error ?? error.code;
      const text = [code, error.error_description ?? error.message].filter(Boolean).join(': ');
      parts.push(`error body: ${text}${explainOAuthErrorForGrant(error.error, record.grantType) ? ' - ' + explainOAuthErrorForGrant(error.error, record.grantType) : ''}`);
    }
    if (record.status === 401 || record.status === 403) {
      if (!challenge) {
        parts.push('WWW-Authenticate absent or not readable (cross-origin needs Access-Control-Expose-Headers)');
      }
    }
    return parts.join(' | ');
  }
}
