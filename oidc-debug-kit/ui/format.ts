import { isoTime } from '../core/util';

/** Presentation helpers used by the panel templates (pure). */

export function clock(ms: number): string {
  return isoTime(ms).slice(11, 19);
}

export function dateTime(ms: number | undefined): string {
  return ms === undefined ? '-' : isoTime(ms);
}

export function json(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}

export interface KeyValue {
  key: string;
  value: string;
}

/** Flattens an object into rows for a two-column table. Nested values are shown as compact JSON. */
export function rowsOf(source: object | null | undefined, only?: readonly string[]): KeyValue[] {
  if (!source) {
    return [];
  }
  return Object.entries(source)
    .filter(([key, value]) => (only ? only.includes(key) : true) && value !== undefined)
    .map(([key, value]) => ({ key, value: typeof value === 'string' ? value : value === null ? 'null' : typeof value === 'object' ? JSON.stringify(value) : String(value) }));
}

export function severityLabel(severity: string): string {
  return severity === 'error' ? '✖ ERROR' : severity === 'warning' ? '▲ WARNING' : severity === 'info' ? 'ℹ INFO' : '✔ OK';
}
