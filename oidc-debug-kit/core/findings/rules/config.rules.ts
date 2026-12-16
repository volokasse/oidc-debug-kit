import type { DiagnosticRule } from '../../state/model';
import { asString } from '../../util';
import { explainStringDiff, finding, hasEvent, isLocalhostUrl, lastEvent, probeFor, rule, shortList } from './helpers';

/** DISC-* and CFG-* rules: configuration of the library and of the discovery document. */

const DISCOVERY_FATAL_ENDPOINTS = ['authorization_endpoint', 'end_session_endpoint', 'userinfo_endpoint', 'jwks_uri'] as const;

const HANDLER_EXPLANATION: Record<string, string> = {
  NullValidationHandler: 'the default of provideOAuthClient() / OAuthModule.forRoot(): it validates nothing (validateSignature and validateAtHash always succeed).',
  JwksValidationHandler: 'in angular-oauth2-oidc 9 to 19 this class is only a stub that extends NullValidationHandler and logs a console error: it validates nothing either.',
};
const HANDLER_FIX =
  'Nothing to do for a code-flow SPA. If you do want the ID token signature checked in the browser (implicit / hybrid flow), install the separate package: npm i angular-oauth2-oidc-jwks, then oauthService.tokenValidationHandler = new JwksValidationHandler() with the class imported from angular-oauth2-oidc-jwks (NOT the one exported by angular-oauth2-oidc, which is a stub since version 9).';

