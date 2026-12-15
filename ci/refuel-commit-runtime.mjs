import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractFunction(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('Production function boundaries were not found.');
  return source.slice(start, end);
}

function createRefuelHarness(options = {}) {
  const events = { toasts: [], diagnostics: [], deletedPhotos: [], revokedPhotos: [], rendered: 0, closed: 0, guards: 0 };
  let raw = null;
  let failWrite = !!options.failWrite;
  const context = {
    window: {},
    document: {
      getElementById(id) {
        const values = {
          'edit-refuel-id': { value: options.editId || '' },
          'refuel-total': { value: '1200' },
          'refuel-weather-cond': { value: 'Güneşli' },
          'refuel-weather-temp': { value: '19' },
          'refuel-type': { value: 'Benzin' },
          'refuel-date': { value: '2026-12-14' },
          'refuel-time': { value: '10:30' },
          'refuel-full': { checked: true },
          'refuel-note': { value: 'Test notu' }
        };
        return values[id] || null;
      }
    },
    state: options.state || {
      activeVehicleId: 'v1',
      vehicles: [{ id: 'v1', name: 'Test araç', odometer: 1000, tankCapacity: 50 }],
      refuels: [], expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
    },
    guardBypass: false,
    openTimelineMenuId: 'timeline-menu',
    confirm() { return options.confirm !== false; },
    collectIdbPhotoIds(records) { return records.flatMap(r => Array.isArray(r.photos) ? r.photos.filter(p => typeof p === 'string' && p.startsWith('idb:')).map(p => p.slice(4)) : []); },
    currentRefuelPhotos: options.currentPhotos || [],
    selectedStationName: 'Test istasyon',
    selectedStationMeta: null,
    sessionAddedPhotoIds: { clear() {} },
    getActiveVehicle() { return context.state.vehicles.find(v => v.id === context.state.activeVehicleId); },
    readDistInput() { return 1100; },
    readVolInput(id) { return id === 'refuel-tank-capacity' ? 55 : 20; },
    readPriceInput() { return 60; },
    guardsEnabled() { return !!options.guardWarnings; },
    openGuardModal() { events.guards++; },
    compareRefuelsDesc(a, b) { return String(b.date || '').localeCompare(String(a.date || '')); },
    isIdbRef(value) { return typeof value === 'string' && value.startsWith('idb:'); },
    refToId(value) { return String(value).slice(4); },
    revokePhotoUrl(id) { events.revokedPhotos.push(id); },
    idbDeletePhotos(ids) { events.deletedPhotos.push(...ids); return Promise.resolve(); },
    closeRefuelModal() { events.closed++; },
    renderAll() { events.rendered++; },
    showToast(message) { events.toasts.push(message); },
    showRefuelSaveDiagnostic(stage, name, message) { events.diagnostics.push({ stage, name, message }); },
    console: { error() {}, warn() {} },
    localStorage: {
      getItem() { return raw; },
      setItem(_key, value) { if (failWrite) throw new Error('quota exceeded'); raw = value; },
      removeItem() { raw = null; }
    }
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
      if (failWrite) throw new Error('QuotaExceededError: quota exceeded');
      raw = JSON.stringify(context.state);
      return true;
    },
    captureContext: () => ({ recoveryRequired: !!context.dataRecoveryRequired }),
    restoreContext: value => { context.dataRecoveryRequired = value.recoveryRequired; },
    onRollbackFailure: () => { context.dataRecoveryRequired = true; }
  });
  context.window.YakitDataSafety = context.window.YakitDataSafety;
  context.stateRaw = () => raw;
  context.setWriteFailure = value => { failWrite = value; };

  return { context, events };
}

