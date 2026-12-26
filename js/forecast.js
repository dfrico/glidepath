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
// `step` ({ ym, delta }) drops every target's effective amount by delta from
// month `ym` on (a mortgage paying off): reach is recorded against the
// effective amount, and `reachAfter` tracks the first month the balance covers
// the reduced target — possibly before the step month.
// Runs until every target is reached, or `cap` months (60 years).
export function projectGrowth(startYm, invested, contribution, annualReturnPct, targets, cap = 720, step = null) {
  const r = Math.pow(1 + (annualReturnPct || 0) / 100, 1 / 12) - 1;
  let balance = invested || 0;
  const points = [{ i: 0, ym: null, balance }];
  const reach = {};
  const reachAfter = {};
  for (const t of targets) {
    if (balance >= t.amount) reach[t.key] = { i: 0, ym: null, amount: t.amount };
    if (step && balance >= t.amount - step.delta) reachAfter[t.key] = { i: 0, ym: null };
  }

  for (let i = 1; i <= cap; i++) {
    balance = balance * (1 + r) + (contribution || 0);
    const ym = addMonths(startYm, i - 1);
    points.push({ i, ym, balance });
    for (const t of targets) {
      const amount = step && ym >= step.ym ? t.amount - step.delta : t.amount;
      if (!reach[t.key] && balance >= amount) reach[t.key] = { i, ym, amount };
      if (step && !reachAfter[t.key] && balance >= t.amount - step.delta) reachAfter[t.key] = { i, ym };
    }
    // With a step, keep going a year past the step month so the drop is
    // visible in the chart and table even when both targets land before it.
    if (Object.keys(reach).length >= targets.length && (!step || ym >= addMonths(step.ym, 12))) break;
  }
  return { points, reach, reachAfter: step ? reachAfter : null, cap };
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
  let leanTarget = fiTarget(budget.runway, withdrawal);
  let fullTarget = fiTarget(budget.plannedMonthly, withdrawal);
  // Mortgage lever: from the month given, the mortgage is not paid any more,
  // so both targets drop by its capitalised cost. If it already ended before
  // the projection starts, the targets are reduced from the outset.
  const mortgage = (budget.categories || []).find((c) => c.name === 'Mortgage');
  const mortgageMonthly = mortgage && !mortgage.ignore ? mortgage.monthly : 0;
  const mortgageEnd = /^\d{4}-(0[1-9]|1[0-2])$/.test(s.fireMortgageEnd || '') ? s.fireMortgageEnd : null;
  let step = null;
  if (mortgageEnd && mortgageMonthly > 0) {
    if (mortgageEnd <= startYm) {
      leanTarget = fiTarget(Math.max(0, budget.runway - mortgageMonthly), withdrawal);
      fullTarget = fiTarget(Math.max(0, budget.plannedMonthly - mortgageMonthly), withdrawal);
    } else {
      step = { ym: mortgageEnd, delta: fiTarget(mortgageMonthly, withdrawal) };
    }
  }
  const proj = projectGrowth(startYm, invested, contribution, s.fireReturn, [
    { key: 'lean', amount: leanTarget },
    { key: 'fi', amount: fullTarget },
  ], 720, step);
  return { startYm, invested, contribution, autoContribution, withdrawal, leanTarget, fullTarget, mortgageEnd, mortgageMonthly, step, proj };
}

function monthAfterData(transactions) {
  let last = '';
  for (const t of transactions) {
    const m = monthKey(t);
    if (m > last) last = m;
  }
  return last ? addMonths(last, 1) : null;
}
