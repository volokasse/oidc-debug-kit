import { ChangeDetectionStrategy, Component, computed, inject, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../../core/kit-runtime';
import { NOT_VERIFIABLE_FROM_BROWSER } from '../../core/report/report-exporter';
import { Finding } from '../../core/state/model';
import { KeyValue, rowsOf, severityLabel } from '../../ui/format';
import { STYLES_BASE } from '../../ui/styles';

@Component({
  selector: 'odk-findings-panel',
  standalone: true,
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_BASE, '.f{border-left:3px solid var(--odk-border);padding-left:.6rem;margin-bottom:.8rem}.f.error{border-color:var(--odk-err)}.f.warning{border-color:var(--odk-warn)}'],
  template: `
    <p class="muted">Findings come from rules applied to what the browser can see. "No anomaly" never means "valid": the API does the real validation.</p>
    @for (finding of findings(); track finding.ruleId + finding.title) {
      <article class="f" [class]="'f ' + finding.severity">
        <h3>
          <span [class]="finding.severity">{{ label(finding.severity) }}</span> {{ finding.ruleId }} · {{ finding.title }}
          @if (finding.confidence) {
            <span class="tag">{{ finding.confidence }}</span>
          }
        </h3>
        @if (finding.detail) {
          <p>{{ finding.detail }}</p>
        }
        @if (evidence(finding).length > 0) {
          <table>
            @for (row of evidence(finding); track row.key) {
              <tr><th scope="row">{{ row.key }}</th><td>{{ row.value }}</td></tr>
            }
          </table>
        }
        @if (finding.hint) {
          <p><strong>Fix / next step:</strong> {{ finding.hint }}</p>
        }
      </article>
    } @empty {
      <p class="ok"><strong>No anomaly detected on the client side.</strong></p>
    }
    <details>
      <summary>What the browser cannot know (check these yourself)</summary>
      <ul>
        @for (item of notVerifiable; track item) {
          <li>{{ item }}</li>
        }
      </ul>
    </details>
  `,
})
export class FindingsPanelComponent {
  private readonly runtime = inject(KitRuntime);
  protected readonly findings = computed(() => this.runtime.findings());
  protected readonly notVerifiable = NOT_VERIFIABLE_FROM_BROWSER;
  protected label = severityLabel;

  protected evidence(finding: Finding): KeyValue[] {
    return rowsOf(finding.evidence);
  }
}
