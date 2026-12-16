import { ComponentRef, createComponent, EnvironmentInjector, Injector, NgZone } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { KitRuntime, MountHandle } from '../core/kit-runtime';
import { DebugShellComponent } from './debug-shell.component';
import { ODK_MOUNTED, RenderScheduler } from './render-scheduler';

/** Does `event` match a shortcut such as `Alt+Shift+O`? Compares `event.code`, so AltGr/keyboard layouts do not matter. */
export function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.split('+').map((part) => part.trim().toLowerCase());
  const key = parts[parts.length - 1] ?? '';
  const wantsAlt = parts.includes('alt');
  const wantsShift = parts.includes('shift');
  const wantsCtrl = parts.includes('ctrl') || parts.includes('control');
  const code = event.code.toLowerCase();
  return event.altKey === wantsAlt && event.shiftKey === wantsShift && event.ctrlKey === wantsCtrl && (code === `key${key}` || code === key || event.key.toLowerCase() === key);
}

/**
 * Creates `<oidc-debug-root>` in `document.body` and renders the shell in it.
 *
 * Rendering strategy (decided by the M2 spike, see architecture.md): the component is created OUTSIDE the Angular zone
 * and its view is NOT attached to ApplicationRef. The kit calls `detectChanges()` itself through a RenderScheduler.
 */
export function mountKitUi(runtime: KitRuntime): MountHandle {
  const injector = runtime.injector;
  const environment = injector.get(EnvironmentInjector);
  const ngZone = injector.get(NgZone);
  const doc = injector.get(DOCUMENT);
  const host = doc.createElement('oidc-debug-root');
  host.setAttribute('ngSkipHydration', 'true');
  host.setAttribute('data-position', runtime.config.position);
  if (runtime.config.theme !== 'auto') {
    host.setAttribute('data-theme', runtime.config.theme);
  }
  doc.body.appendChild(host);

  let ref: ComponentRef<DebugShellComponent> | null = null;
  const scheduler = new RenderScheduler(() => ref?.changeDetectorRef.detectChanges(), runtime.guard, ngZone);
  runtime.ui.setRenderer(() => scheduler.request());

  ref = ngZone.runOutsideAngular(() =>
    createComponent(DebugShellComponent, {
      environmentInjector: environment,
      hostElement: host,
      elementInjector: Injector.create({ providers: [{ provide: ODK_MOUNTED, useValue: true }], parent: environment }),
    }),
  );
  runtime.guard.run('render', () => ref?.changeDetectorRef.detectChanges());

  const onKeydown = runtime.guard.wrap('shortcut', (event: KeyboardEvent) => {
    const shortcut = runtime.config.shortcut;
    if (shortcut && matchesShortcut(event, shortcut)) {
      event.preventDefault();
      // Same path as a click on the launcher (focus moves into the dialog, Esc closes it and returns the focus).
      if (ref) {
        ref.instance.toggle();
      } else {
        runtime.setOpen(!runtime.ui.open());
      }
    }
  });
  ngZone.runOutsideAngular(() => doc.addEventListener('keydown', onKeydown));
  // The view is detached: after ANY user interaction inside it (events cross shadow boundaries and reach the host element
  // AFTER the component handlers ran) ask for a re-render, so local component state (signals) is painted.
  // Bubble phase on purpose: it must run AFTER the handlers of the components. Only composed events cross the shadow boundary.
  const interactions = ['click', 'input', 'keydown'];
  const onInteraction = (): void => scheduler.request();
  ngZone.runOutsideAngular(() => interactions.forEach((type) => host.addEventListener(type, onInteraction)));

  return {
    destroy: () => {
      doc.removeEventListener('keydown', onKeydown);
      interactions.forEach((type) => host.removeEventListener(type, onInteraction));
      scheduler.destroy();
      runtime.ui.setRenderer(null);
      ref?.destroy();
      ref = null;
      host.remove();
    },
  };
}
