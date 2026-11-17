// Wires everything together: import, state, tagging, and the two panels.

import * as store from './store.js';
import { parseCsv } from './parse.js';
import { applyRules, autoTagAll, makeRuleFromTx } from './tagging.js';
import { computeBudget, monthKey, addMonths } from './budget.js';
import { monthMatrix, topExpenses, recurringCommitments } from './analysis.js';
import { project, projectGrowth, fiTarget } from './forecast.js';
import { renderOverview, renderCategories } from './dashboard.js';
import { renderTransactions, smallestPeriodFor } from './transactions.js';
import { renderBudget } from './budget-view.js';
import { showError, showInfo, installGlobalHandlers } from './notice.js';
import { registerAgentTools } from './agent-tools.js';

installGlobalHandlers();

const state = {
  transactions: store.loadTransactions(),
  rules: store.loadRules(),
  catSettings: store.loadCategorySettings(),
  settings: store.loadSettings(),
  filters: { period: '3', q: '', month: '', category: '', untaggedOnly: false },
  budgetSort: { key: 'amount', dir: 'asc' },
};

const dom = {
  empty: document.getElementById('empty'),
  overview: document.getElementById('overview'),
  budget: document.getElementById('budget'),
  categories: document.getElementById('categories'),
  transactions: document.getElementById('transactions'),
  tabs: document.getElementById('tabs'),
  range: document.getElementById('range'),
  fileInput: document.getElementById('fileInput'),
  jsonInput: document.getElementById('jsonInput'),
  dropzone: document.getElementById('dropzone'),
  modePick: document.getElementById('modePick'),
  modeSel: document.getElementById('modeSel'),
};

// ---- Import ---------------------------------------------------------------

function readFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => importText(String(reader.result), file.name);
  reader.onerror = () => showError(`Could not read "${file.name}".`, reader.error && reader.error.message);
  reader.readAsText(file);
}

function importText(text, name) {
  let parsed;
  try {
    parsed = parseCsv(text);
  } catch (e) {
    showError(`Could not parse "${name}". The file may not be a CSV export.`, e && e.message);
    return;
  }
  const { rows, error } = parsed;
  if (error) { showError(`Could not import "${name}". ${error}`); return; }
  if (!rows.length) { showError(`No usable rows found in "${name}".`, 'Every row needs a date and an amount. Check the Supported bank exports section in the README.'); return; }
  const added = mergeRows(rows);
  store.saveTransactions(state.transactions);
  renderAll();
  showInfo(`Imported ${rows.length} rows. ${added} new, ${rows.length - added} already known.`);
}

// Keep tags across re-imports. Duplicates within one file are kept separately.
function mergeRows(rows) {
  const preexisting = new Set(state.transactions.map((t) => t.id));
  const used = new Set(preexisting);
  let added = 0;
  for (const r of rows) {
    if (preexisting.has(r.id)) continue;
    let id = r.id;
    let k = 1;
    while (used.has(id)) id = r.id + '#' + (++k);
    r.id = id;
    used.add(id);
    r.category = applyRules(r, state.rules);
    r.manual = false;
    state.transactions.push(r);
    added++;
  }
  return added;
}

// ---- Tagging --------------------------------------------------------------

function onTag(id, category) {
  const t = state.transactions.find((x) => x.id === id);
  if (!t) return;
  if (category === '') {
    // reverted to auto: let the rules decide again
    t.manual = false;
    t.category = applyRules(t, state.rules);
  } else {
    t.category = category;
    t.manual = true;
    if (state.settings.learn) {
      upsertRule(t, category);
      // Also fixes rows from the same partner that a rule tagged wrongly.
      // Rows you tagged by hand are left alone.
      const partner = (t.partnerName || '').toUpperCase();
      for (const o of state.transactions) {
        if (o.manual) continue;
        if ((o.partnerName || '').toUpperCase() === partner) o.category = category;
      }
    }
  }
  store.saveTransactions(state.transactions);
  store.saveRules(state.rules);
  renderAll();
}

function upsertRule(t, category) {
  const key = (t.partnerName || '').toUpperCase().trim();
  if (!key) return;
  const existing = state.rules.find((r) => r.field === 'partnerName' && r.contains === key);
  if (existing) existing.category = category;
  else state.rules.unshift(makeRuleFromTx(t, category));
}

// ---- Settings callbacks ---------------------------------------------------

function updateCat(name, patch) {
  state.catSettings[name] = { ...state.catSettings[name], ...patch };
  store.saveCategorySettings(state.catSettings);
  renderOverviewPanel();
  renderBudgetPanel();
  renderCategoriesPanel();
}

function updateSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  store.saveSettings(state.settings);
}

function afterRulesChange() {
  store.saveRules(state.rules);
  autoTagAll(state.transactions, state.rules);
  store.saveTransactions(state.transactions);
  renderAll();
}

