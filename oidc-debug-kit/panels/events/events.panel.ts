import { ChangeDetectionStrategy, Component, computed, inject, signal, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../../core/kit-runtime';
import { clock, json } from '../../ui/format';
import { STYLES_BASE } from '../../ui/styles';

type Filter = 'all' | 'errors' | 'lib' | 'kit';

@Component({
  selector: 'odk-events-panel',
  standalone: true,
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_BASE],
  template: `
    <div class="row">
      <label>Show
        <select (input)="setFilter($event)">
          <option value="all">everything</option>
          <option value="errors">errors only</option>
          <option value="lib">library events</option>
          <option value="kit">kit observations</option>
        </select>
      </label>
      <button type="button" (click)="clear()">Clear timeline</button>
      <span class="muted">{{ events().length }} of {{ total() }} · newest first · "↻" = restored after a page reload (an OAuth login reloads the page several times)</span>
    </div>
    <table>
      <tr><th>Time</th><th>Source</th><th>Event</th><th>What it means</th></tr>
      @for (event of events(); track event.id) {
        <tr>
          <td>{{ time(event.at) }}@if (event.restored) { <span title="restored after a reload"> ↻</span> }</td>
          <td>{{ event.source }}</td>
          <td [class]="event.kind"><code>{{ event.type }}</code></td>
          <td>
            {{ event.summary }}
            @if (event.details) {
              <details><summary>details</summary><pre tabindex="0" role="region" [attr.aria-label]="'Details of event ' + event.type + ' #' + event.id + ' (JSON)'">{{ pretty(event.details) }}</pre></details>
            }
          </td>
        </tr>
      } @empty {
        <tr><td colspan="4" class="muted">No event yet.</td></tr>
      }
    </table>
    <p class="muted">Event names can mislead: <code>token_refreshed</code> is also emitted after the FIRST code exchange, and <code>token_refresh_error</code> also reports a failed first exchange. The library does not replay events: the timeline starts when the kit started.</p>
  `,
})
export class EventsPanelComponent {
  private readonly runtime = inject(KitRuntime);
  protected readonly filter = signal<Filter>('all');
  protected readonly time = clock;
  protected readonly pretty = json;
  protected readonly total = computed(() => this.runtime.store.events().length);
  protected readonly events = computed(() => {
    const filter = this.filter();
    return [...this.runtime.store.events()]
      .filter((event) => (filter === 'all' ? true : filter === 'errors' ? event.kind === 'error' : event.source === filter))
      .reverse();
  });

  protected setFilter(event: Event): void {
    this.filter.set((event.target as HTMLSelectElement).value as Filter);
  }

  protected clear(): void {
    this.runtime.clearTimeline();
  }
}
