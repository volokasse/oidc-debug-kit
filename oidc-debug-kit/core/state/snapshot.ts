import { toView } from '../http/http-record';
import type {
  CallbackInfo, DebugSnapshot, DiscoveryState, EnvView, HttpRecord, JwksState, KitEvent, KitFlags, KitView, LibScan, ProbeOutcome,
} from './model';

export interface SnapshotInputs {
  now: number;
  kitVersion: string;
  env: EnvView;
  kit: KitView;
  apiPatterns: readonly (string | RegExp)[];
  oauth: DebugSnapshot['oauth'];
  scan: LibScan | null;
  discovery: DiscoveryState;
  jwks: JwksState;
  callback: CallbackInfo | null;
  events: readonly KitEvent[];
  http: readonly HttpRecord[];
  probes: Readonly<Record<string, ProbeOutcome>>;
  flags: KitFlags;
  degraded: readonly string[];
}

/** Assembles the immutable object handed to every rule. Pure: all inputs are parameters (`now` included). */
export function buildSnapshot(inputs: SnapshotInputs): DebugSnapshot {
  const scan = inputs.scan;
  const lib = scan?.lib ?? null;
  const classify = {
    issuer: scan?.config.issuer,
    tokenEndpoint: lib?.tokenEndpoint,
    userinfoEndpoint: lib?.userinfoEndpoint,
    revocationEndpoint: lib?.revocationEndpoint,
    logoutUrl: lib?.logoutUrl,
    loginUrl: lib?.loginUrl,
    doc: inputs.discovery.doc,
    apiPatterns: [...inputs.apiPatterns, ...(lib?.resourceServer.allowedUrls ?? [])],
  };
  return {
    now: inputs.now,
    kitVersion: inputs.kitVersion,
    env: inputs.env,
    oauth: inputs.oauth,
    kit: inputs.kit,
    config: scan?.config ?? null,
    lib,
    storage: scan?.storage ?? null,
    tokens: { access: scan?.access ?? null, id: scan?.id ?? null, refresh: scan?.refresh ?? { present: false, length: 0, rotations: 0 } },
    discovery: inputs.discovery,
    jwks: inputs.jwks,
    callback: inputs.callback,
    events: inputs.events,
    http: inputs.http.map((record) => toView(record, classify)),
    probes: inputs.probes,
    flags: inputs.flags,
    degraded: inputs.degraded,
  };
}
