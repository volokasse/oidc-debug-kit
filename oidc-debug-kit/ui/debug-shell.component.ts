import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, ViewChild, ViewEncapsulation } from '@angular/core';
import { KitRuntime } from '../core/kit-runtime';
import { OidcDebugPanelComponent } from './oidc-debug-panel.component';
import { STYLES_BASE, STYLES_TOKENS } from './styles';

const SHELL_CSS = `
:host{position:fixed;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;gap:6px;max-width:calc(100vw - 16px)}
:host([data-position=bottom-right]){right:8px;bottom:8px}
:host([data-position=bottom-left]){left:8px;bottom:8px;align-items:flex-start}
:host([data-position=top-right]){right:8px;top:8px}
:host([data-position=top-left]){left:8px;top:8px;align-items:flex-start}
:host([data-position^=top]) .fab{order:-1}
.box{width:min(48rem,calc(100vw - 16px));height:min(34rem,calc(100vh - 64px));background:var(--odk-bg);border:1px solid var(--odk-border);border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.35);overflow:hidden;display:flex}
.box>oidc-debug-panel{flex:1;min-width:0}
.fab{border-radius:999px;background:var(--odk-accent);color:var(--odk-bg);border-color:var(--odk-accent);padding:.35rem .8rem;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,.3)}
.badge{margin-left:.4rem;background:var(--odk-bg);color:var(--odk-warn);border-radius:999px;padding:0 .4rem;font-size:11px}
.badge.err{color:var(--odk-err)}
`;

/**
 * Floating launcher + non-modal dialog hosting `<oidc-debug-panel>`. Mounted by `mountKitUi()` outside the host's
 * component tree. Keyboard: the launcher is a real button (`aria-expanded` / `aria-controls`), Esc closes the dialog and
 * gives the focus back to the launcher, there is never a focus trap.
 */
@Component({
  selector: 'oidc-debug-shell',
  standalone: true,
  imports: [OidcDebugPanelComponent],
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [STYLES_TOKENS, STYLES_BASE, SHELL_CSS],
  template: `
    @if (ui.open()) {
      <section id="odk-box" class="box" role="dialog" aria-label="OIDC Debug Kit" tabindex="-1" (keydown.escape)="close()">
        <oidc-debug-panel />
      </section>
    }
    <button #fab type="button" class="fab" [attr.aria-expanded]="ui.open()" aria-controls="odk-box" (click)="toggle()" (keydown.escape)="closeFromLauncher()">
      OIDC Debug
      @if (errors() + warnings() > 0) {
        <span class="badge" [class.err]="errors() > 0" [attr.aria-label]="errors() + ' errors, ' + warnings() + ' warnings'">{{ errors() + warnings() }}</span>
      }
    </button>
  `,
})
export class DebugShellComponent {
  protected readonly runtime = inject(KitRuntime);
  protected readonly ui = this.runtime.ui;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @ViewChild('fab') private fab?: ElementRef<HTMLButtonElement>;

  protected readonly errors = computed(() => this.runtime.findings().filter((finding) => finding.severity === 'error').length);
  protected readonly warnings = computed(() => this.runtime.findings().filter((finding) => finding.severity === 'warning').length);

  /**
   * Same behaviour for a click on the launcher and for the keyboard shortcut (`mountKitUi` calls it): opening moves the
   * focus into the dialog (not modal: Tab can leave it), closing gives it back to the launcher when it was inside the kit.
   */
  toggle(): void {
    const wasOpen = this.ui.open();
    const focusWasInside = this.host.nativeElement.ownerDocument.activeElement === this.host.nativeElement;
    this.runtime.setOpen(!wasOpen);
    if (!wasOpen) {
      // Wait for the render: the dialog does not exist yet.
      setTimeout(() => this.host.nativeElement.shadowRoot?.getElementById('odk-box')?.focus());
    } else if (focusWasInside) {
      setTimeout(() => this.fab?.nativeElement.focus());
    }
  }

  protected close(): void {
    this.runtime.setOpen(false);
    setTimeout(() => this.fab?.nativeElement.focus());
  }

  protected closeFromLauncher(): void {
    if (this.ui.open()) {
      this.close();
    }
  }
}
