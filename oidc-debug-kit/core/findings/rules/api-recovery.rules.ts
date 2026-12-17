import type { DebugSnapshot, DiagnosticRule, Finding, HttpView } from '../../state/model';
import { apiCalls, finding, rule, shortList, tokenCalls } from './helpers';

/**
 * Two rules about what happens BETWEEN the application and its API around the token:
 *  - `API-ID-ACCEPTED`: the API answered 2xx to a request that carried the ID token (an API must refuse it: its audience is the client);
 *  - `API-401-RECOVERY`: after a 401 (token refused), did the application react (refresh, replay, login/logout), or did it
 *    do nothing, loop, or start several refreshes at once?
 *
 * The kit only sees the page it runs in: a 401 followed by a full-page redirect to the IdP erases the page (and the HTTP records),
 * so a working "401 -> login" produces no finding. A reaction made INSIDE the page (router navigation to the application's own
 * login page) cannot be seen either: findings say so and stay `probable`.
 */

/** Time given to the application to react to a 401 before the kit calls it "no reaction". */
export const REACTION_WINDOW_MS = 10_000;
/** A refresh already in flight when the 401 arrives still counts as the reaction to it. */
const PRE_REACTION_MS = 2_000;
/** Same route refused this many times within the window... */
const LOOP_MIN = 3;
const LOOP_WINDOW_MS = 60_000;
/** ...or this many times within a few seconds (a burst of identical calls). */
const BURST_MIN = 4;
const BURST_WINDOW_MS = 5_000;
/** Two refreshes started less than this apart are concurrent. */
const STAMPEDE_GAP_MS = 2_000;
/** 401s counted as "the cause" of a stampede when they happened this long before its first refresh. */
const STAMPEDE_LOOKBACK_MS = 5_000;

const LIBRARY_RENEWAL_EVENTS = ['token_received', 'token_refreshed', 'silently_refreshed'];
const SESSION_END_EVENTS = ['logout', 'session_terminated'];

function isAccepted(status: number | null): boolean {
  // 304: the API still authenticated the request before answering "not modified".
  return status !== null && ((status >= 200 && status < 300) || status === 304);
}

function succeeded(call: HttpView): boolean {
  return call.status !== null && call.status >= 200 && call.status < 300;
}

function routeOf(record: HttpView): string {
  return `${record.method} ${record.urlKey}`;
}

function describe(record: HttpView): string {
  return `${record.method} ${record.url}`;
}

type Reaction = 'reacted' | 'refresh-failed' | 'none';

/** What happened in the page after one 401 (`record`): judged from the HTTP records and the library events only. */
function reactionTo(snapshot: DebugSnapshot, record: HttpView, calls: readonly HttpView[]): { reaction: Reaction; failedRefresh?: HttpView } {
  const from = record.at - PRE_REACTION_MS;
  const to = record.at + REACTION_WINDOW_MS;
  const inWindow = (at: number): boolean => at >= from && at <= to;

  const tokenRequests = tokenCalls(snapshot).filter((call) => inWindow(call.at));
  const renewed =
    tokenRequests.some((call) => succeeded(call) || call.status === null) ||
    snapshot.events.some((event) => inWindow(event.at) && (LIBRARY_RENEWAL_EVENTS.includes(event.type) || SESSION_END_EVENTS.includes(event.type)));
  // The same request succeeded later: whatever the mechanism, the token was fixed.
  const replayed = calls.some((call) => call.at > record.at && routeOf(call) === routeOf(record) && isAccepted(call.status));
  if (renewed || replayed) {
    return { reaction: 'reacted' };
  }
  const failedRefresh = tokenRequests.find((call) => call.grantType === 'refresh_token');
  return failedRefresh ? { reaction: 'refresh-failed', failedRefresh } : { reaction: 'none' };
}

/** Largest number of `times` found inside any window of `windowMs` (times sorted ascending). */
function densestWindow(times: readonly number[], windowMs: number): { count: number; first: number; last: number } {
  let best = { count: 0, first: 0, last: 0 };
  let start = 0;
  for (let end = 0; end < times.length; end++) {
    while ((times[end] ?? 0) - (times[start] ?? 0) > windowMs) {
      start++;
    }
    const count = end - start + 1;
    if (count > best.count) {
      best = { count, first: times[start] ?? 0, last: times[end] ?? 0 };
    }
  }
  return best;
}