export const CONFIG_RULES: DiagnosticRule[] = [
  rule('DISC-FETCH', 'discovery', 'error', (s) => {
    const { discovery } = s;
    const libFailed = lastEvent(s.events, 'discovery_document_load_error');
    if (discovery.status === 'error') {
      const probe = discovery.url ? probeFor(s, discovery.url) : undefined;
      const cause =
        discovery.httpStatus === undefined
          ? probe === 'reachable'
            ? 'The server answered a no-cors probe: the response is blocked by CORS (Access-Control-Allow-Origin must equal the origin of the app).'
            : probe === 'unreachable'
              ? 'Even a no-cors probe fails: DNS, refused connection, offline, mixed content, CSP connect-src or an extension.'
              : 'No HTTP response (network error or CORS); reachability probe pending.'
          : `HTTP ${discovery.httpStatus}.`;
      return finding('DISC-FETCH', 'error', 'Discovery document unreachable', {
        detail: cause,
        evidence: { url: discovery.url ?? null, error: discovery.error ?? null, httpStatus: discovery.httpStatus ?? null, probe: probe ?? null },
        hint: 'Check the issuer path (Keycloak /realms/<realm>, Azure /<tenant>/v2.0), CORS on /.well-known/openid-configuration and any proxy in front of the IdP.',
        confidence: 'certain',
      });
    }
    if (libFailed && discovery.status === 'ok') {
      return finding('DISC-FETCH', 'warning', 'The library failed to load the discovery document but the kit could', {
        detail: 'The same URL answers for the kit: look at the library-side cause (JWKS loading is part of the discovery step, validation errors, an HTTP interceptor of the app).',
        evidence: { url: discovery.url ?? null },
        confidence: 'hypothesis',
      });
    }
    return null;
  }),

  rule('DISC-ISSUER', 'discovery', 'error', (s) => {
    const doc = asString(s.discovery.doc?.['issuer']);
    const configured = s.lib?.configuredIssuer ?? s.config?.issuer;
    if (!doc || !configured || doc === configured) {
      return null;
    }
    const skipped = s.config?.skipIssuerCheck === true;
    return finding('DISC-ISSUER', skipped ? 'warning' : 'error', 'Configured issuer differs from the issuer of the discovery document', {
      detail: `Difference: ${explainStringDiff(configured, doc)}.${skipped ? ' skipIssuerCheck is on, so the library does not complain, but the ID token iss check is off too.' : ''}`,
      evidence: { configured, discovered: doc },
      hint: 'Set the issuer EXACTLY as the discovery document states it (copy/paste). Behind a reverse proxy fix the IdP public hostname / X-Forwarded-* headers instead of disabling validation.',
      confidence: 'certain',
    });
  }),

  rule('DISC-HOST', 'discovery', 'error', (s) => {
    const doc = s.discovery.doc;
    const issuer = s.lib?.configuredIssuer ?? s.config?.issuer;
    if (!doc || !issuer) {
      return null;
    }
    const strict = s.config?.strictDiscoveryDocumentValidation !== false;
    const outside = DISCOVERY_FATAL_ENDPOINTS.filter((name) => {
      const url = asString(doc[name]);
      return !!url && !url.toLowerCase().startsWith(issuer.toLowerCase());
    });
    if (outside.length === 0) {
      return null;
    }
    return finding('DISC-HOST', strict ? 'error' : 'warning', 'Discovery endpoints are not under the issuer', {
      detail: `${shortList(outside)} do not start with the issuer. With strictDiscoveryDocumentValidation the library rejects the whole document (discovery_document_validation_error).`,
      evidence: { issuer, ...Object.fromEntries(outside.map((name) => [name, asString(doc[name]) ?? null])) },
      hint: 'Known cases: Azure AD, Cognito, Google. Either fix the IdP/proxy, or set strictDiscoveryDocumentValidation:false knowingly (skipIssuerCheck is a different switch).',
      confidence: 'certain',
    });
  }),

  rule('DISC-HTTPS', 'discovery', 'error', (s) => {
    const requireHttps = s.config?.requireHttps;
    if (requireHttps === false) {
      return null;
    }
    const urls: Record<string, string | undefined> = {
      issuer: s.lib?.configuredIssuer ?? s.config?.issuer,
      ...Object.fromEntries(DISCOVERY_FATAL_ENDPOINTS.map((name) => [name, asString(s.discovery.doc?.[name])])),
      token_endpoint: asString(s.discovery.doc?.['token_endpoint']) ?? s.lib?.tokenEndpoint,
    };
    const offenders = Object.entries(urls).filter(([, url]) => !!url && url.startsWith('http://') && (requireHttps === true || !isLocalhostUrl(url)));
    if (offenders.length === 0) {
      return null;
    }
    return finding('DISC-HTTPS', 'error', 'The library refuses non-HTTPS URLs', {
      detail: `${shortList(offenders.map(([name]) => name))} use http:// while requireHttps is ${String(requireHttps ?? 'remoteOnly')}. Note: 127.0.0.1 is refused by remoteOnly, only the host "localhost" is exempt.`,
      evidence: Object.fromEntries(offenders.map(([name, url]) => [name, url ?? null])),
      hint: 'Serve the IdP over HTTPS. Locally only: use localhost, or requireHttps:false.',
      confidence: 'certain',
    });
  }),

  rule('DISC-JWKS', 'discovery', 'error', (s) => {
    const { jwks } = s;
    if (jwks.status === 'error' || (jwks.status === 'ok' && jwks.keys.length === 0) || hasEvent(s.events, 'jwks_load_error')) {
      return finding('DISC-JWKS', 'error', 'JWKS unavailable or empty', {
        detail: 'The library loads the JWKS INSIDE the discovery step: an unreachable jwks_uri makes the whole discovery fail.',
        evidence: { url: jwks.url ?? null, error: jwks.error ?? null, httpStatus: jwks.httpStatus ?? null, keys: jwks.keys.length },
        hint: 'CORS on jwks_uri is the usual culprit, then an internal vs public URL, then a realm without signing key.',
        confidence: jwks.status === 'error' ? 'certain' : 'probable',
      });
    }
    return null;
  }),

  rule('CFG-NO-DISCOVERY', 'config', 'error', (s) => {
    const { config, lib } = s;
    if (!config?.configured || !lib || lib.loginUrl || lib.discoveryDocumentLoaded) {
      return null;
    }
    if (hasEvent(s.events, 'discovery_document_loaded', 'discovery_document_load_error', 'discovery_document_validation_error')) {
      return null;
    }
    const since = s.flags.configFirstSeenAt ?? s.flags.startedAt;
    if (s.now - since < s.kit.noDiscoveryAfterMs) {
      return null;
    }
    return finding('CFG-NO-DISCOVERY', 'error', 'The discovery document was never loaded: login will wait forever', {
      detail: 'oauth.loginUrl is still empty. initCodeFlow() waits silently for discovery_document_loaded ("the login button does nothing").',
      evidence: { loginUrl: lib.loginUrl ?? '', secondsSinceConfigured: Math.round((s.now - since) / 1000) },
      hint: 'Call loadDiscoveryDocument() (or loadDiscoveryDocumentAndTryLogin()) and AWAIT it before starting the login.',
      confidence: 'probable',
    });
  }),

  rule('CFG-RESPONSETYPE', 'config', 'warning', (s) => {
    const config = s.config;
    if (!config?.configured) {
      return null;
    }
    const supported = s.discovery.doc?.['response_types_supported'];
    if (!config.responseType) {
      return finding('CFG-RESPONSETYPE', 'warning', 'No responseType: the library falls back to the implicit flow', {
        detail: 'Without responseType the library requests "id_token token" (implicit), not the authorization code.',
        hint: "Set responseType: 'code' (Authorization Code + PKCE).",
        confidence: 'certain',
      });
    }
    if (config.responseType !== 'code') {
      return finding('CFG-RESPONSETYPE', 'warning', `responseType "${config.responseType}" is not the code flow`, {
        detail: 'Anything other than exactly "code" is treated as an implicit flow by tryLogin().',
        evidence: { responseType: config.responseType },
        hint: "Use responseType: 'code'.",
        confidence: 'certain',
      });
    }
    if (Array.isArray(supported) && !supported.includes('code')) {
      return finding('CFG-RESPONSETYPE', 'error', 'The IdP does not announce response_type=code', {
        evidence: { response_types_supported: shortList(supported.map(String)) },
        hint: 'Enable the authorization code flow for this client at the IdP.',
        confidence: 'probable',
      });
    }
    return null;
  }),

  rule('CFG-REDIRECT', 'config', 'warning', (s) => {
    const config = s.config;
    if (!config?.configured) {
      return null;
    }
    const redirect = config.redirectUri;
    if (!redirect) {
      return finding('CFG-REDIRECT', 'error', 'redirectUri is empty', { hint: 'Set redirectUri to a URL registered at the IdP.', confidence: 'certain' });
    }
    const problems: string[] = [];
    let parsed: URL | null = null;
    try {
      parsed = new URL(redirect);
    } catch {
      problems.push('not a valid absolute URL');
    }
    if (parsed) {
      if (parsed.origin !== s.env.origin) {
        problems.push(`origin ${parsed.origin} differs from the page origin ${s.env.origin}`);
      }
      if (parsed.protocol === 'http:' && s.env.protocol === 'https:') {
        problems.push('http redirect_uri on an https page');
      }
      if (redirect.includes('#')) {
        problems.push('contains a fragment (#): RFC 6749 forbids it, many IdPs refuse it');
      }
      if (s.callback && !s.callback.error) {
        try {
          const landed = new URL(s.callback.loadUrl, s.env.origin).pathname.replace(/\/+$/, '');
          if (landed !== parsed.pathname.replace(/\/+$/, '')) {
            problems.push(`the callback landed on ${landed || '/'} but redirectUri path is ${parsed.pathname}`);
          }
        } catch {
          /* ignore */
        }
      }
    }
    if (problems.length === 0) {
      return null;
    }
    return finding('CFG-REDIRECT', 'warning', 'redirectUri looks inconsistent', {
      detail: problems.join('; '),
      evidence: { redirectUri: redirect, pageOrigin: s.env.origin },
      hint: 'redirect_uri must equal, character for character, a URI registered at the IdP (the registered list is invisible from the browser). localhost, 127.0.0.1 and other ports are all different.',
      confidence: 'probable',
    });
  }),

  rule('CFG-SCOPE', 'config', 'warning', (s) => {
    const config = s.config;
    if (!config?.configured || config.scope === undefined) {
      return null;
    }
    const scopes = config.scope.split(/\s+/).filter(Boolean);
    const out = [];
    if (config.oidc !== false && !scopes.includes('openid')) {
      out.push(
        finding('CFG-SCOPE', 'warning', 'Scope has no "openid"', {
          detail: 'The library adds openid to the authorization URL but NOT to refresh requests: the refreshed response may lack an ID token.',
          evidence: { scope: config.scope },
          hint: "Add 'openid' to scope.",
          confidence: 'certain',
        }),
      );
    }
    if (s.tokens.access && !s.tokens.refresh.present && !scopes.includes('offline_access')) {
      out.push(
        finding('CFG-SCOPE', 'info', 'No refresh token and no offline_access scope', {
          detail: 'Many IdPs (Keycloak, Azure, Okta, Auth0 "Allow Offline Access") only issue a refresh token when offline_access is requested; Cognito needs the refresh grant enabled on the client.',
          evidence: { scope: config.scope },
          confidence: 'probable',
        }),
      );
    }
    return out.length ? out : null;
  }),

  rule('CFG-GUARDS-OFF', 'config', 'warning', (s) => {
    const config = s.config;
    if (!config?.configured) {
      return null;
    }
    const off: string[] = [];
    if (config.strictDiscoveryDocumentValidation === false) {
      off.push('strictDiscoveryDocumentValidation:false');
    }
    if (config.skipIssuerCheck === true) {
      off.push('skipIssuerCheck:true');
    }
    if (config.skipSubjectCheck === true) {
      off.push('skipSubjectCheck:true');
    }
    if (config.disablePKCE === true) {
      off.push('disablePKCE:true');
    }
    if (config.disableAtHashCheck === true && config.responseType !== 'code') {
      off.push('disableAtHashCheck:true');
    }
    if (config.requireHttps === false && !s.env.isLocalhost) {
      off.push('requireHttps:false on a non-localhost origin');
    }
    // The validation handler is a different matter: `provideOAuthClient()` installs a NullValidationHandler BY DEFAULT, so
    // it is the normal state of a healthy app and must not keep the badge at 1. It is only a "warning" next to other
    // disabled checks, or when the ID token reaches the browser through the front channel (implicit / hybrid).
    const handler = s.lib?.validationHandler;
    const noSignatureCheck = handler === 'NullValidationHandler' || handler === 'JwksValidationHandler';
    const frontChannelIdToken = (config.responseType ?? '').split(/\s+/).includes('id_token');
    if (off.length === 0 && !noSignatureCheck) {
      return null;
    }
    if (off.length === 0 && !frontChannelIdToken) {
      return finding('CFG-GUARDS-OFF', 'info', 'No ID token signature validation in the browser (library default)', {
        detail: `tokenValidationHandler = ${handler}: ${HANDLER_EXPLANATION[handler ?? '']} With the code flow the ID token comes straight from the token endpoint over TLS, which OIDC Core 3.1.3.7 accepts instead of a signature check, and the API validates the ACCESS token anyway.`,
        evidence: { validationHandler: handler ?? null, responseType: config.responseType ?? null },
        hint: HANDLER_FIX,
        confidence: 'certain',
      });
    }
    if (noSignatureCheck) {
      off.push(`tokenValidationHandler = ${handler} (${frontChannelIdToken ? 'the ID token arrives through the URL fragment and its signature is NOT verified in the browser' : 'ID token signature not verified in the browser'})`);
    }
    return finding('CFG-GUARDS-OFF', 'warning', 'Safety checks are disabled', {
      detail: off.join('; '),
      hint: noSignatureCheck ? `They often hide the real cause of a problem: re-enable them one by one while diagnosing. ${HANDLER_FIX}` : 'They often hide the real cause of a problem: re-enable them one by one while diagnosing.',
      confidence: 'certain',
    });
  }),
];
