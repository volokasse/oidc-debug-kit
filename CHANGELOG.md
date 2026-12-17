# Changelog

Semantic Versioning. The first entry MUST equal `OIDC_DEBUG_KIT_VERSION` in `oidc-debug-kit/version.ts` (checked by a test).
A change of `OidcDebugKitConfig` or of the extension contracts (`DiagnosticRule`, `DebugPanelDef`, `DebugProbe`) is a major version.

## [1.1.0]

Two new `API-*` rules that audit how the application and its API exchange tokens (47 rules in total). No change to `OidcDebugKitConfig` or to the extension contracts.

- `API-ID-ACCEPTED` (error): the API answered 2xx (or 304) to a request that carried the ID token. An API must refuse it: its audience is the client. Routes that also answer 2xx without any `Authorization` header are public and are ignored; the finding is `certain` when the same route refused another call (no token, or the access token), `probable` otherwise.
- `API-401-RECOVERY` (error / warning): what the page did after an API 401, judged only from what the kit can see in the page. It reports (1) a 401 followed, for 10 s, by no refresh, no new token, no logout and no successful replay; (2) a refresh that failed after a 401 with no login or logout after it; (3) a route that keeps answering 401 although the token was renewed (loop), or 4 identical refused calls within 5 s (burst, warning); (4) two or more refreshes started within 2 s of each other (one per failing request instead of one for all; an error when one of them failed). A full-page redirect to the login erases the page and its records, so a working "401 -> login" produces no finding; a reaction made inside the page (router navigation) cannot be seen, hence the `probable` confidence.

## [1.0.0]

First release.

- `provideOidcDebugKit(config?, ...features)`, `oidcDebugInterceptor` (public functional interceptor, to register last), `<oidc-debug-panel>`, `OidcDebugKit` facade, `withPanel` / `withRule` / `withProbe` / `withoutPanels`.
- Dev mode only (`isDevMode()`) unless `enabled: true`; total no-op otherwise, and on the server.
- Collectors: `oauth.events` (started at bootstrap), callback URL analysis, library storage, HttpClient interceptor, optional `fetch` / `XMLHttpRequest` patch (`patchFetchXhr`, off by default), Resource Timing.
- Discovery document + JWKS fetched by the kit with a diff against the configuration, CORS-vs-network reachability probe.
- 42 diagnostic rules from the catalogue (DISC, CFG, CB, TOK, REF, SESS, API, ENV) + 3 `KIT-*` rules.
- Panels: Findings, Tokens, Config & discovery, Events, Network, Session, Tools.
- Predicted authorization request (URL and parameters computed from the configuration; nothing is sent).
- Actions: masked report (Markdown / JSON) copy and download, force refresh, clear OAuth storage, re-run discovery, decode a pasted JWT.
- Timeline persisted in `sessionStorage` (bounded, masked, never a token).
- Tested (fresh apps, real login, diagnostics, development and production builds): Angular 19.2.x (CLI 19.2.27, TypeScript 5.7.3) + angular-oauth2-oidc 19.0.0; Angular 18.2.14 (CLI 18.2.21, TypeScript 5.5.4) + angular-oauth2-oidc 18.0.0; Angular 17.3.12 (CLI 17.3.17, TypeScript 5.4.5, rxjs 7.8.2) + angular-oauth2-oidc 17.0.2. The Angular 17 and 18 CLIs print an "unsupported Node.js version" warning under Node 24; it did not prevent the builds. Angular 17.0-17.2, 18.0-18.1 and 20+: not tested.
- Documentation shipped in the zip: `INSTALL.md` (step by step, from a new Angular project), `oidc-debug-kit/README.md` (reference), optional read-only `verify-install.mjs`.
- Known limitations: one `OAuthService` per page; 20 catalogue rules are not implemented (listed in the README); UI in English; timestamps in UTC; NgModule hosts, zoneless mode, SSR, Safari / Firefox, screen readers and real identity providers (Keycloak, Entra ID, Auth0) untested. Blind spot: an unregistered `redirect_uri` ends on the IdP's own error page, so the kit sees nothing on return (see `CFG-REDIRECT` and the IdP page).

### Corrections de recette (acceptance test, folded into 1.0.0)

- `REF-NOT-ARMED` now fires when `setupAutomaticSilentRefresh()` was never called (or was stopped); no alert when the library has no such method; no more "was due Ns ago" when nothing is armed.
- A replayed callback URL no longer produces false `REF-GRANT` / `REF-DEAD` / `REFRESH FAILED`: a `token_refresh_error` counts only if the failing `/token` call was `grant_type=refresh_token`.
- `REF-GRANT`, `REF-DEAD` and the `REFRESH FAILED` banner state derive from the LATEST refresh outcome. The failed grant is decided once, when the event is captured, and stored in the event (`grant`, persisted in `events:v1`): a failed first code exchange, a replayed callback, a restored event of unknown grant, or a failure older than the current token no longer trigger refresh findings (this also fixes a false `REFRESH FAILED` after a replayed callback followed by a reload).
- `REF-GRANT` help text is specific to a refresh (expired, already used, revoked, SSO session ended); a failed code exchange gets its own text (replayed code, `redirect_uri`, PKCE).
- Masking: `code`, `state`, `nonce` and `session_state` show at most 3 characters plus the length (`abc…(len=43)`) on screen and in exports; the PKCE verifier, refresh token and client secret show only length and fingerprint.
- `CB-CODE-REUSE` detects a code replayed after a reload (short fingerprints, never the code, in `sessionStorage`, 20 at most).
- `CFG-GUARDS-OFF` is `info` (not counted in the badge) with the code flow; `warning` for implicit / hybrid flows or when other checks are disabled.
- `API-401` reads `WWW-Authenticate` and the error body, and compares the expected audience / issuer with the token; signature hint from `kid` vs JWKS.
- `KIT-INTERCEPTOR`: `info` instead of `warning` when traffic is seen through the `patchFetchXhr` patch.
- TypeScript 5.2 to 5.4 compatibility (`TS2345`), checked by `kit:typecheck:ts52` / `kit:typecheck:ts54` in the source repository.
- `Alt+Shift+O` moves the focus into the dialog like a click; `Esc` on the launcher closes it.
- Exports: no double masking (`code=...(len=15)`), idempotent masking; `GET (timing only)` for Resource Timing entries.
- Accessibility (axe): heading order, focusable scrollable regions, each with a `role="region"` and an `aria-label` (for example "Predicted authorization URL", "Access token payload (JSON)").
- `verify-install.mjs` reports the installed Angular version and its status: 19.2 verified; 18.2 and 17.3 verified by fresh-app acceptance (login + diagnostics); any other version untested (not a failure).
- Docs: `ng serve --prebundle=false` tip for a blank page (`NG0203`, also without the kit; reproduced on Angular 19.2 and 17.3, 18.2 not checked), zip file name vs download name, `standalone: true` reminder for Angular 17 / 18, the sample app of `INSTALL.md` now calls `setupAutomaticSilentRefresh()` (a healthy login shows 0 errors and 0 warnings; `REF-NOT-ARMED` explained), version matrix updated.
