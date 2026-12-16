/** Small dependency-free helpers shared by the whole kit. */

export type Dict = Record<string, unknown>;

export function isRecord(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'unknown error';
}

/** 32-bit FNV-1a hash as 8 hex digits. Synchronous, NOT cryptographic: only used to correlate values without keeping them. */
export function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index++) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Returns a NEW array holding the last `max` items (the list given is never mutated: it may be a signal value). */
export function pushBounded<T>(list: readonly T[], item: T, max: number): T[] {
  const next = [...list, item];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Reads a dotted path (`realm_access.roles`) in a nested object. A literal key containing dots wins (Auth0 namespaces). */
export function getPath(source: unknown, path: string): unknown {
  if (!path) {
    return undefined;
  }
  if (isRecord(source) && path in source) {
    return source[path];
  }
  let current: unknown = source;
  for (const key of path.split('.')) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}

/** Epoch milliseconds from a storage value such as `"1767000000000"`; `undefined` when absent or not numeric. */
export function parseStoredMillis(value: string | null | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** `12s`, `4m 05s`, `2h 10m`: compact duration used by every panel. */
export function formatDuration(totalSeconds: number): string {
  const sign = totalSeconds < 0 ? '-' : '';
  const seconds = Math.abs(Math.round(totalSeconds));
  if (seconds < 60) {
    return `${sign}${seconds}s`;
  }
  if (seconds < 3600) {
    return `${sign}${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  }
  return `${sign}${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}m`;
}

export function isoTime(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z');
}
