import { Injector } from '@angular/core';
import { OAuthModuleConfig, OAuthService, OAuthStorage } from 'angular-oauth2-oidc';
import { Observable } from 'rxjs';
import { errorMessage } from './util';

/**
 * THE ONLY FILE that imports `angular-oauth2-oidc` (it is tiny on purpose: it is part of the initial bundle, while the
 * rest of the kit is loaded lazily). Everything else works on the structural `LibLike` interface and on plain data, so
 * differences between library versions are fixed here and in `oauth-access.ts` only.
 *
 * Reads are limited to public properties of `OAuthService`, the public `OAuthStorage` and two protected fields that are
 * read defensively (`_storage`, `automaticRefreshSubscription`): a missing field gives "unknown", never an error.
 */

/** Structural view of the parts of OAuthService the kit uses. */
export interface LibLike {
  events?: Observable<unknown>;
  getAccessToken?: () => string;
  getIdToken?: () => string;
  getRefreshToken?: () => string;
  hasValidAccessToken?: () => boolean;
  hasValidIdToken?: () => boolean;
  getAccessTokenExpiration?: () => number;
  getIdTokenExpiration?: () => number;
  getGrantedScopes?: () => unknown;
  refreshToken?: () => Promise<unknown>;
  silentRefresh?: (params?: object, noPrompt?: boolean) => Promise<unknown>;
  logOut?: (noRedirectToLogoutUrl?: boolean) => void;
  [key: string]: unknown;
}

export interface StorageLike {
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

export interface ModuleConfigLike {
  resourceServer?: { allowedUrls?: string[]; sendAccessToken?: boolean };
}

export interface ResolvedOAuth {
  lib: LibLike;
  storage: StorageLike | null;
  moduleConfig: ModuleConfigLike | null;
}

export interface OAuthResolution {
  resolved: ResolvedOAuth | null;
  /** Why the OAuthService could not be obtained (shown in the Overview). */
  cause?: string | undefined;
}

const NOT_PROVIDED = 'OAuthService is not provided in the root injector (provideOAuthClient() / OAuthModule.forRoot()).';

/** Finds the host's OAuthService. Must run with an injector that can see the host's providers (the root one). */
export function resolveOAuth(injector: Injector, factory?: () => unknown): OAuthResolution {
  try {
    const candidate: unknown = factory ? factory() : injector.get(OAuthService, null);
    if (candidate === null || candidate === undefined || typeof candidate !== 'object') {
      return { resolved: null, cause: NOT_PROVIDED };
    }
    return {
      resolved: {
        lib: candidate as LibLike,
        storage: injector.get(OAuthStorage, null) as StorageLike | null,
        moduleConfig: injector.get(OAuthModuleConfig, null) as ModuleConfigLike | null,
      },
    };
  } catch (error) {
    // NullInjectorError on HttpClient (provideHttpClient missing), a DI cycle in the host, ...
    return { resolved: null, cause: errorMessage(error) };
  }
}
