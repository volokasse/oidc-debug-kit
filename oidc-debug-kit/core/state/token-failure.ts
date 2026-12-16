/**
 * Grant behind a `token_refresh_error` (the library emits it for a failed refresh AND a failed first code exchange). Decided
 * ONCE at capture, while the HTTP observation exists, and stored in the event (HTTP records are not persisted).
 */
export type FailedGrant = 'refresh_token' | 'authorization_code' | 'unknown';

const LAG_MS = 30_000;
const SLACK_MS = 250;
const CALLBACK_WINDOW_MS = 60_000;

export interface FailureEvidence {
  http: readonly { at: number; status: number | null; grantType?: string | undefined }[];
  callback: { hasCode: boolean; at: number } | null;
  startedAt: number;
  failureAt: number;
  restored: boolean;
}

export function isKnownGrant(value: unknown): value is 'refresh_token' | 'authorization_code' {
  return value === 'refresh_token' || value === 'authorization_code';
}

/** From the failed /token call that just preceded the event, else from a code in the URL of this page load; else `unknown`. */
export function inferFailedGrant(evidence: FailureEvidence): FailedGrant {
  const last = evidence.http
    .filter((r) => r.grantType !== undefined && r.at <= evidence.failureAt + SLACK_MS && evidence.failureAt - r.at <= LAG_MS && (r.status === null || r.status === 0 || r.status >= 400))
    .pop();
  if (last) {
    return isKnownGrant(last.grantType) ? last.grantType : 'unknown';
  }
  if (!evidence.restored && evidence.callback?.hasCode) {
    const pageStart = Math.min(evidence.startedAt, evidence.callback.at);
    if (evidence.failureAt >= pageStart && evidence.failureAt - pageStart < CALLBACK_WINDOW_MS) {
      return 'authorization_code';
    }
  }
  return 'unknown';
}
