import { buildTokenView } from './jwt/token-view';
import type { LibLike, ModuleConfigLike, StorageLike } from './oauth-resolve';
import { fingerprintOf } from './redact/redactor';
import type { ConfigView, LibScan, LibState, RefreshView, StorageEntry, StorageKind, StorageView } from './state/model';
import { Dict, isRecord, parseStoredMillis } from './util';

/**
 * Reads the host's OAuthService through the structural `LibLike` interface (the library itself is only imported by
 * `oauth-resolve.ts`): config, state learned from the discovery document, storage, decoded tokens. Read-only except for
 * the explicit actions (force refresh, clear storage).
 */

/** Keys the library writes in its storage (source of `angular-oauth2-oidc` 19, see the diagnostics catalogue). */
export const LIB_STORAGE_KEYS: readonly string[] = [
  'access_token', 'access_token_stored_at', 'expires_at', 'refresh_token', 'id_token', 'id_token_claims_obj',
  'id_token_expires_at', 'id_token_stored_at', 'granted_scopes', 'session_state', 'nonce', 'PKCE_verifier', 'requested_route',
];

export class OAuthAccess {
  /** Issuer as configured by the host, captured BEFORE the discovery document overwrites `oauth.issuer`. */
  configuredIssuer: string | undefined;

  constructor(
    private readonly lib: LibLike,
    private readonly injectedStorage: StorageLike | null,
    private readonly moduleConfig: ModuleConfigLike | null,
  ) {}

  events(): LibLike['events'] | null {
    return this.lib.events ?? null;
  }

  private str(name: string): string | undefined {
    const value = this.lib[name];
    return typeof value === 'string' ? value : undefined;
  }

  private bool(name: string): boolean | undefined {
    const value = this.lib[name];
    return typeof value === 'boolean' ? value : undefined;
  }

  private num(name: string): number | undefined {
    const value = this.lib[name];
    return typeof value === 'number' ? value : undefined;
  }

  private storage(): StorageLike | null {
    // The library's own storage first (`setStorage` may have replaced the injected one).
    const own = this.lib['_storage'];
    if (own && typeof (own as StorageLike).getItem === 'function') {
      return own as StorageLike;
    }
    return this.injectedStorage;
  }

