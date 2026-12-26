// Defaults for saved settings, as pure functions of what was stored.
// store.js applies them when loading from the browser; the agent server
// (mcp/server.mjs) applies them to a backup file. Add new settings here.

import { CATEGORIES } from './categories.js';

export function settingsWithDefaults(raw) {
  const s = raw || {};
  return {
    // 'budget' (track spend vs budget), 'runway' (make cash last N months),
    // or 'fire' (grow investments toward financial independence).
    // Users from before modes existed who set their cash keep runway.
    mode: s.mode ?? (s.cash != null ? 'runway' : 'budget'),
    learn: s.learn ?? true,
    cash: s.cash ?? null,
    targetMonths: s.targetMonths ?? null,
    futureIncome: s.futureIncome ?? 0,
    futureIncomeMonths: s.futureIncomeMonths ?? null,
    excludedMonths: s.excludedMonths ?? [],
    budgetMonth: s.budgetMonth ?? null,
    // FIRE inputs. Separate from runway's cash: invested money, not cash on hand.
    fireInvested: s.fireInvested ?? null,
    fireContribution: s.fireContribution ?? null, // null = your historical avg net
    fireReturn: s.fireReturn ?? 5, // %/yr, real (after inflation)
    fireWithdrawal: s.fireWithdrawal ?? 4, // %/yr, the "4% rule"
    // First month the mortgage is not paid any more ('YYYY-MM', null = never
    // ends). From that month on, both FIRE targets drop by its capitalised cost.
    fireMortgageEnd: s.fireMortgageEnd ?? null,
  };
}

export function categorySettingsWithDefaults(raw) {
  const stored = raw || {};
  const out = {};
  for (const c of CATEGORIES) {
    const s = stored[c.name] || {};
    out[c.name] = {
      essential: s.essential ?? c.essential,
      annual: s.annual ?? c.annual,
      ignore: s.ignore ?? c.ignore ?? false,
      budgetOverride: s.budgetOverride ?? null,
    };
  }
  return out;
}
