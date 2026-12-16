import { signal } from '@angular/core';

export interface RevealedToken {
  kind: 'access' | 'id';
  /** Raw token, kept in memory ONLY while revealed (30 s), never exported, never stored. */
  value: string;
  until: number;
}

/**
 * UI state shared by the floating shell, the panel component and the facade. Plain signals; the "render" hook lets the
 * detached view re-render when something changes (see `RenderScheduler`).
 */
export class KitUiState {
  readonly open = signal(false);
  readonly tab = signal('findings');
  readonly revealed = signal<RevealedToken | null>(null);
  /** Short feedback message ("Report copied"), cleared after a few seconds. */
  readonly notice = signal<string | null>(null);
  private render: (() => void) | null = null;

  setRenderer(render: (() => void) | null): void {
    this.render = render;
  }

  /** Asks the view to re-render (coalesced by the scheduler). */
  requestRender(): void {
    this.render?.();
  }
}
