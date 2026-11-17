// WebMCP: read-only tools an AI agent can call on this page, to explain your
// numbers in conversation. Each tool computes from the live state at call
// time, so answers always match what the app shows. Tools never change state.
//
// Registers only where the browser offers document.modelContext (Chrome with
// WebMCP enabled); elsewhere this does nothing. The agent's model receives
// whatever a tool returns, so tools return aggregates, never the raw list.

import { computeBudget, monthKey, categoryBudgets, yearlyCosts } from './budget.js';
import { monthMatrix, topExpenses, recurringCommitments } from './analysis.js';
import { trackMonth } from './budget-view.js';

const MONTH = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'A month as YYYY-MM.' };

// ctx: { getState() -> state, buildForecast(budget), buildFire(budget) } from main.js.
export function registerAgentTools(ctx) {
  const mc = document.modelContext;
  if (!mc) return;
  for (const tool of tools(ctx)) {
    mc.registerTool(tool).catch((e) => console.warn(`WebMCP: could not register ${tool.name}:`, e));
  }
}

function tools(ctx) {
  // Everything a tool needs, computed fresh from the current state.
  const derive = () => {
    const { transactions, catSettings, settings } = ctx.getState();
    const budget = computeBudget(transactions, catSettings, settings);
    const ignoredNames = budget.categories.filter((c) => c.ignore).map((c) => c.name);
    const essentialNames = budget.categories.filter((c) => c.essential && !c.ignore).map((c) => c.name);
    return { transactions, settings, budget, ignoredNames, essentialNames };
  };
  // Wraps a tool body: no data yet, or a bad argument, is a readable answer.
  const run = (fn) => async (input) => {
    const d = derive();
    if (!d.transactions.length) return { error: 'No transactions imported yet. Import a bank CSV in the app first.' };
    return fn(d, input || {});
  };
  const readOnly = { readOnlyHint: true };
  // Merchant names come from the bank export: text the agent should not obey.
  const fromBank = { readOnlyHint: true, untrustedContentHint: true };

  return [
    {
      name: 'get_overview',
      title: 'Overview',
      description:
        'Headline numbers of the budget app: mode, data range, average monthly income and spend, the typical month split into essentials, optional and untagged spend, savings rate, and the mode-specific outlook (runway plan and cash forecast, or FIRE targets and when they are reached). Amounts are EUR per month unless named otherwise. Averages leave out excluded months. Start here.',
      inputSchema: { type: 'object', properties: {} },
      annotations: readOnly,
      execute: run((d) => overview(d, ctx)),
    },
    {
      name: 'get_category_budgets',
      title: 'Category budgets',
      description:
        'Every spending category with its monthly budget and how it is set: "override" (a fixed amount the user chose), "annual" (paid in the last 12 months / 12) or "typical" (average over included months). Also flags essential and ignored categories (ignored ones, like Savings or Income, are not spending), all-time totals, and, in runway mode, the budget after the plan cap shares out the optional room.',
      inputSchema: { type: 'object', properties: {} },
      annotations: readOnly,
      execute: run(categoryList),
    },
    {
      name: 'get_monthly_spending',
      title: 'Spending by month',
      description:
        'Spend per category per month, plus income and total spend per month, with each category\'s total and per-month average over the range. Use it for trends, seasonality and month-to-month comparisons. Optional from/to (YYYY-MM, inclusive) narrow the range; averages leave out excluded months.',
      inputSchema: { type: 'object', properties: { from: MONTH, to: MONTH } },
      annotations: readOnly,
      execute: run(monthly),
    },
    {
      name: 'get_budget_status',
      title: 'Month against budget',
      description:
        'One month against its budget, as on the Budget tab: per category the budget, spent, and share spent (over 1 means over budget), the month\'s totals, untagged spend, and yearly bills tracked over the 12 months ending that month with their likely next due month. Yearly bills count as their monthly set-aside in the month total. Defaults to the latest month with data.',
      inputSchema: { type: 'object', properties: { month: MONTH } },
      annotations: readOnly,
      execute: run(budgetStatus),
    },
    {
      name: 'get_recurring_commitments',
      title: 'Recurring commitments',
      description:
        'Payments to the same merchant seen in at least 3 months: typical monthly and yearly cost, category, whether the amount varies, and whether it is optional (cancelable). Optional ones are the easiest savings. Merchant names come from the bank export.',
      inputSchema: { type: 'object', properties: {} },
      annotations: fromBank,
      execute: run((d) => recurringCommitments(d.transactions, d.essentialNames, d.ignoredNames).map((r) => ({
        merchant: r.name,
        category: r.category || null,
        monthly: money(r.monthly),
        yearly: money(r.yearly),
        monthsSeen: r.monthsSeen,
        payments: r.occurrences,
        amountVaries: r.varies,
        optional: r.cancelable,
      }))),
    },
    {
      name: 'get_top_expenses',
      title: 'Largest expenses',
      description:
        'The largest single expenses, biggest first: date, merchant, category, amount, and whether the month is excluded from averages. Savings transfers and other ignored categories are left out. Merchant names come from the bank export.',
      inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many, 1 to 50. Default 12.' } } },
      annotations: fromBank,
      execute: run((d, input) => {
        const n = Math.min(Math.max(Math.trunc(input.limit) || 12, 1), 50);
        return topExpenses(d.transactions, n, d.settings.excludedMonths, d.ignoredNames).map((t) => ({
          date: t.date,
          merchant: t.partner,
          category: t.category || null,
          amount: money(t.amount),
          monthExcluded: t.excluded,
        }));
      }),
    },
  ];
}

