import { Guard } from '../guard';
import { scrubDeep } from '../redact/redactor';
import type { KitEvent } from '../state/model';

const EVENTS_KEY = 'oidc-debug-kit:events:v1';
const LOGGED_IN_KEY = 'oidc-debug-kit:wasLoggedIn';
const UI_KEY = 'oidc-debug-kit:ui';
const CODES_KEY = 'oidc-debug-kit:codes:v1';
/** Authorization codes are single-use and short-lived: a handful of fingerprints is all a replay detection needs. */
const MAX_CODE_FINGERPRINTS = 20;

export interface UiPrefs {
  open?: boolean | undefined;
  tab?: string | undefined;
}

/**
 * Everything the kit writes to the browser storage, in one place:
 *  - the events timeline, in `sessionStorage` (an OAuth login RELOADS the page several times: an in-memory panel would
 *    lose the story). Bounded, already masked, and passed through `scrubDeep` once more. Never a token.
 *  - a `wasLoggedIn` marker and the UI state (open/tab), in `localStorage`.
 * Every access is wrapped: private windows and blocked storage must not matter.
 */
export class KitPersistence {
  constructor(
    private readonly guard: Guard,
    private readonly maxEvents: number,
    private readonly win: Window,
  ) {}

  loadEvents(): KitEvent[] {
    return (
      this.guard.run('persistence.load', () => {
        const raw = this.win.sessionStorage.getItem(EVENTS_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as KitEvent[]).filter((event) => typeof event?.type === 'string').slice(-this.maxEvents) : [];
      }, []) ?? []
    );
  }

  saveEvents(events: readonly KitEvent[]): void {
    this.guard.run('persistence.save', () => {
      const bounded = events.slice(-this.maxEvents).map((event) => scrubDeep(event));
      this.win.sessionStorage.setItem(EVENTS_KEY, JSON.stringify(bounded));
    });
  }

  clearEvents(): void {
    this.guard.run('persistence.clear', () => this.win.sessionStorage.removeItem(EVENTS_KEY));
  }

  readWasLoggedIn(): boolean {
    return this.guard.run('persistence.marker', () => this.win.localStorage.getItem(LOGGED_IN_KEY) === '1', false);
  }

  writeWasLoggedIn(value: boolean): void {
    this.guard.run('persistence.marker', () => {
      if (value) {
        this.win.localStorage.setItem(LOGGED_IN_KEY, '1');
      } else {
        this.win.localStorage.removeItem(LOGGED_IN_KEY);
      }
    });
  }

  loadUi(): UiPrefs {
    return (
      this.guard.run('persistence.ui', () => {
        const parsed: unknown = JSON.parse(this.win.localStorage.getItem(UI_KEY) ?? '{}');
        return typeof parsed === 'object' && parsed ? (parsed as UiPrefs) : {};
      }, {}) ?? {}
    );
  }

  saveUi(prefs: UiPrefs): void {
    this.guard.run('persistence.ui', () => this.win.localStorage.setItem(UI_KEY, JSON.stringify(prefs)));
  }

  /**
   * Fingerprints (8 hex digits of a 32-bit hash: not reversible, NEVER the code itself) of the authorization codes this tab
   * already sent to /token, in `sessionStorage`. They survive the reload that replays a callback URL, which the in-memory
   * record of the current page load cannot see. Bounded (last 20).
   */
  loadCodeFingerprints(): string[] {
    return (
      this.guard.run('persistence.codes', () => {
        const parsed: unknown = JSON.parse(this.win.sessionStorage.getItem(CODES_KEY) ?? '[]');
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && /^[0-9a-f]{8}$/.test(item)).slice(-MAX_CODE_FINGERPRINTS) : [];
      }, []) ?? []
    );
  }

  rememberCodeFingerprint(fingerprint: string): void {
    this.guard.run('persistence.codes', () => {
      const list = this.loadCodeFingerprints().filter((item) => item !== fingerprint);
      list.push(fingerprint);
      this.win.sessionStorage.setItem(CODES_KEY, JSON.stringify(list.slice(-MAX_CODE_FINGERPRINTS)));
    });
  }

  /** Removes everything the kit stored. */
  wipe(): void {
    this.guard.run('persistence.wipe', () => {
      this.win.sessionStorage.removeItem(CODES_KEY);
      this.win.sessionStorage.removeItem(EVENTS_KEY);
      this.win.localStorage.removeItem(LOGGED_IN_KEY);
      this.win.localStorage.removeItem(UI_KEY);
    });
  }
}
