import type { DebugSnapshot, DiagnosticRule, Finding, Severity } from '../state/model';
import { errorMessage } from '../util';
import { API_RECOVERY_RULES } from './rules/api-recovery.rules';
import { CALLBACK_RULES } from './rules/callback.rules';
import { CONFIG_RULES } from './rules/config.rules';
import { KIT_RULES } from './rules/kit.rules';
import { API_RULES, ENV_RULES, REFRESH_RULES, SESSION_RULES } from './rules/session.rules';
import { TOKEN_RULES } from './rules/token.rules';

/** Every rule shipped with the kit. */
export const BUILTIN_RULES: readonly DiagnosticRule[] = [
  ...CONFIG_RULES,
  ...CALLBACK_RULES,
  ...TOKEN_RULES,
  ...REFRESH_RULES,
  ...SESSION_RULES,
  ...API_RULES,
  ...API_RECOVERY_RULES,
  ...ENV_RULES,
  ...KIT_RULES,
];

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2, ok: 3 };

/**
 * Runs the rules on an immutable snapshot. Deterministic (stable order: severity, then rule id, then title). A rule that
 * throws becomes an `info` finding instead of breaking the others.
 */
export function evaluateRules(rules: readonly DiagnosticRule[], snapshot: DebugSnapshot): Finding[] {
  const findings: Finding[] = [];
  for (const rule of [...rules].sort((a, b) => a.id.localeCompare(b.id))) {
    try {
      const result = rule.evaluate(snapshot);
      if (Array.isArray(result)) {
        findings.push(...(result as readonly Finding[]));
      } else if (result) {
        findings.push(result as Finding);
      }
    } catch (error) {
      findings.push({
        ruleId: rule.id,
        severity: 'info',
        title: `Rule ${rule.id} failed to evaluate`,
        detail: errorMessage(error),
      });
    }
  }
  return findings.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.ruleId.localeCompare(b.ruleId) || a.title.localeCompare(b.title));
}

/** Merges the built-in rules with user rules; a user rule with the same id replaces the built-in one. */
export function mergeRules(extra: readonly DiagnosticRule[] = []): DiagnosticRule[] {
  const byId = new Map<string, DiagnosticRule>();
  for (const rule of [...BUILTIN_RULES, ...extra]) {
    byId.set(rule.id, rule);
  }
  return [...byId.values()];
}
