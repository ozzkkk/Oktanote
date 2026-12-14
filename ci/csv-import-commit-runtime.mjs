import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function createCsvHarness(options = {}) {
  const events = { toasts: [], closed: 0, rendered: 0 };
  const fields = { 'csv-vehicle': { value: 'v1' } };
  const state = options.state || {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 1000, tankCapacity: 50, fuelType: 'Benzin' }],
    refuels: [], expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
  };
  let raw = JSON.stringify(state);
  const context = {
    window: {
      YakitApp: {},
      renderAll() { events.rendered++; }
    },
    document: { getElementById(id) { return fields[id] || null; } },
    state,
    st() { return context.state; },
    parsed: { rows: options.rows || [] },
    kind: options.kind || 'refuel',
    mapping() { return {}; },
    validateRow(row) { return row && row.ok === false ? { ok: false } : { ok: true, rec: row }; },
    OktanoteUI: { close() { events.closed++; } },
    toast(message) { events.toasts.push(message); },
    renderAll() { events.rendered++; },
    console: { error() {}, warn() {} }
  };
  runInNewContext(readFileSync(new URL('../data-safety.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  const commit = context.window.YakitStateCommit.create({
    getState: () => context.state,
    setState: next => { context.state = next; },
    readPersisted: () => raw,
    restorePersisted: value => { raw = value; },
    validateState: value => context.window.YakitDataSafety.inspect(JSON.stringify(value)),
    persist: () => {
      if (options.failWrite) return false;
      raw = JSON.stringify(context.state);
      return true;
    }
  });
  context.window.YakitApp.commitState = (mutation, opts) => commit.commit(mutation, opts);
  context.window.YakitDataSafety = context.window.YakitDataSafety;
  context.stateRaw = () => raw;
  const source = readFileSync(new URL('../csv-import.js', import.meta.url), 'utf8');
  const start = source.indexOf('  function doImport() {');
  const end = source.indexOf('  window.YakitCSV =', start);
  if (start < 0 || end < 0) throw new Error('CSV doImport source not found');
  runInNewContext(source.slice(start, end), context, { timeout: 3000 });
  return { context, events };
}

export function runCsvCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const rows = [
    { date: '2026-12-14', time: '11:00', odometer: 1200, liters: 20, totalCost: 1000, pricePerLiter: 50 },
    { date: '2026-12-15', time: '12:00', odometer: 1300, liters: 25, totalCost: 1250, pricePerLiter: 50 }
  ];
  const refuel = createCsvHarness({ rows });
  refuel.context.doImport();
  check('CSV refuel import persists all valid rows with collision-safe IDs',
    refuel.context.state.refuels.length === 2 &&
    refuel.context.state.refuels.every(r => r.vehicleId === 'v1' && r.id.startsWith('csv')) &&
    JSON.parse(refuel.context.stateRaw()).refuels.length === 2);
  check('CSV refuel import updates odometer and closes only after successful commit',
    refuel.context.state.vehicles[0].odometer === 1300 &&
    refuel.events.closed === 1 && refuel.events.toasts.some(x => x.includes('2 kayıt içe aktarıldı')));

  const failed = createCsvHarness({ rows, failWrite: true });
  const before = failed.context.stateRaw();
  failed.context.doImport();
  check('failed CSV import restores state and leaves import dialog open',
    failed.context.state.refuels.length === 0 &&
    failed.context.state.vehicles[0].odometer === 1000 &&
    failed.context.stateRaw() === before &&
    failed.events.closed === 0 &&
    !failed.events.toasts.some(x => x.includes('kayıt içe aktarıldı')));

  const duplicateState = {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 1200, tankCapacity: 50, fuelType: 'Benzin' }],
    refuels: [{ id: 'r1', vehicleId: 'v1', date: rows[0].date, time: rows[0].time,
      odometer: rows[0].odometer, liters: rows[0].liters, totalCost: rows[0].totalCost }],
    expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
  };
  const duplicate = createCsvHarness({ rows: [rows[0]], state: duplicateState });
  duplicate.context.doImport();
  check('CSV import keeps duplicate detection and does not create a duplicate refuel',
    duplicate.context.state.refuels.length === 1 &&
    duplicate.events.toasts.some(x => x.includes('0 kayıt içe aktarıldı') && x.includes('1 atlandı')));

  const expenseRows = [
    { category: 'Bakım', amount: 250, date: '2026-12-14', note: 'Filtre' }
  ];
  const expense = createCsvHarness({ kind: 'expense', rows: expenseRows });
  expense.context.doImport();
  check('CSV expense import persists expense rows without changing vehicle odometer',
    expense.context.state.expenses.length === 1 &&
    expense.context.state.expenses[0].amount === 250 &&
    expense.context.state.vehicles[0].odometer === 1000);

  return checks;
}