const dashCb = {
  onEssential: (name, v) => updateCat(name, { essential: v }),
  onAnnual: (name, v) => updateCat(name, { annual: v }),
  onIgnore: (name, v) => updateCat(name, { ignore: v }),
  onOverride: (name, v) => updateCat(name, { budgetOverride: v }),
  onCash: (v) => { updateSettings({ cash: v }); renderPlanPanels(); },
  onTarget: (v) => { updateSettings({ targetMonths: v }); renderPlanPanels(); },
  onFutureIncome: (v) => { updateSettings({ futureIncome: v }); renderPlanPanels(); },
  onIncomeMonths: (v) => { updateSettings({ futureIncomeMonths: v }); renderPlanPanels(); },
  onFire: (patch) => { updateSettings(patch); renderOverviewPanel(); },
  onMonthInclude: (m, include) => {
    const set = new Set(state.settings.excludedMonths);
    if (include) set.delete(m); else set.add(m);
    updateSettings({ excludedMonths: [...set] });
    renderOverviewPanel();
    renderBudgetPanel();
    renderCategoriesPanel();
  },
  onRuleChange: (idx, category) => { if (state.rules[idx]) { state.rules[idx].category = category; afterRulesChange(); } },
  onRuleDelete: (idx) => { state.rules.splice(idx, 1); afterRulesChange(); },
  onRuleAdd: (rule) => { state.rules.unshift(rule); afterRulesChange(); },
  onFocusPartner: (partner, month) => {
    state.filters.q = partner;
    state.filters.untaggedOnly = false;
    state.filters.month = '';
    // Widen the period only as far as needed to show this expense.
    const needed = smallestPeriodFor(state.transactions, month);
    const order = ['3', '12', 'all'];
    if (order.indexOf(needed) > order.indexOf(state.filters.period)) state.filters.period = needed;
    showTab('transactions');
  },
  gotoUntagged: () => {
    state.filters.untaggedOnly = true;
    showTab('transactions');
  },
  onBudgetMonth: (m) => { updateSettings({ budgetMonth: m }); renderBudgetPanel(); },
  onBudgetSort: (key) => {
    const s = state.budgetSort;
    if (s.key === key) s.dir = s.dir === 'asc' ? 'desc' : 'asc';
    else { s.key = key; s.dir = 'asc'; }
    renderBudgetPanel();
  },
};

const txCb = {
  onTag,
  onLearn: (v) => updateSettings({ learn: v }),
  onRetag: () => {
    autoTagAll(state.transactions, state.rules);
    store.saveTransactions(state.transactions);
    renderAll();
  },
  onExport: exportCsv,
};

// ---- Export ---------------------------------------------------------------

function exportCsv() {
  const cols = ['Booking Date', 'Partner Name', 'Payment Reference', 'Amount (EUR)', 'Category'];
  const lines = [cols.join('\t')];
  for (const t of state.transactions) {
    lines.push([t.bookingDate, t.partnerName, t.reference, t.amount, t.category || ''].map(cell).join('\t'));
  }
  download('expenses-tagged.csv', lines.join('\n'), 'text/csv');
}

