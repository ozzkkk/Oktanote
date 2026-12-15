import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('Production source boundaries were not found: ' + startMarker);
  return source.slice(start, end);
}

function createReplaceHarness(options = {}) {
  const events = { rendered: 0, revoked: [], recovery: [] };
  const storage = { raw: options.raw === undefined ? null : options.raw };
  let failWrite = !!options.failWrite;
  let mismatchOnce = !!options.mismatchOnce;
  let wroteSinceMismatch = false;
  const defaultState = {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Default', odometer: 0, tankCapacity: 50, fuelType: 'Benzin' }],
    refuels: [], expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
  };
  const context = {
    window: {},
    STORAGE_KEY: 'yakit_takip_data_v1',
    defaultState,
    state: options.state || JSON.parse(JSON.stringify(defaultState)),
    dataRecoveryRequired: !!options.recoveryRequired,
    dataRecoveryRaw: options.recoveryRequired ? storage.raw : null,
    dataRecoveryReason: options.recoveryRequired ? 'invalid previous state' : '',
    lastSaveStateError: '',
    clearDataRecoveryLock() {},
    sessionAddedPhotoIds: new Set(['session-photo']),
    photoUrlCache: new Map([['cached-photo', 'blob:cached-photo']]),
    revokePhotoUrl(id) { events.revoked.push(id); },
    renderAll() { events.rendered++; },
    console: { error() {}, warn() {} },
    localStorage: {
      getItem() { return storage.raw; },
      setItem(_key, value) {
        if (failWrite) throw new Error('QuotaExceededError: quota exceeded');
        storage.raw = value;
        wroteSinceMismatch = true;
      },
      removeItem() { storage.raw = null; }
    }
  };
  runInNewContext(readFileSync(new URL('../data-safety.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  const normalizeSource = extractBetween(
    readFileSync(new URL('../app.js', import.meta.url), 'utf8'),
    '    function normalizeStateData(parsed) {',
    '    function markDataRecoveryRequired(reason) {'
  );
  runInNewContext(normalizeSource, context, { timeout: 3000 });

  const stateCommit = context.window.YakitStateCommit.create({
    getState: () => context.state,
    setState: next => { context.state = next; },
    readPersisted: () => {
      if (mismatchOnce && wroteSinceMismatch) {
        mismatchOnce = false;
        return String(storage.raw) + ' ';
      }
      return storage.raw;
    },
    restorePersisted: value => { storage.raw = value; },
    validateState: value => context.window.YakitDataSafety.inspect(JSON.stringify(value)),
    persist: () => {
      context.lastSaveStateError = '';
      if (context.dataRecoveryRequired) {
        context.lastSaveStateError = 'recovery lock';
        throw new Error(context.lastSaveStateError);
      }
      try {
        context.localStorage.setItem(context.STORAGE_KEY, JSON.stringify(context.state));
        return true;
      } catch (error) {
        context.lastSaveStateError = error.name + ': ' + error.message;
        throw new Error(context.lastSaveStateError);
      }
    },
    captureContext: () => ({
      dataRecoveryRequired: context.dataRecoveryRequired,
      dataRecoveryRaw: context.dataRecoveryRaw,
      dataRecoveryReason: context.dataRecoveryReason,
      lastSaveStateError: context.lastSaveStateError
    }),
    restoreContext: snapshot => {
      context.dataRecoveryRequired = snapshot.dataRecoveryRequired;
      context.dataRecoveryRaw = snapshot.dataRecoveryRaw;
      context.dataRecoveryReason = snapshot.dataRecoveryReason;
      context.lastSaveStateError = snapshot.lastSaveStateError;
    },
    onRollbackFailure: error => {
      context.dataRecoveryRequired = true;
      context.dataRecoveryRaw = storage.raw;
      context.dataRecoveryReason = 'rollback failed: ' + error.message;
      events.recovery.push(context.dataRecoveryReason);
    }
  });
  context.stateCommit = stateCommit;
  context.storageRaw = () => storage.raw;
  context.setWriteFailure = value => { failWrite = value; };
  context.setMismatchOnce = value => { mismatchOnce = value; wroteSinceMismatch = false; };

  const html = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const replaceProperty = extractBetween(html, '        replaceState: (next) => {', '        getAllPhotos: async () => {')
    .replace(/,\s*$/, '');
  const api = runInNewContext('({' + replaceProperty + '})', context, { timeout: 3000 });
  return { context, events, replaceState: api.replaceState };
}

function validIncomingState() {
  return {
    activeVehicleId: 'v2',
    vehicles: [{ id: 'v2', name: 'Yeni araç', odometer: '12345', tankCapacity: '55', fuelType: 'Dizel' }],
    refuels: [{ id: 'r2', vehicleId: 'v2', odometer: '12300', liters: '35.5', totalCost: '1800', pricePerLiter: '50.7', photos: [] }],
    expenses: [{ id: 'e2', vehicleId: 'v2', amount: '250', category: 'Bakım' }],
    trips: [{ id: 't2', vehicleId: 'v2', distance: '125' }],
    reminders: [], budgets: { v2: 2000 }, recurring: []
  };
}

export function runReplaceStateChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const success = createReplaceHarness();
  const result = success.replaceState(validIncomingState());
  check('replaceState commits a validated replacement and normalized numeric fields',
    result === true && success.context.state.vehicles[0].odometer === 12345 &&
    success.context.state.refuels[0].liters === 35.5 &&
    success.context.state.expenses[0].amount === 250 &&
    JSON.parse(success.context.storageRaw()).activeVehicleId === 'v2');
  check('successful replaceState clears session photo references, revokes cached URLs and renders',
    success.context.sessionAddedPhotoIds.size === 0 &&
    success.events.revoked.includes('cached-photo') && success.events.rendered === 1);

  const failed = createReplaceHarness({ failWrite: true });
  const before = failed.context.storageRaw();
  let failedAsExpected = false;
  try { failed.replaceState(validIncomingState()); } catch (_) { failedAsExpected = true; }
  check('failed replaceState restores the old state and raw storage',
    failedAsExpected && failed.context.state.vehicles[0].id === 'v1' &&
    failed.context.storageRaw() === before && failed.events.rendered === 0);
  check('failed replaceState does not clear photo caches before durable commit',
    failed.context.sessionAddedPhotoIds.has('session-photo') &&
    failed.context.photoUrlCache.has('cached-photo') && failed.events.revoked.length === 0);

  const recovery = createReplaceHarness({ recoveryRequired: true, raw: '{broken' });
  const restored = recovery.replaceState(validIncomingState());
  check('valid replaceState can safely clear an existing recovery lock',
    restored === true && recovery.context.dataRecoveryRequired === false &&
    recovery.context.dataRecoveryRaw === null && recovery.context.state.activeVehicleId === 'v2');

  const failedRecovery = createReplaceHarness({ recoveryRequired: true, raw: '{broken', failWrite: true });
  let recoveryFailedAsExpected = false;
  try { failedRecovery.replaceState(validIncomingState()); } catch (_) { recoveryFailedAsExpected = true; }
  check('failed recovery restore reinstates the original recovery lock and raw data',
    recoveryFailedAsExpected && failedRecovery.context.dataRecoveryRequired === true &&
    failedRecovery.context.dataRecoveryReason === 'invalid previous state' &&
    failedRecovery.context.storageRaw() === '{broken');

  const mismatch = createReplaceHarness({ mismatchOnce: true });
  let mismatchFailedAsExpected = false;
  try { mismatch.replaceState(validIncomingState()); } catch (_) { mismatchFailedAsExpected = true; }
  check('replaceState detects read-back mismatch and rolls back before photo cleanup',
    mismatchFailedAsExpected && mismatch.context.state.activeVehicleId === 'v1' &&
    mismatch.events.revoked.length === 0 && mismatch.events.rendered === 0);

  const invalid = createReplaceHarness();
  let invalidFailedAsExpected = false;
  try { invalid.replaceState({ vehicles: [], refuels: {} }); } catch (_) { invalidFailedAsExpected = true; }
  check('replaceState rejects invalid incoming data without changing the previous state',
    invalidFailedAsExpected && invalid.context.state.activeVehicleId === 'v1' &&
    invalid.context.storageRaw() === null);

  return checks;
}
