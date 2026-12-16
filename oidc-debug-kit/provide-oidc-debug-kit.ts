import { APP_BOOTSTRAP_LISTENER, ENVIRONMENT_INITIALIZER, EnvironmentProviders, inject, makeEnvironmentProviders, Provider } from '@angular/core';
import { KitRuntime } from './core/kit-runtime';
import { OIDC_DEBUG_KIT_CONFIG, OidcDebugKitConfig } from './kit-config';
import { OidcDebugKit } from './kit-facade';
import { DebugPanelDef, DebugProbe, OIDC_DEBUG_PANELS, OIDC_DEBUG_PROBES, OIDC_DEBUG_RULES } from './kit-tokens';
import type { DiagnosticRule } from './core/state/model';
import { builtinPanelProviders } from './panels/builtin-panels';

/** Optional extension of the kit: `provideOidcDebugKit(config, withPanel(...), withRule(...))`. */
export interface OidcDebugKitFeature {
  providers: Provider[];
  excludePanels?: string[];
}

/** Adds a tab to the panel. */
export function withPanel(panel: DebugPanelDef): OidcDebugKitFeature {
  return { providers: [{ provide: OIDC_DEBUG_PANELS, multi: true, useValue: panel }] };
}

/** Adds a diagnostic rule (a rule with a built-in id replaces the built-in one). */
export function withRule(rule: DiagnosticRule): OidcDebugKitFeature {
  return { providers: [{ provide: OIDC_DEBUG_RULES, multi: true, useValue: rule }] };
}

/** Adds a user-triggered probe (listed in the Tools tab). */
export function withProbe(probe: DebugProbe): OidcDebugKitFeature {
  return { providers: [{ provide: OIDC_DEBUG_PROBES, multi: true, useValue: probe }] };
}

/** Removes built-in tabs, e.g. `withoutPanels('network')`. */
export function withoutPanels(...ids: string[]): OidcDebugKitFeature {
  return { providers: [], excludePanels: ids };
}

/**
 * Installs the OIDC Debug Kit. Active only in Angular dev mode (`isDevMode()`) or with `enabled: true`; in a production
 * build without `enabled` it is a total no-op (nothing started, nothing injected, no DOM).
 *
 *     providers: [
 *       provideHttpClient(withInterceptors([/* yours *\/, oidcDebugInterceptor])),   // LAST
 *       provideOidcDebugKit({ apiUrlPatterns: ['https://api.example.com'] }),
 *     ]
 */
export function provideOidcDebugKit(config: OidcDebugKitConfig = {}, ...features: OidcDebugKitFeature[]): EnvironmentProviders {
  if (config.enabled === false) {
    return makeEnvironmentProviders([]);
  }
  const exclude = [...(config.panels?.exclude ?? []), ...features.flatMap((feature) => feature.excludePanels ?? [])];
  const merged: OidcDebugKitConfig = { ...config, panels: { ...config.panels, exclude } };
  return makeEnvironmentProviders([
    { provide: OIDC_DEBUG_KIT_CONFIG, useValue: merged },
    KitRuntime,
    OidcDebugKit,
    ...builtinPanelProviders(),
    ...features.flatMap((feature) => feature.providers),
    // Starts early: `oauth.events` is not replayed, and apps often load the discovery document before the bootstrap ends.
    { provide: ENVIRONMENT_INITIALIZER, multi: true, useValue: () => inject(KitRuntime).start() },
    // Mounts the floating panel once the application is bootstrapped (lazy chunk, browser only).
    {
      provide: APP_BOOTSTRAP_LISTENER,
      multi: true,
      useFactory: () => {
        const runtime = inject(KitRuntime);
        return () => {
          void runtime.mount();
        };
      },
    },
  ]);
}