export const API_RECOVERY_RULES: DiagnosticRule[] = [
  rule('API-ID-ACCEPTED', 'api', 'error', (s) => {
    const calls = apiCalls(s);
    const accepted = calls.filter((record) => record.tokenKind === 'id' && isAccepted(record.status));
    if (accepted.length === 0) {
      return null;
    }
    // A route that also answers 2xx WITHOUT any Authorization header is public: it accepts anything, so it proves nothing.
    const publicRoutes = new Set(calls.filter((record) => record.authScheme === null && isAccepted(record.status)).map(routeOf));
    const proofs = accepted.filter((record) => !publicRoutes.has(routeOf(record)));
    const last = proofs[proofs.length - 1];
    if (!last) {
      return null;
    }
    // The route is known to require a token when it refused some other call (no token, or the access token).
    const protectedRoutes = new Set(calls.filter((record) => record.status === 401).map(routeOf));
    const knownProtected = proofs.some((record) => protectedRoutes.has(routeOf(record)));
    const refused = calls.filter((record) => record.status === 401 && record.tokenKind === 'access' && routeOf(record) === routeOf(last)).length;
    const id = s.tokens.id;
    return finding('API-ID-ACCEPTED', 'error', 'The API accepted an ID token', {
      detail:
        'The ID token is addressed to the client application (aud = the client id). An API must check that aud contains its own identifier and answer 401 otherwise. ' +
        'One that accepts it also accepts the ID token of ANY application of the same identity provider, and it never checks that the token was meant for it.',
      evidence: {
        accepted: proofs.length,
        routes: new Set(proofs.map(routeOf)).size,
        example: describe(last),
        status: last.status,
        idTokenAudience: id ? shortList(id.aud) || 'none' : 'no ID token decoded',
        sameRouteRefusedAccessToken: refused,
      },
      hint:
        'Configure the API to require ITS OWN audience (not the client id), plus the issuer and the signing algorithm, then send the ACCESS token. ' +
        'If the access token is opaque (TOK-OPAQUE) the API cannot validate it as a JWT: ask the identity provider for a JWT access token for this API, or validate by introspection (with a cache). ' +
        'Check also that this route is really protected: a public route accepts any token.',
      confidence: knownProtected ? 'certain' : 'probable',
    });
  }),

  rule('API-401-RECOVERY', 'api', 'error', (s) => {
    const calls = apiCalls(s);
    const refused = calls.filter((record) => record.status === 401);
    if (refused.length === 0) {
      return null;
    }
    const findings: Finding[] = [];

    // 1. Nothing happened after a 401 (judged only for 401s older than the reaction window).
    const judged = refused.filter((record) => record.at + REACTION_WINDOW_MS <= s.now).map((record) => ({ record, ...reactionTo(s, record, calls) }));
    const silent = judged.filter((item) => item.reaction === 'none');
    const lastSilent = silent[silent.length - 1];
    if (lastSilent) {
      findings.push(
        finding('API-401-RECOVERY', 'error', `${silent.length} API call${silent.length > 1 ? 's' : ''} answered 401 and the application did nothing about it`, {
          detail:
            `No token refresh, no new token, no logout and no successful replay of the request within ${REACTION_WINDOW_MS / 1000} s after the 401. ` +
            'A 401 means the token was REFUSED: the application should refresh it once and replay the request, or send the user to the login. ' +
            'If your application reacts inside the page (a router navigation to its own login page), the kit cannot see it: check the screen.',
          evidence: {
            unhandled: silent.length,
            routes: new Set(silent.map((item) => routeOf(item.record))).size,
            example: describe(lastSilent.record),
            tokenSent: lastSilent.record.tokenKind,
            secondsAgo: Math.round((s.now - lastSilent.record.at) / 1000),
          },
          hint:
            'Handle 401 in ONE place, an HttpInterceptor, not in each service: on 401 refresh the token once (concurrent calls share that single refresh), replay the request once, ' +
            'and if the refresh fails start the login keeping the return URL. A 403 is a different case (valid token, missing rights): do not redirect to the login.',
          confidence: 'probable',
        }),
      );
    }

    // 2. A refresh was tried after the 401, failed, and the user was not sent to the login.
    const failedItems = judged.filter((item) => item.reaction === 'refresh-failed');
    const lastFailed = failedItems[failedItems.length - 1];
    if (lastFailed?.failedRefresh) {
      const refresh = lastFailed.failedRefresh;
      findings.push(
        finding('API-401-RECOVERY', 'error', 'A token refresh failed after a 401 and the user was not sent to the login', {
          detail:
            `The refresh answered ${refresh.status ?? 'nothing'}${refresh.error?.error ? ` (${refresh.error.error})` : ''} and no new token, logout or successful replay followed. ` +
            'The library stays idle after a failed refresh until the next login (REF-DEAD): the page keeps sending a refused token.',
          evidence: { refreshStatus: refresh.status, refreshError: refresh.error?.error ?? null, example: describe(lastFailed.record) },
          hint: 'When the refresh fails (invalid_grant, expired session), clear the session and start the login with the return URL. Never retry a failed refresh.',
          confidence: 'probable',
        }),
      );
    }

    // 3. The same route keeps answering 401: a burst of identical calls, or a loop that a renewed token does not stop.
    const byRoute = new Map<string, HttpView[]>();
    for (const record of refused) {
      byRoute.set(routeOf(record), [...(byRoute.get(routeOf(record)) ?? []), record]);
    }
    const successfulRefreshes = tokenCalls(s).filter(succeeded);
    for (const [route, records] of byRoute) {
      const times = records.map((record) => record.at).sort((a, b) => a - b);
      const loop = densestWindow(times, LOOP_WINDOW_MS);
      const renewedBetween = successfulRefreshes.filter((call) => call.at >= loop.first && call.at <= loop.last).length;
      if (loop.count >= LOOP_MIN && renewedBetween > 0) {
        findings.push(
          finding('API-401-RECOVERY', 'error', `${route} keeps answering 401 although the token was renewed`, {
            detail:
              `${loop.count} refusals within ${Math.round(LOOP_WINDOW_MS / 1000)} s, with ${renewedBetween} successful /token call${renewedBetween > 1 ? 's' : ''} in between: ` +
              'a new token does not cure it, so the API refuses what the application keeps sending (wrong token type or audience). Replaying again only adds load.',
            evidence: { route, refusals: loop.count, renewals: renewedBetween, tokenSent: records[records.length - 1]?.tokenKind ?? null },
            hint: 'See API-401, TOK-AUD and API-ID-ACCEPTED for the cause. Replay a request ONCE after a refresh; if it is refused again, go to the login.',
            confidence: 'probable',
          }),
        );
        continue;
      }
      const burst = densestWindow(times, BURST_WINDOW_MS);
      if (burst.count >= BURST_MIN) {
        findings.push(
          finding('API-401-RECOVERY', 'warning', `${burst.count} identical requests answered 401 within ${Math.round(BURST_WINDOW_MS / 1000)} s: ${route}`, {
            detail:
              'Either a retry loop, or several subscribers each sending the same call (the response is not shared) and each one failing. ' +
              'Every failed call is replayed against the API, and a handler that refreshes per call multiplies the refreshes.',
            evidence: { route, refusals: burst.count, spreadMs: burst.last - burst.first },
            hint: 'Share one in-flight request between subscribers (shareReplay), cache only successes, and give up after one replay.',
            confidence: 'probable',
          }),
        );
      }
    }

    // 4. Several refreshes started at (almost) the same time: one per failing request instead of one for all.
    const refreshStarts = tokenCalls(s)
      .filter((call) => call.grantType === 'refresh_token')
      .sort((a, b) => a.at - b.at);
    let group: HttpView[] = [];
    let worst: HttpView[] = [];
    for (const call of refreshStarts) {
      const previous = group[group.length - 1];
      group = previous && call.at - previous.at <= STAMPEDE_GAP_MS ? [...group, call] : [call];
      if (group.length > worst.length) {
        worst = group;
      }
    }
    const firstOfWorst = worst[0];
    const lastOfWorst = worst[worst.length - 1];
    if (worst.length >= 2 && firstOfWorst && lastOfWorst) {
      const failed = worst.filter((call) => call.status !== null && !succeeded(call)).length;
      const causes = refused.filter((record) => record.at >= firstOfWorst.at - STAMPEDE_LOOKBACK_MS && record.at <= firstOfWorst.at + STAMPEDE_GAP_MS).length;
      findings.push(
        finding('API-401-RECOVERY', failed > 0 ? 'error' : 'warning', `${worst.length} token refreshes were started within ${Math.round(STAMPEDE_GAP_MS / 1000)} s of each other`, {
          detail:
            'Concurrent requests (or the library timer plus an interceptor) each started their own refresh. With refresh token rotation the second use of the same refresh token is refused ' +
            `(invalid_grant), which can end the session.${failed > 0 ? ` ${failed} of them failed.` : ''}`,
          evidence: { refreshes: worst.length, spreadMs: lastOfWorst.at - firstOfWorst.at, failed, apiRefusalsAround: causes },
          hint: 'Share ONE refresh between all the failing requests (a single in-flight observable or promise) and queue the other requests until it ends.',
          confidence: 'probable',
        }),
      );
    }

    return findings.length > 0 ? findings : null;
  }),
];