function cell(v) {
  const s = v == null ? '' : String(v);
  return /[\t"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function download(name, text, type) {
  const blob = new Blob([text], { type: type || 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function backup() {
  download('expense-budget-backup.json', JSON.stringify(store.exportState(), null, 2), 'application/json');
}

function restore(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const obj = JSON.parse(String(reader.result));
      if (!confirm('Restore this backup? It replaces the current data and tags in this browser.')) return;
      store.importState(obj);
      state.transactions = store.loadTransactions();
      state.rules = store.loadRules();
      state.catSettings = store.loadCategorySettings();
      state.settings = store.loadSettings();
      renderAll();
      showInfo(`Restored ${state.transactions.length} transactions.`);
    } catch (e) {
      showError('Could not restore that backup.', e && e.message);
    }
  };
  reader.onerror = () => showError(`Could not read "${file.name}".`, reader.error && reader.error.message);
  reader.readAsText(file);
}

// ---- Rendering ------------------------------------------------------------

function buildForecast(budget) {
  if (state.settings.mode !== 'runway' || state.settings.cash == null) return null;
  const months = [...new Set(state.transactions.map(monthKey).filter(Boolean))].sort();
  if (!months.length) return null;
  const startYm = addMonths(months[months.length - 1], 1);
  const { cash, futureIncome, futureIncomeMonths } = state.settings;
  return {
    startYm,
    cash,
    ess: project(startYm, cash, futureIncome, futureIncomeMonths, budget.runway),
    planned: project(startYm, cash, futureIncome, futureIncomeMonths, budget.plannedMonthly),
  };
}

// FIRE: grow what is invested toward two targets, lean (essentials only) and
// full (typical spend), each the portfolio that sustains that yearly spend.
function buildFire(budget) {
  if (state.settings.mode !== 'fire') return null;
  const months = [...new Set(state.transactions.map(monthKey).filter(Boolean))].sort();
  if (!months.length) return null;
  const s = state.settings;
  const startYm = addMonths(months[months.length - 1], 1);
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
  return { startYm, invested, contribution, autoContribution, leanTarget, fullTarget, proj };
}

function renderOverviewPanel() {
  const budget = computeBudget(state.transactions, state.catSettings, state.settings);
  const matrix = monthMatrix(state.transactions, state.settings.excludedMonths);
  const essentialNames = budget.categories.filter((c) => c.essential && !c.ignore).map((c) => c.name);
  const ignoredNames = budget.categories.filter((c) => c.ignore).map((c) => c.name);
  const tops = topExpenses(state.transactions, 12, state.settings.excludedMonths, ignoredNames);
  const recurring = recurringCommitments(state.transactions, essentialNames, ignoredNames);
  const forecast = buildForecast(budget);
  const fire = buildFire(budget);
  renderOverview(dom.overview, budget, matrix, tops, recurring, forecast, fire, state.settings, dashCb);
}

function renderBudgetPanel() {
  const budget = computeBudget(state.transactions, state.catSettings, state.settings);
  renderBudget(dom.budget, state.transactions, budget, state.settings, state.budgetSort, dashCb);
}

// The plan inputs live on Overview but set the Budget tab's cap too.
function renderPlanPanels() {
  renderOverviewPanel();
  renderBudgetPanel();
}

function renderCategoriesPanel() {
  const budget = computeBudget(state.transactions, state.catSettings, state.settings);
  renderCategories(dom.categories, { budget, rules: state.rules }, dashCb);
}

function renderTransactionsPanel() {
  renderTransactions(dom.transactions, state.transactions, state.filters, state.settings, txCb);
}

function renderAll() {
  const has = state.transactions.length > 0;
  dom.empty.hidden = has; // with data, showTab decides (Transactions only)
  dom.empty.classList.toggle('compact', has);
  dom.tabs.hidden = !has;
  dom.modePick.hidden = !has;
  dom.modeSel.value = state.settings.mode;
  if (!has) {
    dom.overview.hidden = true;
    dom.budget.hidden = true;
    dom.categories.hidden = true;
    dom.transactions.hidden = true;
    dom.range.textContent = '';
    return;
  }
  const months = [...new Set(state.transactions.map(monthKey).filter(Boolean))].sort();
  dom.range.textContent = months.length ? `${months[0]} to ${months[months.length - 1]} · ${state.transactions.length} transactions` : '';
  renderOverviewPanel();
  renderBudgetPanel();
  renderCategoriesPanel();
  // Transactions is drawn by showTab, and only while it is the active tab:
  // drawing it here too doubled the cost of every tag.
  const current = dom.tabs.querySelector('.tab.active');
  showTab(current ? current.dataset.tab : 'overview');
}

// ---- Tabs -----------------------------------------------------------------

function showTab(name) {
  for (const btn of dom.tabs.querySelectorAll('.tab')) btn.classList.toggle('active', btn.dataset.tab === name);
  dom.overview.hidden = name !== 'overview';
  dom.budget.hidden = name !== 'budget';
  dom.categories.hidden = name !== 'categories';
  dom.transactions.hidden = name !== 'transactions';
  // The drop box: always on the start screen, otherwise only on Transactions.
  dom.empty.hidden = state.transactions.length > 0 && name !== 'transactions';
  if (name === 'transactions') renderTransactionsPanel();
}

// ---- Wiring ---------------------------------------------------------------

document.getElementById('importBtn').addEventListener('click', () => dom.fileInput.click());
dom.dropzone.addEventListener('click', () => dom.fileInput.click());
dom.fileInput.addEventListener('change', () => { readFile(dom.fileInput.files[0]); dom.fileInput.value = ''; });

document.getElementById('backupBtn').addEventListener('click', backup);
document.getElementById('restoreBtn').addEventListener('click', () => dom.jsonInput.click());
dom.jsonInput.addEventListener('change', () => { restore(dom.jsonInput.files[0]); dom.jsonInput.value = ''; });

document.getElementById('clearBtn').addEventListener('click', () => {
  if (!state.transactions.length) return;
  if (!confirm('Remove all imported data and tags from this browser?')) return;
  store.clearAll();
  state.transactions = [];
  state.rules = store.loadRules();
  state.catSettings = store.loadCategorySettings();
  state.settings = store.loadSettings();
  renderAll();
});

// The mode decides which Overview cards show and whether there is a plan.
// Plan inputs are kept when switching, so going back restores them.
dom.modeSel.addEventListener('change', () => {
  updateSettings({ mode: dom.modeSel.value });
  renderAll();
});

for (const btn of dom.tabs.querySelectorAll('.tab')) {
  btn.addEventListener('click', () => showTab(btn.dataset.tab));
}

['dragenter', 'dragover'].forEach((ev) => window.addEventListener(ev, (e) => {
  e.preventDefault();
  dom.dropzone.classList.add('over');
}));
['dragleave', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => {
  e.preventDefault();
  if (ev === 'drop') {
    const file = e.dataTransfer && e.dataTransfer.files[0];
    if (file) readFile(file);
  }
  dom.dropzone.classList.remove('over');
}));

renderAll();
registerAgentTools({ getState: () => state, buildForecast, buildFire });
