import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractFunction(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('Production function boundaries were not found.');
  return source.slice(start, end);
}

function createRecordHarness(options = {}) {
  const events = { toasts: [], rendered: 0, expenseModalClosed: 0, tripModalClosed: 0, maintenanceExpenses: [] };
  let raw = null;
  const context = {
    window: {},
    document: {
      getElementById(id) {
        const values = {
          'expense-amount': { value: '450' },
          'expense-category': { value: 'Bakım' },
          'expense-date': { value: '2026-12-14' },
          'expense-note': { value: 'Yağ değişimi' },
          'expense-modal': { classList: { add(name) { if (name === 'hidden') events.expenseModalClosed++; } } },
          'trip-start': { value: 'Ankara' },
          'trip-end': { value: 'Eskişehir' },
          'trip-title': { value: 'Hafta sonu gezisi' },
          'trip-category': { value: 'Kişisel' },
          'trip-start-date': { value: '2026-12-14' },
          'trip-start-time': { value: '09:00' },
          'trip-end-date': { value: '2026-12-14' },
          'trip-end-time': { value: '12:00' },
          'trip-modal': { classList: { add(name) { if (name === 'hidden') events.tripModalClosed++; } } }
        };
        return values[id] || null;
      }
    },
    editingTripId: options.editingTripId || null,
    state: options.state || {
      activeVehicleId: 'v1',
      vehicles: [{ id: 'v1', name: 'Test araç', odometer: 1000, tankCapacity: 50 }],
      refuels: [], expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
    },
    readDistInput(id) { return id === 'trip-start-odo' ? 1000 : 1250; },
    renderAll() { events.rendered++; },
    showToast(message) { events.toasts.push(message); },
    console: { error() {}, warn() {} }
  };

  runInNewContext(readFileSync(new URL('../data-safety.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  raw = JSON.stringify(context.state);
  context.stateCommit = context.window.YakitStateCommit.create({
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
  context.window.YakitMaintenance = {
    onExpenseSaved(expense) { events.maintenanceExpenses.push(expense); }
  };
  context.stateRaw = () => raw;
  return { context, events };
}

export function runRecordCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });
  const html = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  const expenseSource = extractFunction(html, '    function saveExpense() {', '    let editingTripId = null;');
  const expense = createRecordHarness();
  runInNewContext(expenseSource, expense.context, { timeout: 3000 });
  expense.context.saveExpense();
  check('production saveExpense creates a persisted expense with the active vehicle',
    expense.context.state.expenses.length === 1 &&
    expense.context.state.expenses[0].vehicleId === 'v1' &&
    JSON.parse(expense.context.stateRaw()).expenses.length === 1);
  check('expense success closes the modal, renders and invokes maintenance hook after commit',
    expense.events.expenseModalClosed === 1 && expense.events.rendered === 1 &&
    expense.events.maintenanceExpenses.length === 1 &&
    expense.events.toasts.includes('Maliyet eklendi'));

  const failedExpense = createRecordHarness({ failWrite: true });
  const expenseBefore = failedExpense.context.stateRaw();
  runInNewContext(expenseSource, failedExpense.context, { timeout: 3000 });
  failedExpense.context.saveExpense();
  check('failed expense persistence restores data and keeps the modal open',
    failedExpense.context.state.expenses.length === 0 &&
    failedExpense.context.stateRaw() === expenseBefore &&
    failedExpense.events.expenseModalClosed === 0 &&
    failedExpense.events.maintenanceExpenses.length === 0 &&
    !failedExpense.events.toasts.includes('Maliyet eklendi'));

  const invalidExpense = createRecordHarness();
  invalidExpense.context.document.getElementById = id => id === 'expense-amount' ? { value: '0' } : null;
  runInNewContext(expenseSource, invalidExpense.context, { timeout: 3000 });
  invalidExpense.context.saveExpense();
  check('invalid expense amount is rejected without creating a record',
    invalidExpense.context.state.expenses.length === 0 &&
    !invalidExpense.events.toasts.includes('Maliyet eklendi'));

  const tripSource = extractFunction(html, '    function saveTrip() {', '    function setTripMapOfflineState() {');
  const trip = createRecordHarness();
  runInNewContext(tripSource, trip.context, { timeout: 3000 });
  trip.context.saveTrip();
  check('production saveTrip creates a persisted trip with canonical distance',
    trip.context.state.trips.length === 1 &&
    trip.context.state.trips[0].distance === 250 &&
    JSON.parse(trip.context.stateRaw()).trips.length === 1);
  check('trip and vehicle odometer update are committed together',
    trip.context.state.vehicles[0].odometer === 1250 &&
    trip.events.tripModalClosed === 1 && trip.events.rendered === 1 &&
    trip.events.toasts.includes('Gezi kaydedildi'));

  const failedTrip = createRecordHarness({ failWrite: true });
  const tripBefore = failedTrip.context.stateRaw();
  runInNewContext(tripSource, failedTrip.context, { timeout: 3000 });
  failedTrip.context.saveTrip();
  check('failed trip persistence rolls back trip and odometer and keeps modal open',
    failedTrip.context.state.trips.length === 0 &&
    failedTrip.context.state.vehicles[0].odometer === 1000 &&
    failedTrip.context.stateRaw() === tripBefore &&
    failedTrip.events.tripModalClosed === 0 &&
    !failedTrip.events.toasts.includes('Gezi kaydedildi'));

  const editState = { activeVehicleId: 'v1', vehicles: [{ id:'v1', name:'Araç', odometer:1250 }], refuels:[], expenses:[], reminders:[], recurring:[], budgets:{}, trips:[{ id:'t1', vehicleId:'v1', title:'Eski', route:[[41,26],[41.1,26.1]], note:'GPS notu', distance:10 }] };
  const edited = createRecordHarness({ state: editState, editingTripId:'t1' });
  runInNewContext(tripSource, edited.context, { timeout: 3000 }); edited.context.saveTrip();
  check('editing a trip preserves GPS route and other metadata', edited.context.state.trips.length === 1 && edited.context.state.trips[0].route.length === 2 && edited.context.state.trips[0].note === 'GPS notu' && edited.events.toasts.includes('Gezi güncellendi'));
  const failedEdit = createRecordHarness({ state: JSON.parse(JSON.stringify(editState)), editingTripId:'t1', failWrite:true });
  const editBefore = failedEdit.context.stateRaw(); runInNewContext(tripSource, failedEdit.context, { timeout:3000 }); failedEdit.context.saveTrip();
  check('failed trip edit preserves original trip and route', failedEdit.context.stateRaw() === editBefore && failedEdit.context.state.trips[0].title === 'Eski');
  return checks;
}
