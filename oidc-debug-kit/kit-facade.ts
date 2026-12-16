import { inject, Injectable } from '@angular/core';
import { KitRuntime } from './core/kit-runtime';
import type { DebugSnapshot } from './core/state/model';

/** Small public API to drive the kit from code (e.g. a button of your own that opens the panel). */
@Injectable()
export class OidcDebugKit {
  private readonly runtime = inject(KitRuntime);

  /** `false` in a production build (without `enabled: true`), on the server, or when `enabled: false`. */
  isEnabled(): boolean {
    return this.runtime.active;
  }

  open(): void {
    this.runtime.setOpen(true);
  }

  close(): void {
    this.runtime.setOpen(false);
  }

  toggle(): void {
    this.runtime.setOpen(!this.runtime.ui.open());
  }

  /** Immutable view of everything the kit knows (never a raw token), or `null` when inactive. */
  snapshot(): DebugSnapshot | null {
    return this.runtime.active ? this.runtime.snapshot() : null;
  }

  /** Masked report (Markdown or JSON), or an empty string when inactive. */
  exportReport(format: 'markdown' | 'json' = 'markdown'): string {
    return this.runtime.active ? this.runtime.exportReport(format) : '';
  }
}