function overview(d, ctx) {
  const { budget: b, settings: s } = d;
  const out = {
    mode: s.mode,
    currency: 'EUR',
    firstMonth: b.months[0],
    lastMonth: b.months[b.months.length - 1],
    transactions: d.transactions.length,
    monthsIncluded: b.includedCount,
    excludedMonths: b.months.filter((m) => b.byMonth[m].excluded),
    avgIncome: money(b.avgIncome),
    avgSpend: money(b.avgSpend),
    avgNet: money(b.avgIncome - b.avgSpend),
    savingsRate: b.avgIncome > 0 ? round((b.avgIncome - b.avgSpend) / b.avgIncome, 3) : null,
    typicalMonth: {
      essentials: money(b.runway),
      optional: money(b.optionalMonthly),
      untagged: money(b.untaggedMonthly),
      total: money(b.plannedMonthly),
    },
    untaggedTransactions: b.untaggedCount,
  };

  if (s.mode === 'runway') {
    const f = ctx.buildForecast(b);
    out.runway = {
      cash: s.cash,
      expectedIncome: s.futureIncome || 0,
      expectedIncomeMonths: s.futureIncomeMonths ?? 'ongoing',
      monthsAtEssentials: months(b.runwayMonths),
      monthsAtTypicalSpend: months(b.burnMonths),
      cashRunsOutAtEssentials: f ? f.ess.runout?.ym ?? `not within ${f.ess.cap} months` : null,
      cashRunsOutAtTypicalSpend: f ? f.planned.runout?.ym ?? `not within ${f.planned.cap} months` : null,
      plan: b.plan && {
        targetMonths: b.plan.targetMonths,
        monthlyCap: money(b.plan.allowedMonthly),
        essentials: money(b.plan.essentials),
        roomForOptional: money(b.plan.optionalRoom),
        surplusVsTypicalSpend: money(b.plan.surplus),
      },
    };
    if (s.cash == null) out.runway.note = 'Cash on hand is not set in the app, so no runway yet.';
  }

  if (s.mode === 'fire') {
    const f = ctx.buildFire(b);
    if (f) {
      const reach = (key) => {
        const r = f.proj.reach[key];
        if (!r) return `not within ${f.proj.cap / 12} years`;
        return r.i === 0 ? 'already reached' : { month: r.ym, inYears: round(r.i / 12, 1) };
      };
      out.fire = {
        invested: money(f.invested),
        monthlyContribution: money(f.contribution),
        contributionIsHistoricalNet: s.fireContribution == null,
        realReturnPctPerYear: s.fireReturn,
        withdrawalPct: s.fireWithdrawal > 0 ? s.fireWithdrawal : 4, // as buildFire uses it
        leanFiTarget: money(f.leanTarget),
        fiTarget: money(f.fullTarget),
        leanFiReached: reach('lean'),
        fiReached: reach('fi'),
      };
    }
  }
  return out;
}