  private read(key: string): string | null {
    try {
      return this.storage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  /** Raw tokens, for IMMEDIATE decoding/fingerprinting only (never stored by the kit). */
  rawTokens(): { access: string; id: string; refresh: string } {
    const call = (fn: (() => string) | undefined): string => {
      try {
        return fn?.call(this.lib) ?? '';
      } catch {
        return '';
      }
    };
    return { access: call(this.lib.getAccessToken), id: call(this.lib.getIdToken), refresh: call(this.lib.getRefreshToken) };
  }

  /** Fingerprints used to tell which token travelled in an `Authorization` header. */
  tokenFingerprints(): { access?: string; id?: string } {
    const tokens = this.rawTokens();
    return {
      ...(tokens.access ? { access: fingerprintOf(tokens.access) } : {}),
      ...(tokens.id ? { id: fingerprintOf(tokens.id) } : {}),
    };
  }

  readConfig(): ConfigView {
    const clientSecret = this.lib['dummyClientSecret'];
    const customQuery = this.lib['customQueryParams'];
    const customToken = this.lib['customTokenParameters'];
    const requireHttps = this.lib['requireHttps'];
    return {
      configured: !!this.str('clientId') || !!this.str('issuer'),
      issuer: this.str('issuer'),
      clientId: this.str('clientId'),
      redirectUri: this.str('redirectUri'),
      postLogoutRedirectUri: this.str('postLogoutRedirectUri'),
      scope: this.str('scope'),
      responseType: this.str('responseType'),
      oidc: this.bool('oidc'),
      requireHttps: typeof requireHttps === 'boolean' || requireHttps === 'remoteOnly' ? requireHttps : undefined,
      strictDiscoveryDocumentValidation: this.bool('strictDiscoveryDocumentValidation'),
      skipIssuerCheck: this.bool('skipIssuerCheck'),
      disableAtHashCheck: this.bool('disableAtHashCheck'),
      skipSubjectCheck: this.bool('skipSubjectCheck'),
      disablePKCE: this.bool('disablePKCE'),
      useSilentRefresh: this.bool('useSilentRefresh'),
      silentRefreshRedirectUri: this.str('silentRefreshRedirectUri'),
      silentRefreshTimeout: this.num('silentRefreshTimeout'),
      timeoutFactor: this.num('timeoutFactor'),
      clockSkewInSec: this.num('clockSkewInSec'),
      decreaseExpirationBySec: this.num('decreaseExpirationBySec'),
      fallbackAccessTokenExpirationTimeInSec: this.num('fallbackAccessTokenExpirationTimeInSec'),
      preserveRequestedRoute: this.bool('preserveRequestedRoute'),
      useHttpBasicAuth: this.bool('useHttpBasicAuth'),
      nonceStateSeparator: this.str('nonceStateSeparator'),
      sessionChecksEnabled: this.bool('sessionChecksEnabled'),
      showDebugInformation: this.bool('showDebugInformation'),
      clearHashAfterLogin: this.bool('clearHashAfterLogin'),
      hasClientSecret: typeof clientSecret === 'string' && clientSecret.length > 0,
      customQueryParamKeys: isRecord(customQuery) ? Object.keys(customQuery) : [],
      customTokenParameters: Array.isArray(customToken) ? customToken.filter((item): item is string => typeof item === 'string') : [],
    };
  }

  private storageKind(): StorageKind {
    const storage = this.storage();
    if (!storage) {
      return 'unknown';
    }
    try {
      if (storage === (window.sessionStorage as unknown)) {
        return 'sessionStorage';
      }
      if (storage === (window.localStorage as unknown)) {
        return 'localStorage';
      }
    } catch {
      return 'unknown';
    }
    return /memory/i.test(storage.constructor?.name ?? '') ? 'memory' : 'custom';
  }

  private callBool(name: 'hasValidAccessToken' | 'hasValidIdToken'): boolean {
    try {
      return this.lib[name] ? !!(this.lib[name] as () => boolean).call(this.lib) : false;
    } catch {
      return false;
    }
  }

  private callNumber(name: 'getAccessTokenExpiration' | 'getIdTokenExpiration'): number | undefined {
    try {
      const value = this.lib[name] ? (this.lib[name] as () => number).call(this.lib) : undefined;
      return typeof value === 'number' && value > 0 ? value : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The library (15 to 19) declares `automaticRefreshSubscription` without an initial value: it exists only once
   * `setupAutomaticSilentRefresh()` ran (the `token_expires` timer, on the other hand, is armed by the library itself and
   * says nothing about it). So "method present + field never assigned" means "never set up". Read-only, nothing is wrapped.
   */
  private automaticRefreshState(subscription: unknown): LibState['automaticRefresh'] {
    if (subscription === undefined || subscription === null) {
      return typeof this.lib['setupAutomaticSilentRefresh'] === 'function' ? 'never-armed' : 'unknown';
    }
    return (subscription as { closed?: unknown }).closed === false ? 'armed' : 'not-armed';
  }

  readLib(): LibState {
    const jwks = this.lib['jwks'];
    let granted: string[] | null = null;
    try {
      const value = this.lib.getGrantedScopes?.call(this.lib);
      granted = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : null;
    } catch {
      granted = null;
    }
    const subscription = this.lib['automaticRefreshSubscription'];
    const validationHandler = this.lib['tokenValidationHandler'];
    const resourceServer = this.moduleConfig?.resourceServer;
    return {
      loginUrl: this.str('loginUrl'),
      logoutUrl: this.str('logoutUrl'),
      tokenEndpoint: this.str('tokenEndpoint'),
      userinfoEndpoint: this.str('userinfoEndpoint'),
      revocationEndpoint: this.str('revocationEndpoint'),
      discoveryDocumentLoaded: this.bool('discoveryDocumentLoaded') ?? false,
      jwksKeyCount: isRecord(jwks) && Array.isArray(jwks['keys']) ? jwks['keys'].length : null,
      hasValidAccessToken: this.callBool('hasValidAccessToken'),
      hasValidIdToken: this.callBool('hasValidIdToken'),
      accessTokenExpiration: this.callNumber('getAccessTokenExpiration'),
      idTokenExpiration: this.callNumber('getIdTokenExpiration'),
      grantedScopes: granted,
      validationHandler: validationHandler && typeof validationHandler === 'object' ? (validationHandler.constructor?.name ?? 'unknown') : 'none',
      storageKind: this.storageKind(),
      automaticRefresh: this.automaticRefreshState(subscription),
      configuredIssuer: this.configuredIssuer,
      resourceServer: {
        present: !!resourceServer,
        sendAccessToken: resourceServer?.sendAccessToken === true,
        allowedUrls: resourceServer?.allowedUrls ?? [],
      },
    };
  }

  readStorage(): StorageView {
    const entries: StorageEntry[] = LIB_STORAGE_KEYS.map((key) => {
      const value = this.read(key);
      return { key, present: value !== null && value !== '', length: value?.length ?? 0, fingerprint: value ? fingerprintOf(value) : undefined };
    });
    return {
      entries,
      accessTokenStoredAt: parseStoredMillis(this.read('access_token_stored_at')),
      expiresAt: parseStoredMillis(this.read('expires_at')),
      idTokenStoredAt: parseStoredMillis(this.read('id_token_stored_at')),
      idTokenExpiresAt: parseStoredMillis(this.read('id_token_expires_at')),
    };
  }

  /** Value of one storage key (used by the callback analysis; the value is compared, never kept). */
  storageValue(key: string): string | null {
    return this.read(key);
  }

  /** Full scan: config, library state, storage, decoded tokens. `previousRefreshFp` drives the rotation counter. */
  scan(now: number, rolesClaimPath: string, previous: LibScan | null): LibScan {
    const config = this.readConfig();
    if (!this.configuredIssuer && config.issuer && !this.discoveryAlreadyApplied()) {
      this.configuredIssuer = config.issuer;
    }
    const lib = this.readLib();
    const storage = this.readStorage();
    const raw = this.rawTokens();
    const access = buildTokenView('access', raw.access, {
      rolesClaimPath,
      clientId: config.clientId,
      storedAt: storage.accessTokenStoredAt,
      libExpiresAt: storage.expiresAt,
    });
    const id = buildTokenView('id', raw.id, {
      rolesClaimPath,
      clientId: config.clientId,
      storedAt: storage.idTokenStoredAt,
      libExpiresAt: storage.idTokenExpiresAt,
    });
    const refreshFp = raw.refresh ? fingerprintOf(raw.refresh) : undefined;
    const previousRefresh = previous?.refresh;
    const rotated = !!previousRefresh?.fingerprint && !!refreshFp && previousRefresh.fingerprint !== refreshFp;
    const refresh: RefreshView = {
      present: !!raw.refresh,
      length: raw.refresh.length,
      fingerprint: refreshFp,
      rotations: (previousRefresh?.rotations ?? 0) + (rotated ? 1 : 0),
    };
    return { at: now, config, lib, storage, access, id, refresh };
  }

  /** After `discovery_document_loaded` the library has overwritten `issuer`: it is no longer "what the host configured". */
  private discoveryApplied = false;
  markDiscoveryApplied(): void {
    this.discoveryApplied = true;
  }
  private discoveryAlreadyApplied(): boolean {
    return this.discoveryApplied;
  }

  /** "Force a refresh": the same mechanism the library uses for its automatic refresh (see catalogue 2.8). */
  async forceRefresh(): Promise<'refresh_token' | 'iframe'> {
    const config = this.readConfig();
    const iframe = config.useSilentRefresh === true || (config.responseType !== undefined && config.responseType !== 'code');
    if (iframe) {
      await this.lib.silentRefresh?.call(this.lib, {}, true);
      return 'iframe';
    }
    await this.lib.refreshToken?.call(this.lib);
    return 'refresh_token';
  }

  /** (a) `logOut(true)`: library way, emits `logout`, no redirect. (b) raw removal of the known keys. */
  clearStorage(mode: 'library' | 'raw'): void {
    if (mode === 'library' && typeof this.lib.logOut === 'function') {
      this.lib.logOut.call(this.lib, true);
      return;
    }
    const storage = this.storage();
    for (const key of [...LIB_STORAGE_KEYS, ...this.readConfig().customTokenParameters]) {
      try {
        storage?.removeItem(key);
      } catch {
        /* storage blocked: nothing more can be done */
      }
    }
  }

  /** For tests and reports: the raw object (never rendered). */
  get debugHandle(): Dict {
    return this.lib;
  }
}
