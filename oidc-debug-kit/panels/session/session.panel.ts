import { ChangeDetectionStrategy, Component, computed, inject, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../../core/kit-runtime';
import { isRefreshFailureEvent } from '../../core/findings/rules/helpers';
import { formatDuration } from '../../core/util';
import { dateTime, KeyValue, rowsOf } from '../../ui/format';
import { STYLES_BASE } from '../../ui/styles';

const ARMED_TEXT: Record<'armed' | 'never-armed' | 'not-armed' | 'unknown', string> = {
  armed: 'yes',
  'never-armed': 'NO - setupAutomaticSilentRefresh() was never called',
  'not-armed': 'NO - stopped (subscription closed)',
  unknown: 'unknown (this library has no setupAutomaticSilentRefresh())',
};

@Component({
  selector: 'odk-session-panel',
  standalone: true,
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_BASE],
  template: `
    <h3>Refresh</h3>
    <table>
      @for (row of refresh(); track row.key) {
        <tr><th scope="row">{{ row.key }}</th><td>{{ row.value }}</td></tr>
      }
    </table>

    <h3>Storage used by the library: {{ s().lib?.storageKind ?? 'unknown' }}</h3>
    <table>
      <tr><th>Key</th><th>Present</th><th>Length</th><th>Fingerprint</th></tr>
      @for (entry of s().storage?.entries ?? []; track entry.key) {
        <tr><td><code>{{ entry.key }}</code></td><td [class]="entry.present ? 'ok' : 'muted'">{{ entry.present ? 'yes' : 'no' }}</td><td>{{ entry.present ? entry.length : '' }}</td><td>{{ entry.fingerprint ?? '' }}</td></tr>
      }
    </table>
    <p class="muted">Values are never displayed: only presence, size and a short fingerprint. Dates: stored at {{ date(s().storage?.accessTokenStoredAt) }} · expires_at {{ date(s().storage?.expiresAt) }}.</p>

    <h3>Callback (how this page was loaded)</h3>
    @if (s().callback; as cb) {
      <table>
        @for (row of callback(); track row.key) {
          <tr><th scope="row">{{ row.key }}</th><td>{{ row.value }}</td></tr>
        }
      </table>
    } @else {
      <p class="muted">The page was not loaded from an OAuth callback (no code, state or error in the URL the browser loaded).</p>
    }

    <h3>Environment</h3>
    <table>
      @for (row of env(); track row.key) {
        <tr><th scope="row">{{ row.key }}</th><td>{{ row.value }}</td></tr>
      }
    </table>
  `,
})
export class SessionPanelComponent {
  private readonly runtime = inject(KitRuntime);
  protected readonly s = computed(() => this.runtime.store.snapshot());
  protected readonly date = dateTime;
  protected readonly callback = computed<KeyValue[]>(() => rowsOf(this.s().callback));
  protected readonly env = computed<KeyValue[]>(() => {
    const s = this.s();
    return [...rowsOf(s.env), { key: 'local time', value: dateTime(s.now) }];
  });

  protected readonly refresh = computed<KeyValue[]>(() => {
    const s = this.s();
    const config = s.config;
    const rows: KeyValue[] = [];
    const mode = !config?.configured ? 'unknown (not configured)' : config.responseType === 'code' && config.useSilentRefresh !== true ? 'refresh_token grant (no iframe)' : 'hidden iframe (silent refresh, prompt=none)';
    rows.push({ key: 'mode deduced from the config', value: mode });
    const armed = s.lib?.automaticRefresh ?? 'unknown';
    rows.push({ key: 'automatic refresh armed', value: ARMED_TEXT[armed] });
    const storedAt = s.storage?.accessTokenStoredAt;
    const expiresAt = s.storage?.expiresAt;
    if (storedAt !== undefined && expiresAt !== undefined) {
      const factor = config?.timeoutFactor ?? 0.75;
      if (armed === 'armed') {
        const dueAt = storedAt + (expiresAt - storedAt) * factor + 1000;
        const delta = Math.round((dueAt - s.now) / 1000);
        rows.push({ key: `next refresh (timeoutFactor ${factor} + 1 s debounce)`, value: delta >= 0 ? `in ${formatDuration(delta)}` : `was due ${formatDuration(-delta)} ago (nothing happened: see the findings)` });
      } else if (armed === 'unknown') {
        rows.push({ key: 'next refresh', value: 'cannot be predicted (armed state unknown)' });
      } else {
        const left = Math.round((expiresAt - s.now) / 1000);
        rows.push({ key: 'next refresh', value: `none scheduled: the token ${left >= 0 ? `expires in ${formatDuration(left)}` : `expired ${formatDuration(-left)} ago`} and nothing will renew it` });
      }
    }
    const refreshEvents = s.events.filter((event) => ['token_refreshed', 'silently_refreshed', 'token_refresh_error', 'silent_refresh_error', 'silent_refresh_timeout'].includes(event.type) && isRefreshFailureEvent(s, event));
    const last = refreshEvents[refreshEvents.length - 1];
    rows.push({ key: 'last refresh result', value: last ? `${last.type} (${last.kind}) at ${dateTime(last.at)}` : 'none seen' });
    rows.push({ key: 'successes / failures seen', value: `${refreshEvents.filter((e) => e.kind === 'success').length} / ${refreshEvents.filter((e) => e.kind === 'error').length}` });
    rows.push({ key: 'refresh token', value: s.tokens.refresh.present ? `present, rotated ${s.tokens.refresh.rotations}x since the kit started` : 'none' });
    rows.push({ key: 'after a failure', value: 'the library does NOT retry and does not re-arm its timer: nothing is scheduled until the next login' });
    return rows;
  });
}
