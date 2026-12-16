import { Provider } from '@angular/core';
import { OIDC_DEBUG_PANELS, DebugPanelDef } from '../kit-tokens';

/**
 * Built-in panels. Each one is loaded lazily (`import()`), the first time its tab is opened: the production bundle of a
 * host that never opens the panel does not contain them, and in a production build with the kit off they are never fetched.
 */
export const BUILTIN_PANELS: readonly DebugPanelDef[] = [
  {
    id: 'findings',
    title: 'Findings',
    order: 10,
    load: () => import('./findings/findings.panel').then((module) => module.FindingsPanelComponent),
    badge: (_snapshot, findings) => findings.filter((finding) => finding.severity === 'error' || finding.severity === 'warning').length,
  },
  { id: 'tokens', title: 'Tokens', order: 20, load: () => import('./tokens/tokens.panel').then((module) => module.TokensPanelComponent) },
  { id: 'config', title: 'Config & discovery', order: 30, load: () => import('./config/config.panel').then((module) => module.ConfigPanelComponent) },
  { id: 'events', title: 'Events', order: 40, load: () => import('./events/events.panel').then((module) => module.EventsPanelComponent), badge: (snapshot) => snapshot.events.length },
  { id: 'network', title: 'Network', order: 50, load: () => import('./network/network.panel').then((module) => module.NetworkPanelComponent), badge: (snapshot) => snapshot.http.length },
  { id: 'session', title: 'Session', order: 60, load: () => import('./session/session.panel').then((module) => module.SessionPanelComponent) },
  { id: 'tools', title: 'Tools', order: 70, load: () => import('./tools/tools.panel').then((module) => module.ToolsPanelComponent) },
];

export function builtinPanelProviders(): Provider[] {
  return BUILTIN_PANELS.map((panel) => ({ provide: OIDC_DEBUG_PANELS, multi: true, useValue: panel }));
}
