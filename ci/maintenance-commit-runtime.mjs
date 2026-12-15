import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function stateFixture() {
  return {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 12000, tankCapacity: 50 }],
    refuels: [], expenses: [], trips: [],
    reminders: [
      { id: 'm1', vehicleId: 'v1', type: 'oil', title: 'Yağ bakımı', dueDate: '2027-01-01',
        dueKm: 12500, intervalKm: null, intervalMonths: null, note: '', done: false,
        createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'm2', vehicleId: 'v1', type: 'inspection', title: 'Muayene', dueDate: '2027-02-01',
        dueKm: null, intervalKm: 500, intervalMonths: 6, note: '', done: false }
    ],
    budgets: {}, recurring: []
  };
}

function createMaintenanceHarness(options = {}) {
  const events = { toasts: [], rendered: 0, modalClosed: 0 };
  const fields = {
    'maint-edit-id': { value: options.editId || '' },
    'maint-type': { value: 'oil' },
    'maint-name': { value: 'Yeni yağ bakımı' },
    'maint-due-date': { value: '2027-03-01' },
    'maint-due-km': { value: '13000' },
    'maint-interval-km': { value: '' },
    'maint-interval-months': { value: '' },
    'maint-note': { value: 'Test notu' },
    'maintenance-modal': { classList: { add(name) { if (name === 'hidden') events.modalClosed++; }, remove() {} } }
  };
  let raw = null;
  const context = {
    window: {
      confirm: () => options.confirm !== false,
      showToast: message => events.toasts.push(message),
      renderAll: () => { events.rendered++; }
    },
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById(id) { return fields[id] || null; }
    },
    state: options.state || stateFixture(),
    console: { error() {}, warn() {} }
  };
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
  runInNewContext(readFileSync(new URL('../maintenance.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  return { context, events };
}

export function runMaintenanceCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const costReminder = createMaintenanceHarness().context.window.YakitMaintenance;
  const reminder = {expenseId:'e1',dueDate:'2026-01-10',dueKm:13000,done:false};
  check('expense reminder does not trigger merely because a target is near', costReminder.status(reminder,{odometer:12999},'2026-01-09').level==='ok');
  check('expense reminder triggers at the date even before the odometer target', costReminder.status(reminder,{odometer:12000},'2026-01-10').level==='due');
  check('expense reminder triggers at the odometer even before the date', costReminder.status(reminder,{odometer:13000},'2026-01-09').level==='due');
  const add = createMaintenanceHarness();
  add.context.window.YakitMaintenance.saveEditor();
  check('maintenance saveEditor creates a persisted reminder for the active vehicle',
    add.context.state.reminders.length === 3 &&
    add.context.state.reminders[2].vehicleId === 'v1' &&
    JSON.parse(add.context.stateRaw()).reminders.length === 3);
  check('maintenance saveEditor closes and reports success only after commit',
    add.events.modalClosed === 1 && add.events.toasts.includes('Hatırlatıcı eklendi'));

  const edit = createMaintenanceHarness({ editId: 'm1' });
  edit.context.fields['maint-edit-id'].value = 'm1';
  edit.context.window.YakitMaintenance.saveEditor();
  const edited = edit.context.state.reminders.find(r => r.id === 'm1');
  check('maintenance saveEditor updates an existing reminder without losing its creation metadata',
    edit.context.state.reminders.length === 2 && edited.title === 'Yeni yağ bakımı' &&
    edited.createdAt === '2026-01-01T00:00:00.000Z' && edited.vehicleId === 'v1');

  const failedAdd = createMaintenanceHarness({ failWrite: true });
  const beforeAdd = failedAdd.context.stateRaw();
  failedAdd.context.window.YakitMaintenance.saveEditor();
  check('failed maintenance saveEditor restores data and leaves editor open',
    failedAdd.context.stateRaw() === beforeAdd && failedAdd.context.state.reminders.length === 2 &&
    failedAdd.events.modalClosed === 0 && !failedAdd.events.toasts.includes('Hatırlatıcı eklendi'));

  const complete = createMaintenanceHarness({ state: (() => {
    const s = stateFixture(); s.reminders = [s.reminders[0]]; return s;
  })() });
  complete.context.window.YakitMaintenance.complete('m1', { date: '2026-12-14' });
  check('maintenance complete commits the done state and completion timestamp',
    complete.context.state.reminders[0].done === true &&
    complete.context.state.reminders[0].lastDoneDate === '2026-12-14' &&
    !!complete.context.state.reminders[0].completedAt &&
    JSON.parse(complete.context.stateRaw()).reminders[0].done === true);

  const recurring = createMaintenanceHarness({ state: (() => {
    const s = stateFixture(); s.reminders = [s.reminders[1]]; return s;
  })() });
  recurring.context.window.YakitMaintenance.complete('m2', { date: '2026-12-14' });
  check('recurring maintenance completion advances both kilometre and date targets',
    recurring.context.state.reminders[0].done === false &&
    recurring.context.state.reminders[0].dueKm === 12500 &&
    recurring.context.state.reminders[0].dueDate === '2027-06-14');

  const failedComplete = createMaintenanceHarness({ failWrite: true, state: (() => {
    const s = stateFixture(); s.reminders = [s.reminders[0]]; return s;
  })() });
  const beforeComplete = failedComplete.context.stateRaw();
  failedComplete.context.window.YakitMaintenance.complete('m1', { date: '2026-12-14' });
  check('failed maintenance complete rolls back the reminder and does not report completion',
    failedComplete.context.stateRaw() === beforeComplete &&
    failedComplete.context.state.reminders[0].done === false &&
    !failedComplete.events.toasts.includes('Tamamlandı olarak işaretlendi'));

  const remove = createMaintenanceHarness();
  remove.context.window.YakitMaintenance.remove('m1');
  check('maintenance remove commits deletion and reports success after commit',
    !remove.context.state.reminders.some(r => r.id === 'm1') &&
    JSON.parse(remove.context.stateRaw()).reminders.length === 1 &&
    remove.events.toasts.includes('Hatırlatıcı silindi'));

  const cancelledRemove = createMaintenanceHarness({ confirm: false });
  const beforeCancel = cancelledRemove.context.stateRaw();
  cancelledRemove.context.window.YakitMaintenance.remove('m1');
  check('cancelled maintenance removal leaves reminder data unchanged',
    cancelledRemove.context.stateRaw() === beforeCancel &&
    cancelledRemove.context.state.reminders.length === 2);

  const expenseLink = createMaintenanceHarness({ state: (() => {
    const s = stateFixture(); s.reminders = [s.reminders[0]]; return s;
  })() });
  expenseLink.context.window.YakitMaintenance.onExpenseSaved({
    vehicleId: 'v1', category: 'Bakım / Servis', date: '2026-12-14'
  });
  check('expense-to-maintenance confirmation completes the linked reminder through a new commit',
    expenseLink.context.state.reminders[0].done === true &&
    expenseLink.context.state.reminders[0].lastDoneDate === '2026-12-14');

  for (const type of ['service', 'maintenance', 'fine_toll', 'traffic_insurance', 'casco', 'mtv', 'inspection']) {
    const added = createMaintenanceHarness();
    added.context.fields['maint-type'].value = type;
    added.context.fields['maint-name'].value = '';
    added.context.window.YakitMaintenance.saveEditor();
    const saved = JSON.parse(added.context.stateRaw()).reminders.at(-1);
    check('new reminder type persists with its own label: ' + type,
      saved.type === type && saved.title === added.context.window.YakitMaintenance.TYPES[type].label);
  }
  const legacy = createMaintenanceHarness({ editId: 'm1' });
  legacy.context.window.YakitMaintenance.saveEditor();
  check('editing a legacy oil reminder preserves its type', legacy.context.state.reminders[0].type === 'oil');
  const ambiguous = createMaintenanceHarness({ state: (() => {
    const s = stateFixture();
    s.reminders = [{ ...s.reminders[0], type: 'traffic_insurance' }, { ...s.reminders[1], type: 'casco' }];
    return s;
  })() });
  ambiguous.context.window.YakitMaintenance.onExpenseSaved({ vehicleId: 'v1', category: 'Sigorta / Kasko', date: '2026-12-14' });
  check('ambiguous combined insurance expense does not complete the wrong reminder',
    ambiguous.context.state.reminders.every(r => !r.done));

  return checks;
}
