import { InjectionToken } from '@angular/core';
import type { RedactPolicy } from './core/redact/redactor';

/** Everything is optional: `provideOidcDebugKit()` alone is a valid configuration. */
export interface OidcDebugKitConfig {
  /**
   * `undefined` (default): active only in Angular dev mode (`isDevMode()`); a production build is a total no-op.
   * `true`: force on, even in a production build (explicit opt-in, e.g. a staging environment).
   * `false`: always off.
   */
  enabled?: boolean | undefined;
  /** Mount the floating panel automatically (default `true`). `false`: use `<oidc-debug-panel>` yourself. */
  autoMount?: boolean | undefined;
  position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | undefined;
  initiallyOpen?: boolean | undefined;
  /** Keyboard shortcut toggling the panel, `null` to disable. Default `Alt+Shift+O` (never Ctrl+Alt: AltGr on French keyboards). */
  shortcut?: string | null | undefined;
  theme?: 'auto' | 'light' | 'dark' | undefined;
  /** Timeline length (default 200). */
  maxEvents?: number | undefined;
  /** HTTP records kept (default 100). */
  maxHttpRecords?: number | undefined;
  /** URLs of YOUR API (prefix or RegExp). Requests carrying an `Authorization` header are also treated as API calls. */
  apiUrlPatterns?: (string | RegExp)[] | undefined;
  /** Dotted path of the roles claim (`roles`, `realm_access.roles`...). Default `roles`. */
  rolesClaimPath?: string | undefined;
  /** Audience(s) your API expects in the access token. Without it `TOK-AUD` cannot judge the access token. */
  expectedAudience?: string | string[] | undefined;
  /** Issuer your API expects in the access token. */
  expectedIssuer?: string | undefined;
  /** Scopes your API requires. */
  expectedScopes?: string[] | undefined;
  /** `strict` (default): personal claims masked in copy/export. `relaxed`: personal claims exported. Tokens never are. */
  redact?: RedactPolicy | undefined;
  /** Extra claim names to treat as personal data. */
  redactClaims?: string[] | undefined;
  /**
   * Also observe raw `fetch` and `XMLHttpRequest` calls (axios, third-party libraries). OFF by default: it patches two
   * browser globals. Restored when the kit is destroyed; never throws into the host.
   */
  patchFetchXhr?: boolean | undefined;
  /** Fabric returning the OAuthService when it is not the plain `OAuthService` token (called in an injection context). */
  oauthService?: (() => unknown) | undefined;
  /** Extra origins the kit may call for its probes (the issuer, the discovery endpoints and `apiUrlPatterns` are allowed). */
  allowedProbeOrigins?: string[] | undefined;
  /** Fetch discovery + JWKS once on start-up (default `true`; GET requests, no credentials). */
  autoDiscovery?: boolean | undefined;
  /** Show the "interceptor not registered" hint after this delay (default 4000 ms). */
  interceptorWarningAfterMs?: number | undefined;
  /** Show `CFG-NO-DISCOVERY` when `loginUrl` is still empty after this delay (default 8000 ms). */
  noDiscoveryAfterMs?: number | undefined;
  /** `angular-oauth2-oidc` exposes no version at run time: tell the kit if you want it in reports. */
  libVersion?: string | undefined;
  panels?: { exclude?: string[] | undefined; order?: string[] | undefined } | undefined;
}

export interface ResolvedKitConfig {
  enabled: boolean | undefined;
  autoMount: boolean;
  position: NonNullable<OidcDebugKitConfig['position']>;
  initiallyOpen: boolean;
  shortcut: string | null;
  theme: NonNullable<OidcDebugKitConfig['theme']>;
  maxEvents: number;
  maxHttpRecords: number;
  apiUrlPatterns: (string | RegExp)[];
  rolesClaimPath: string;
  expectedAudience: string[];
  expectedIssuer: string | undefined;
  expectedScopes: string[];
  redact: RedactPolicy;
  redactClaims: string[];
  patchFetchXhr: boolean;
  oauthService: (() => unknown) | undefined;
  allowedProbeOrigins: string[];
  autoDiscovery: boolean;
  interceptorWarningAfterMs: number;
  noDiscoveryAfterMs: number;
  libVersion: string | undefined;
  panels: { exclude: string[]; order: string[] };
}

export function resolveConfig(config: OidcDebugKitConfig = {}): ResolvedKitConfig {
  const audience = config.expectedAudience;
  return {
    enabled: config.enabled,
    autoMount: config.autoMount ?? true,
    position: config.position ?? 'bottom-right',
    initiallyOpen: config.initiallyOpen ?? false,
    shortcut: config.shortcut === undefined ? 'Alt+Shift+O' : config.shortcut,
    theme: config.theme ?? 'auto',
    maxEvents: Math.max(20, config.maxEvents ?? 200),
    maxHttpRecords: Math.max(10, config.maxHttpRecords ?? 100),
    apiUrlPatterns: config.apiUrlPatterns ?? [],
    rolesClaimPath: config.rolesClaimPath ?? 'roles',
    expectedAudience: audience === undefined ? [] : Array.isArray(audience) ? audience : [audience],
    expectedIssuer: config.expectedIssuer,
    expectedScopes: config.expectedScopes ?? [],
    redact: config.redact ?? 'strict',
    redactClaims: config.redactClaims ?? [],
    patchFetchXhr: config.patchFetchXhr ?? false,
    oauthService: config.oauthService,
    allowedProbeOrigins: config.allowedProbeOrigins ?? [],
    autoDiscovery: config.autoDiscovery ?? true,
    interceptorWarningAfterMs: config.interceptorWarningAfterMs ?? 4000,
    noDiscoveryAfterMs: config.noDiscoveryAfterMs ?? 8000,
    libVersion: config.libVersion,
    panels: { exclude: config.panels?.exclude ?? [], order: config.panels?.order ?? [] },
  };
}

/** Raw configuration given to `provideOidcDebugKit()`. */
export const OIDC_DEBUG_KIT_CONFIG = new InjectionToken<OidcDebugKitConfig>('OIDC_DEBUG_KIT_CONFIG');
