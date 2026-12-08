// Cash forecast: project your balance month by month and find when it hits zero.
// Each month: balance = balance + income (if still coming) - burn.
// Income can be time-limited (e.g. a contract or a severance that ends after N months).

import { addMonths, monthKey } from './budget.js';

export function project(startYm, cash, monthlyIncome, incomeMonths, burn, cap = 60) {
  const points = [{ i: 0, ym: null, balance: cash, income: 0, spend: 0 }];
  let balance = cash;
  let runout = null;

  for (let i = 1; i <= cap; i++) {
    const income = incomeMonths == null || i <= incomeMonths ? monthlyIncome || 0 : 0;
    balance = balance + income - burn;
    const ym = addMonths(startYm, i - 1);
    points.push({ i, ym, balance, income, spend: burn });
    if (balance <= 0) { runout = { i, ym }; break; }
  }
  return { points, runout, cap };
}

// FIRE projection: the portfolio grows month by month toward financial
// independence. Each month: balance = balance * (1 + monthly return) + contribution.
// The return is "real" (after inflation), so targets stay in today's euros.
// Targets are { key, amount }; each gets the first month the balance reaches it.
// Runs until every target is reached, or `cap` months (60 years).
export function projectGrowth(startYm, invested, contribution, annualReturnPct, targets, cap = 720) {
  const r = Math.pow(1 + (annualReturnPct || 0) / 100, 1 / 12) - 1;
  let balance = invested || 0;
  const points = [{ i: 0, ym: null, balance }];
  const reach = {};
  for (const t of targets) if (balance >= t.amount) reach[t.key] = { i: 0, ym: null };

  for (let i = 1; i <= cap && Object.keys(reach).length < targets.length; i++) {
    balance = balance * (1 + r) + (contribution || 0);
    const ym = addMonths(startYm, i - 1);
    points.push({ i, ym, balance });
    for (const t of targets) {
      if (!reach[t.key] && balance >= t.amount) reach[t.key] = { i, ym };
    }
  }
  return { points, reach, cap };
}

// The portfolio that sustains a yearly spend at a given withdrawal rate
// (4% -> 25x the yearly spend).
export function fiTarget(monthlySpend, withdrawalPct) {
  return withdrawalPct > 0 ? (monthlySpend * 12 * 100) / withdrawalPct : Infinity;
}

// The runway cash forecast for the Overview card: two scenarios from the month
// after the data ends, essentials only and the typical month. Null outside
// runway mode, or before cash on hand is set.
export function buildForecast(transactions, settings, budget) {
  if (settings.mode !== 'runway' || settings.cash == null) return null;
  const startYm = monthAfterData(transactions);
  if (!startYm) return null;
  const { cash, futureIncome, futureIncomeMonths } = settings;
  return {
    startYm,
    cash,
    ess: project(startYm, cash, futureIncome, futureIncomeMonths, budget.runway),
    planned: project(startYm, cash, futureIncome, futureIncomeMonths, budget.plannedMonthly),
  };
}

// FIRE: grow what is invested toward two targets, lean (essentials only) and
// full (typical spend), each the portfolio that sustains that yearly spend.
// Null outside FIRE mode.
export function buildFire(transactions, settings, budget) {
  if (settings.mode !== 'fire') return null;
  const startYm = monthAfterData(transactions);
  if (!startYm) return null;
  const s = settings;
  const autoContribution = Math.max(0, budget.avgIncome - budget.avgSpend);
  const contribution = s.fireContribution ?? autoContribution;
  const invested = s.fireInvested || 0;
  const withdrawal = s.fireWithdrawal > 0 ? s.fireWithdrawal : 4; // 0% would mean an infinite target
  const leanTarget = fiTarget(budget.runway, withdrawal);
  const fullTarget = fiTarget(budget.plannedMonthly, withdrawal);
  const proj = projectGrowth(startYm, invested, contribution, s.fireReturn, [
    { key: 'lean', amount: leanTarget },
    { key: 'fi', amount: fullTarget },
  ]);
  return { startYm, invested, contribution, autoContribution, withdrawal, leanTarget, fullTarget, proj };
}

function monthAfterData(transactions) {
  let last = '';
  for (const t of transactions) {
    const m = monthKey(t);
    if (m > last) last = m;
  }
  return last ? addMonths(last, 1) : null;
}