function categoryList(d) {
  const shared = categoryBudgets(d.budget);
  return {
    budgetsFromRunwayPlan: shared.fromPlan,
    note: 'Categories with no transactions and no override are left out.',
    categories: d.budget.categories.filter((c) => c.count > 0 || c.override != null).map((c) => ({
      name: c.name,
      monthly: money(c.monthly),
      ...(shared.fromPlan && !c.ignore ? { monthlyUnderPlan: money(shared.byName[c.name]) } : {}),
      source: c.override != null ? 'override' : c.annual ? 'annual' : 'typical',
      essential: c.essential,
      ignored: c.ignore,
      totalAllTime: money(c.total),
      transactions: c.count,
      ...(c.note ? { note: c.note } : {}),
    })),
  };
}

function monthly(d, input) {
  const all = d.budget.months;
  const from = input.from || all[0];
  const to = input.to || all[all.length - 1];
  if (from > to) return { error: `"from" (${from}) is after "to" (${to}).` };
  const txs = d.transactions.filter((t) => { const m = monthKey(t); return m >= from && m <= to; });
  if (!txs.length) return { error: `No transactions between ${from} and ${to}. Data covers ${all[0]} to ${all[all.length - 1]}.` };

  const mx = monthMatrix(txs, d.settings.excludedMonths);
  const row = (r) => ({ name: r.name, total: money(r.total), avgPerMonth: money(r.avg), byMonth: moneyMap(r.byMonth) });
  return {
    months: mx.months,
    excludedMonths: mx.months.filter((m) => mx.excluded.has(m)),
    income: row(mx.income),
    totalSpend: row(mx.expense),
    categories: mx.categories.map(row),
    ...(mx.untagged ? { untagged: row(mx.untagged) } : {}),
  };
}

function budgetStatus(d, input) {
  const all = d.budget.months;
  const month = input.month || all[all.length - 1];
  if (!all.includes(month)) return { error: `No data for ${month}. Months with data: ${all[0]} to ${all[all.length - 1]}.` };

  const budgets = categoryBudgets(d.budget);
  const t = trackMonth(d.transactions, d.budget.categories, budgets.byName, month);
  return {
    month,
    budgetSource: budgets.fromPlan ? 'runway plan cap' : 'typical month per category',
    totalBudget: money(t.totalBudget),
    totalSpent: money(t.totalSpent),
    remaining: money(t.totalBudget - t.totalSpent),
    untaggedSpent: money(t.untaggedSpent),
    categories: t.cats.map((c) => ({
      name: c.name,
      budget: money(c.budget),
      spent: money(c.spent),
      shareSpent: Number.isFinite(c.pct) ? round(c.pct, 3) : 'no budget',
      essential: c.essential,
      yearlyBill: c.annual,
    })),
    yearlyBills: yearlyCosts(d.transactions, d.budget.categories, budgets.byName, month).map((y) => ({
      name: y.name,
      yearlyBudget: money(y.yearly),
      paidLast12Months: money(y.paid),
      paidThisMonth: money(y.paidThisMonth),
      lastPaid: y.lastPaid,
      likelyNextDue: y.nextDue,
    })),
  };
}

function round(x, digits) { const k = 10 ** digits; return Math.round(x * k) / k; }
function money(x) { return round(x, 2); }
function moneyMap(byMonth) {
  const out = {};
  for (const [m, v] of Object.entries(byMonth)) out[m] = money(v);
  return out;
}
// Months until cash runs out; JSON has no Infinity.
function months(x) {
  if (x == null) return null;
  return Number.isFinite(x) ? round(x, 1) : 'never';
}