export function runRefuelCommitChecks() {
  const checks = [];
  const check = (name, passed, detail = '') => checks.push({ name: name + (!passed && detail ? ' — ' + detail : ''), passed: !!passed });
  const html = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const productionFunction = extractFunction(html, '    function saveRefuel() {', '    function calculateTrip() {');

  const add = createRefuelHarness();
  runInNewContext(productionFunction, add.context, { timeout: 3000 });
  add.context.saveRefuel();
  check('production saveRefuel creates a new record through the shared commit helper',
    add.context.state.refuels.length === 1 && add.context.state.refuels[0].id.startsWith('r') &&
    JSON.parse(add.context.stateRaw()).refuels.length === 1, JSON.stringify({ diagnostics: add.events.diagnostics, toasts: add.events.toasts, state: add.context.state }));
  check('new refuel updates vehicle odometer and tank capacity in the same commit',
    add.context.state.vehicles[0].odometer === 1100 && add.context.state.vehicles[0].tankCapacity === 55, JSON.stringify({ diagnostics: add.events.diagnostics, state: add.context.state }));
  check('successful refuel commit closes modal, renders and shows success once',
    add.events.closed === 1 && add.events.rendered === 1 &&
    add.events.toasts.filter(x => x === 'Yeni yakıt dolumu eklendi').length === 1, JSON.stringify({ diagnostics: add.events.diagnostics, toasts: add.events.toasts }));

  const editState = {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 1300, tankCapacity: 50 }],
    refuels: [
      { id: 'r1', vehicleId: 'v1', odometer: 1000, liters: 10, totalCost: 500, photos: ['idb:photo1'], legacyField: 'preserve-me' },
      { id: 'r2', vehicleId: 'v1', odometer: 1200, liters: 15, totalCost: 750, photos: [] }
    ],
    expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
  };
  const edit = createRefuelHarness({ state: editState, editId: 'r1', currentPhotos: [] });
  runInNewContext(productionFunction, edit.context, { timeout: 3000 });
  edit.context.saveRefuel();
  const edited = edit.context.state.refuels.find(r => r.id === 'r1');
  check('production saveRefuel edits the existing record without creating a duplicate',
    edit.context.state.refuels.length === 2 && edited.liters === 20 && edited.totalCost === 1200);
  check('refuel edit preserves unknown legacy fields and recomputes vehicle odometer',
    edited.legacyField === 'preserve-me' && edit.context.state.vehicles[0].odometer === 1200);
  check('removed IndexedDB photos are deleted only after a successful commit',
    edit.events.deletedPhotos.includes('photo1') && edit.events.revokedPhotos.includes('photo1'));

  const missingEdit = createRefuelHarness({ editId: 'missing-record' });
  const beforeMissingEdit = missingEdit.context.stateRaw();
  runInNewContext(productionFunction, missingEdit.context, { timeout: 3000 });
  missingEdit.context.saveRefuel();
  check('refuel edit rejects a record that disappeared while the editor was open',
    missingEdit.context.stateRaw() === beforeMissingEdit &&
    missingEdit.context.state.refuels.length === 0 &&
    missingEdit.events.closed === 0 &&
    missingEdit.events.diagnostics.length === 1);

  const failed = createRefuelHarness({ failWrite: true });
  const before = failed.context.stateRaw();
  runInNewContext(productionFunction, failed.context, { timeout: 3000 });
  failed.context.saveRefuel();
  check('failed refuel persistence restores the previous in-memory state',
    failed.context.state.refuels.length === 0 && failed.context.stateRaw() === before);
  check('failed refuel persistence does not close modal or show success',
    failed.events.closed === 0 && failed.events.rendered === 0 &&
    !failed.events.toasts.some(x => x === 'Yeni yakıt dolumu eklendi') &&
    failed.events.diagnostics.length === 1 && failed.events.diagnostics[0].message.includes('QuotaExceededError'));

  const guarded = createRefuelHarness({ guardWarnings: true });
  guarded.context.window.YakitGuards = { check: () => [{ message: 'duplicate' }] };
  guarded.context.guardsEnabled = () => true;
  runInNewContext(productionFunction, guarded.context, { timeout: 3000 });
  guarded.context.saveRefuel();
  check('existing guard warning still blocks the save until user confirmation',
    guarded.events.guards === 1 && guarded.context.state.refuels.length === 0 &&
    guarded.events.closed === 0);

  const invalid = createRefuelHarness();
  invalid.context.readVolInput = () => 0;
  runInNewContext(productionFunction, invalid.context, { timeout: 3000 });
  invalid.context.saveRefuel();
  check('invalid litre input is rejected without changing or persisting state',
    invalid.context.state.refuels.length === 0 && JSON.parse(invalid.context.stateRaw()).refuels.length === 0);

  const deleteState = {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 1200, tankCapacity: 50 }],
    refuels: [
      { id: 'r1', vehicleId: 'v1', odometer: 1200, liters: 20, totalCost: 1200, photos: ['idb:photo1'] },
      { id: 'r2', vehicleId: 'v1', odometer: 1100, liters: 15, totalCost: 900, photos: [] }
    ],
    expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
  };
  const deleteSource = extractFunction(readFileSync(new URL('../app-refuel.js', import.meta.url), 'utf8'), '    function deleteRefuelRecord(id) {', '    function openEditRefuelModal(id) {');
  const deletion = createRefuelHarness({ state: deleteState });
  runInNewContext(deleteSource, deletion.context, { timeout: 3000 });
  deletion.context.deleteRefuelRecord('r1');
  check('refuel deletion commits record removal and recalculates vehicle odometer',
    deletion.context.state.refuels.length === 1 && deletion.context.state.refuels[0].id === 'r2' &&
    deletion.context.state.vehicles[0].odometer === 1100 &&
    JSON.parse(deletion.context.stateRaw()).refuels.length === 1);
  check('deleted refuel photos are cleaned only after the record commit',
    deletion.events.deletedPhotos.includes('photo1') && deletion.events.revokedPhotos.includes('photo1') &&
    deletion.events.toasts.includes('Kayıt silindi'));

  const failedDelete = createRefuelHarness({ state: deleteState, failWrite: true });
  const beforeDelete = failedDelete.context.stateRaw();
  runInNewContext(deleteSource, failedDelete.context, { timeout: 3000 });
  failedDelete.context.deleteRefuelRecord('r1');
  check('failed refuel deletion restores the record and vehicle state',
    failedDelete.context.state.refuels.length === 2 && failedDelete.context.stateRaw() === beforeDelete);
  check('failed refuel deletion leaves associated photos untouched',
    failedDelete.events.deletedPhotos.length === 0 && failedDelete.events.revokedPhotos.length === 0 &&
    failedDelete.events.rendered === 0 && !failedDelete.events.toasts.includes('Kayıt silindi'));

  const cancelledDelete = createRefuelHarness({ state: deleteState, confirm: false });
  runInNewContext(deleteSource, cancelledDelete.context, { timeout: 3000 });
  cancelledDelete.context.deleteRefuelRecord('r1');
  check('cancelled refuel deletion leaves records and timeline menu unchanged',
    cancelledDelete.context.state.refuels.length === 2 &&
    cancelledDelete.context.openTimelineMenuId === 'timeline-menu' &&
    cancelledDelete.events.deletedPhotos.length === 0);

  return checks;
}
