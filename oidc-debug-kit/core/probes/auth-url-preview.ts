import type { ConfigView, LibState } from '../state/model';
import { Dict, asString } from '../util';

export interface AuthUrlPreview {
  endpoint: string;
  /** Parameters in order, with the generated ones shown as placeholders. */
  params: { name: string; value: string; generated: boolean }[];
  url: string;
  tokenRequest: { name: string; value: string }[];
}

/**
 * PREDICTED authorization URL, computed from the configuration: `state`, `nonce` and the PKCE values are random per login,
 * so they are placeholders. The kit never calls the library's `createLoginUrl` (it is protected and it WRITES the nonce and
 * the PKCE verifier to the storage).
 */
export function previewAuthorizationUrl(config: ConfigView | null, lib: LibState | null, doc: Dict | undefined): AuthUrlPreview | null {
  const endpoint = lib?.loginUrl || asString(doc?.['authorization_endpoint']);
  if (!config?.configured || !endpoint) {
    return null;
  }
  const responseType = config.responseType ?? 'id_token token';
  const params: AuthUrlPreview['params'] = [
    { name: 'response_type', value: responseType, generated: false },
    { name: 'client_id', value: config.clientId ?? '', generated: false },
    { name: 'state', value: '<random nonce>;<app state>', generated: true },
    { name: 'redirect_uri', value: config.redirectUri ?? '', generated: false },
    { name: 'scope', value: config.scope ?? '', generated: false },
  ];
  if (config.oidc !== false) {
    params.push({ name: 'nonce', value: '<random>', generated: true });
  }
  if (responseType === 'code' && config.disablePKCE !== true) {
    params.push({ name: 'code_challenge', value: '<S256 of the verifier>', generated: true }, { name: 'code_challenge_method', value: 'S256', generated: false });
  }
  for (const key of config.customQueryParamKeys) {
    params.push({ name: key, value: '(configured value)', generated: false });
  }
  const query = params.map((param) => `${param.name}=${param.generated ? param.value : encodeURIComponent(param.value)}`).join('&');
  const tokenRequest = [
    { name: 'grant_type', value: 'authorization_code' },
    { name: 'code', value: '<from the callback>' },
    { name: 'redirect_uri', value: config.redirectUri ?? '' },
    { name: 'client_id', value: config.clientId ?? '' },
    ...(config.disablePKCE === true ? [] : [{ name: 'code_verifier', value: '<the stored PKCE verifier>' }]),
  ];
  return { endpoint, params, url: `${endpoint}${endpoint.includes('?') ? '&' : '?'}${query}`, tokenRequest };
}
