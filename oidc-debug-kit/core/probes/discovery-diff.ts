import type { ConfigView, LibState } from '../state/model';
import { Dict, asString } from '../util';

export type DiffStatus = 'match' | 'differs' | 'missing' | 'info';

export interface DiffRow {
  field: string;
  /** What the library/config has. */
  configured: string;
  /** What the discovery document says. */
  discovered: string;
  status: DiffStatus;
  note?: string | undefined;
}

function list(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
}

/** Compares the configuration (and what the library learned) with the discovery document fetched by the kit. */
export function diffDiscovery(config: ConfigView | null, lib: LibState | null, doc: Dict | undefined): DiffRow[] {
  if (!doc) {
    return [];
  }
  const rows: DiffRow[] = [];
  const compare = (field: string, configured: string | undefined, discovered: string | undefined, note?: string): void => {
    const status: DiffStatus = discovered === undefined ? 'info' : configured === undefined || configured === '' ? 'missing' : configured === discovered ? 'match' : 'differs';
    rows.push({ field, configured: configured ?? '(not set)', discovered: discovered ?? '(not announced)', status, note });
  };
  compare('issuer', lib?.configuredIssuer ?? config?.issuer, asString(doc['issuer']), 'compared as exact strings');
  compare('authorization_endpoint', lib?.loginUrl, asString(doc['authorization_endpoint']));
  compare('token_endpoint', lib?.tokenEndpoint, asString(doc['token_endpoint']));
  compare('userinfo_endpoint', lib?.userinfoEndpoint, asString(doc['userinfo_endpoint']));
  compare('end_session_endpoint', lib?.logoutUrl, asString(doc['end_session_endpoint']), 'empty: logOut() only clears the local storage');
  compare('revocation_endpoint', lib?.revocationEndpoint, asString(doc['revocation_endpoint']));

  const capability = (field: string, wanted: string, supported: string[] | undefined, note?: string): void => {
    rows.push({
      field,
      configured: wanted,
      discovered: supported ? supported.join(' ') : '(not announced)',
      status: !supported ? 'info' : supported.includes(wanted) ? 'match' : 'differs',
      note,
    });
  };
  capability('response_types_supported', config?.responseType ?? 'code', list(doc['response_types_supported']));
  capability('grant_types_supported', 'authorization_code', list(doc['grant_types_supported']));
  capability('grant_types_supported', 'refresh_token', list(doc['grant_types_supported']), 'needed for refresh_token mode');
  capability('code_challenge_methods_supported', 'S256', list(doc['code_challenge_methods_supported']), 'the library only sends S256');
  capability('id_token_signing_alg_values_supported', 'RS256', list(doc['id_token_signing_alg_values_supported']));
  const scopes = list(doc['scopes_supported']);
  if (scopes && config?.scope) {
    const unknown = config.scope.split(/\s+/).filter((scope) => scope && !scopes.includes(scope));
    rows.push({ field: 'scopes_supported', configured: config.scope, discovered: scopes.join(' '), status: unknown.length ? 'info' : 'match', note: unknown.length ? `not announced (may still work): ${unknown.join(' ')}` : undefined });
  }
  return rows;
}
