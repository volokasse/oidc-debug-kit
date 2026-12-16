import { InjectionToken, Type } from '@angular/core';
import type { DebugSnapshot, DiagnosticRule, Finding } from './core/state/model';
import type { Dict } from './core/util';

/** A tab of the panel. Add one with `withPanel()`, remove a built-in one with `config.panels.exclude` / `withoutPanels()`. */
export interface DebugPanelDef {
  id: string;
  title: string;
  /** Tabs are sorted by `order`. Built-in panels use 10, 20, 30... */
  order: number;
  /** Lazy: the component is only downloaded when the tab is first opened. It must be a standalone ShadowDom component. */
  load: () => Promise<Type<unknown>>;
  /** Number or short text shown in the tab (e.g. the count of errors). */
  badge?: (snapshot: DebugSnapshot, findings: readonly Finding[]) => number | string | null;
}

export interface ProbeResult {
  ok: boolean;
  summary: string;
  details?: Dict | undefined;
}

export type KitFetch = (url: string, init?: { mode?: RequestMode; signal?: AbortSignal }) => Promise<Response>;

/** A user-triggered check that may call the network through the kit's whitelisted fetch. */
export interface DebugProbe {
  id: string;
  title: string;
  description: string;
  run(context: { snapshot: DebugSnapshot; fetch: KitFetch; signal: AbortSignal }): Promise<ProbeResult>;
}

export const OIDC_DEBUG_PANELS = new InjectionToken<readonly DebugPanelDef[]>('OIDC_DEBUG_PANELS');
export const OIDC_DEBUG_RULES = new InjectionToken<readonly DiagnosticRule[]>('OIDC_DEBUG_RULES');
export const OIDC_DEBUG_PROBES = new InjectionToken<readonly DebugProbe[]>('OIDC_DEBUG_PROBES');
