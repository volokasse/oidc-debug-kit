/**
 * Public API of the OIDC Debug Kit. Import ONLY from this barrel: everything else in the folder is internal.
 *
 * Requirements (peer dependencies): @angular/core and @angular/common >= 17, rxjs >= 7, angular-oauth2-oidc >= 15.
 * Verified with Angular 19.2 and angular-oauth2-oidc 19.0 (test suite + browser acceptance); 18.2 and 17.3 by a fresh-app acceptance (login + diagnostics); 17.0-17.2, 18.0-18.1 and 20+ are untested.
 */
export { provideOidcDebugKit, withPanel, withRule, withProbe, withoutPanels } from './provide-oidc-debug-kit';
export type { OidcDebugKitFeature } from './provide-oidc-debug-kit';
export { oidcDebugInterceptor } from './core/http/oidc-debug.interceptor';
export { OidcDebugPanelComponent } from './ui/oidc-debug-panel.component';
export { OidcDebugKit } from './kit-facade';
export { OIDC_DEBUG_KIT_VERSION } from './version';
export { OIDC_DEBUG_PANELS, OIDC_DEBUG_RULES, OIDC_DEBUG_PROBES } from './kit-tokens';
export type { DebugPanelDef, DebugProbe, ProbeResult, KitFetch } from './kit-tokens';
export type { OidcDebugKitConfig } from './kit-config';
export type { DebugSnapshot, DiagnosticRule, Finding, Severity, Confidence } from './core/state/model';
