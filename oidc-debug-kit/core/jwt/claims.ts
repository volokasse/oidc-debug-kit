import { Dict, asNumber, asString, getPath, isRecord } from '../util';

/** Roles at a (dotted) claim path. A single string counts as one role (some IdPs do that). */
export function rolesAt(claims: Dict | null | undefined, path: string): string[] {
  const value = getPath(claims, path);
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return typeof value === 'string' && value ? [value] : [];
}

/** `aud` is a string or an array of strings. */
export function audiences(claims: Dict | null | undefined): string[] {
  const value = claims?.['aud'];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return typeof value === 'string' ? [value] : [];
}

/** `scope` is a space-separated string; `scp` is a string (Azure) or an array (some IdPs). */
export function scopesOf(claims: Dict | null | undefined): string[] {
  const out: string[] = [];
  for (const name of ['scope', 'scp']) {
    const value = claims?.[name];
    if (typeof value === 'string') {
      out.push(...value.split(/\s+/));
    } else if (Array.isArray(value)) {
      out.push(...value.filter((item): item is string => typeof item === 'string'));
    }
  }
  return [...new Set(out.filter(Boolean))];
}

export interface RoleCandidate {
  path: string;
  values: string[];
}

const WELL_KNOWN_ROLE_PATHS = ['roles', 'role', 'realm_access.roles', 'groups', 'cognito:groups', 'permissions', 'wids', 'scp'];
const ROLE_NAME_HINT = /role|group|permission|scp/i;

/**
 * Where could the roles be? Well-known paths first (Keycloak, Cognito, Azure...), then every claim whose NAME evokes
 * roles/groups/permissions and whose value is a list of strings (covers Auth0 URL-namespaced claims).
 */
export function roleCandidates(claims: Dict | null | undefined, clientId?: string): RoleCandidate[] {
  if (!claims) {
    return [];
  }
  const paths = [...WELL_KNOWN_ROLE_PATHS];
  if (clientId) {
    paths.push(`resource_access.${clientId}.roles`);
  }
  const found = new Map<string, string[]>();
  for (const path of paths) {
    const values = rolesAt(claims, path);
    if (values.length > 0) {
      found.set(path, values);
    }
  }
  const scan = (source: Dict, prefix: string, depth: number): void => {
    for (const [key, value] of Object.entries(source)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string') && ROLE_NAME_HINT.test(key)) {
        if (!found.has(path)) {
          found.set(path, value as string[]);
        }
      } else if (isRecord(value) && depth < 2) {
        scan(value, path, depth + 1);
      }
    }
  };
  scan(claims, '', 0);
  return [...found].map(([path, values]) => ({ path, values }));
}

/** The biggest claims by serialised size: usually `groups` or `roles` when a header is too large. */
export function topClaimsBySize(claims: Dict | null | undefined, count = 5): { name: string; bytes: number }[] {
  if (!claims) {
    return [];
  }
  return Object.entries(claims)
    .map(([name, value]) => ({ name, bytes: JSON.stringify(value)?.length ?? 0 }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, count);
}

export function numberClaim(claims: Dict | null | undefined, name: string): number | undefined {
  return asNumber(claims?.[name]);
}

export function stringClaim(claims: Dict | null | undefined, name: string): string | undefined {
  return asString(claims?.[name]);
}
