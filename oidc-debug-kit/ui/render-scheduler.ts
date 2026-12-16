import { InjectionToken, NgZone } from '@angular/core';
import { Guard } from '../core/guard';

/** Provided (`true`) by `mountKitUi` through the element injector: the view is detached and the kit drives rendering. */
export const ODK_MOUNTED = new InjectionToken<boolean>('ODK_MOUNTED');

/**
 * The floating UI is a view DETACHED from Angular's change detection (it is not attached to ApplicationRef), so a kit
 * event never triggers a global change-detection pass and an error in a template never reaches the host's ErrorHandler.
 * The kit therefore calls `detectChanges()` itself, coalesced in one microtask outside the Angular zone, inside a Guard.
 */
export class RenderScheduler {
  private pending = false;
  private destroyed = false;

  constructor(
    private readonly render: () => void,
    private readonly guard: Guard,
    private readonly ngZone: NgZone,
  ) {}

  request(): void {
    if (this.pending || this.destroyed) {
      return;
    }
    this.pending = true;
    this.ngZone.runOutsideAngular(() => {
      void Promise.resolve().then(() => {
        this.pending = false;
        if (!this.destroyed) {
          this.guard.run('render', this.render);
        }
      });
    });
  }

  destroy(): void {
    this.destroyed = true;
  }
}
