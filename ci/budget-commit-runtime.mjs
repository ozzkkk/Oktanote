import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function budgetState() {
  return {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 10000, tankCapacity: 50 }],
    refuels: [], expenses: [], trips: [], reminders: [],
    budgets: { v1: 1000 }, recurring: []
  };
}

function createBudgetHarness(options = {}) {
  const events = { toasts: [], closed: 0, opens: [], notifications: [], renders: 0, deleteHandlers: [] };
  const fields = {};
  function field(id, value = '') {
    if (!fields[id]) fields[id] = { value, handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } };
    return fields[id];
  }
  field('budget-input', '1500');
  field('budget-save');
  field('budget-clear');
  field('rec-category', 'Sigorta');
  field('rec-amount', '2500');
  field('rec-interval', '12');
  field('rec-next', '2027-01-01');
  field('rec-add');

  let raw = null;
  const context = {
    window: {
      YakitSettings: null,
      OktanoteUI: {
        esc: value => String(value == null ? '' : value),
        open(id) { events.opens.push(id); },
        close(id) { if (id === 'budget-modal') events.closed++; },
        toast(message) { events.toasts.push(message); },
        body() {
          return {
            querySelectorAll() {
              const rows = (context.state.recurring || []).filter(r => r.vehicleId === 'v1');
              return rows.map(r => ({
                getAttribute() { return r.id; },
                addEventListener(type, fn) { if (type === 'click') events.deleteHandlers.push(fn); }
              }));
            }
          };
        }
      },
      YakitNotify: { checkAll() { events.notifications.push('checkAll'); }, once(key) { events.notifications.push(key); } }
    },
    document: {
      getElementById(id) { return fields[id] || null; },
      addEventListener() {}
    },
    state: options.state || budgetState(),
    renderAll() { events.renders++; },
    console: { warn() {}, error() {} }
  };
  context.OktanoteUI = context.window.OktanoteUI;
  context.YakitNotify = context.window.YakitNotify;
  runInNewContext(readFileSync(new URL('../oktanote-date.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../oktanote-escape.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../data-safety.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  raw = JSON.stringify(context.state);
  const commit = context.window.YakitStateCommit.create({
    getState: () => context.state,
    setState: next => { context.state = next; },
    readPersisted: () => raw,
    restorePersisted: value => { raw = value; },
    validateState: value => context.window.YakitDataSafety.inspect(JSON.stringify(value)),
    persist: () => {
      if (options.failWrite) throw new Error('QuotaExceededError: quota exceeded');
      raw = JSON.stringify(context.state);
      return true;
    }
  });
  context.window.YakitApp = { getState: () => context.state, commitState: (mutation, opts) => commit.commit(mutation, opts) };
  context.fields = fields;
  context.stateRaw = () => raw;
  runInNewContext(readFileSync(new URL('../budget.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  return { context, events };
}

export function runBudgetCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const save = createBudgetHarness();
  save.context.window.YakitBudget.openSettings();
  save.context.fields['budget-input'].value = '1500';
  save.context.fields['budget-save'].handlers.click();
  check('budget save persists the selected vehicle budget through shared commit',
    save.context.state.budgets.v1 === 1500 &&
    JSON.parse(save.context.stateRaw()).budgets.v1 === 1500 &&
    save.events.closed === 1 && save.events.toasts.includes('Bütçe güncellendi'));

  const failedSave = createBudgetHarness({ failWrite: true });
  failedSave.context.window.YakitBudget.openSettings();
  failedSave.context.fields['budget-input'].value = '1800';
  failedSave.context.fields['budget-save'].handlers.click();
  check('failed budget save restores the old amount and leaves the editor open',
    failedSave.context.state.budgets.v1 === 1000 && failedSave.events.closed === 0 &&
    !failedSave.events.toasts.includes('Bütçe güncellendi'));

  const clear = createBudgetHarness();
  clear.context.window.YakitBudget.openSettings();
  clear.context.fields['budget-clear'].handlers.click();
  check('budget clear is committed and closes the editor only after success',
    clear.context.state.budgets.v1 === 0 && clear.events.closed === 1);

  const addRecurring = createBudgetHarness();
  addRecurring.context.window.YakitBudget.openRecurring();
  addRecurring.context.fields['rec-add'].handlers.click();
  check('recurring expense creation persists a new rule with a collision-safe ID',
    addRecurring.context.state.recurring.length === 1 &&
    addRecurring.context.state.recurring[0].vehicleId === 'v1' &&
    addRecurring.context.state.recurring[0].category === 'Sigorta' &&
    JSON.parse(addRecurring.context.stateRaw()).recurring.length === 1 &&
    addRecurring.events.toasts.includes('Tekrarlayan gider eklendi'));

  const failedRecurring = createBudgetHarness({ failWrite: true });
  failedRecurring.context.window.YakitBudget.openRecurring();
  failedRecurring.context.fields['rec-add'].handlers.click();
  check('failed recurring rule creation rolls back and does not report success',
    failedRecurring.context.state.recurring.length === 0 &&
    JSON.parse(failedRecurring.context.stateRaw()).recurring.length === 0 &&
    !failedRecurring.events.toasts.includes('Tekrarlayan gider eklendi'));

  const deleteRecurring = createBudgetHarness({ state: (() => {
    const s = budgetState();
    s.recurring = [{ id: 'rec1', vehicleId: 'v1', category: 'Sigorta', amount: 2500, intervalMonths: 12, nextDate: '2027-01-01', active: true }];
    return s;
  })() });
  deleteRecurring.context.window.YakitBudget.openRecurring();
  deleteRecurring.events.deleteHandlers[0]();
  check('recurring rule deletion is committed before the list is refreshed',
    deleteRecurring.context.state.recurring.length === 0 &&
    JSON.parse(deleteRecurring.context.stateRaw()).recurring.length === 0);

  const today = new Date().toISOString().slice(0, 10);
  const due = createBudgetHarness({ state: (() => {
    const s = budgetState();
    s.recurring = [{ id: 'rec1', vehicleId: 'v1', category: 'Sigorta', amount: 2500, intervalMonths: 12, nextDate: today, active: true }];
    return s;
  })() });
  const addedCount = due.context.window.YakitBudget.processDue();
  check('due recurring expenses and next dates are committed in one transaction',
    addedCount === 1 && due.context.state.expenses.length === 1 &&
    due.context.state.expenses[0].date === today &&
    due.context.state.recurring[0].lastAdded === today &&
    due.context.state.recurring[0].nextDate > today &&
    JSON.parse(due.context.stateRaw()).expenses.length === 1);

  const failedDue = createBudgetHarness({ failWrite: true, state: (() => {
    const s = budgetState();
    s.recurring = [{ id: 'rec1', vehicleId: 'v1', category: 'Sigorta', amount: 2500, intervalMonths: 12, nextDate: today, active: true }];
    return s;
  })() });
  const beforeDue = failedDue.context.stateRaw();
  const failedDueCount = failedDue.context.window.YakitBudget.processDue();
  check('failed recurring expense processing rolls back both expenses and next-date changes',
    failedDueCount === 0 && failedDue.context.stateRaw() === beforeDue &&
    failedDue.context.state.expenses.length === 0 &&
    failedDue.context.state.recurring[0].nextDate === today &&
    !failedDue.events.toasts.some(x => x.includes('tekrarlayan gider eklendi')));

  const notDue = createBudgetHarness({ state: (() => {
    const s = budgetState();
    s.recurring = [{ id: 'rec1', vehicleId: 'v1', category: 'Sigorta', amount: 2500, intervalMonths: 12, nextDate: '2999-01-01', active: true }];
    return s;
  })() });
  const notDueCount = notDue.context.window.YakitBudget.processDue();
  check('processDue does not write or change state when no recurring expense is due',
    notDueCount === 0 && notDue.context.state.expenses.length === 0 &&
    notDue.context.state.recurring[0].nextDate === '2999-01-01');


  const readOnlyState = {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 10000, tankCapacity: 50 }],
    refuels: [], expenses: [], trips: [], reminders: []
  };
  const readOnly = createBudgetHarness({ state: readOnlyState });
  const beforeReadOnly = readOnly.context.stateRaw();
  readOnly.context.window.YakitBudget.status();
  readOnly.context.window.YakitBudget.openSettings();
  readOnly.context.window.YakitBudget.openRecurring();
  check('budget dashboard and editors do not silently mutate missing budget or recurring state',
    readOnly.context.state.budgets === undefined &&
    readOnly.context.state.recurring === undefined &&
    readOnly.context.stateRaw() === beforeReadOnly);

  return checks;
}
