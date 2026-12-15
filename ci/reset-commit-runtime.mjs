import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function createResetHarness(options = {}) {
  const events = { toasts: [], revoked: [], idbClears: 0, settingsResets: 0, langResets: 0, rendered: 0, drawerClosed: 0 };
  const STORAGE_KEY = 'yakit_takip_data_v1';
  const originalState = options.state || {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Araç 1', odometer: 1000, tankCapacity: 50, fuelType: 'Benzin' }],
    refuels: [{ id: 'r1', vehicleId: 'v1', odometer: 1000, liters: 20, totalCost: 1000, photos: ['idb:photo1'] }],
    expenses: [{ id: 'e1', vehicleId: 'v1', amount: 100 }],
    trips: [], reminders: [], budgets: { v1: 500 }, recurring: []
  };
  const DATA_RECOVERY_LOCK_KEY = 'yakitTakipDataRecoveryLock';
  const storage = new Map([[STORAGE_KEY, options.recoveryRequired ? '{broken' : JSON.stringify(originalState)], ['recentStations', 'cached'], ['photonBase', 'cached']]);
  if (options.recoveryRequired) storage.set(DATA_RECOVERY_LOCK_KEY, JSON.stringify({ active: true, reason: 'invalid old data' }));
  let failWrite = !!options.failWrite;
  const context = {
    window: {
      YakitSettings: { resetAllData() { events.settingsResets++; return options.failSettingsReset ? Promise.reject(new Error('settings save failed; backups preserved')) : Promise.resolve(true); } },
      YakitI18n: { setLang(lang, opts) { if (lang === 'tr' && opts.force) events.langResets++; } }
    },
    STORAGE_KEY,
    resetInProgress: false,
    document: { getElementById() { return null; } },
    alert() {},
    DATA_RECOVERY_LOCK_KEY,
    clearDataRecoveryLock() { storage.delete(DATA_RECOVERY_LOCK_KEY); },
    RECENT_STATIONS_KEY: 'recentStations',
    PHOTON_BASE_KEY: 'photonBase',
    state: JSON.parse(JSON.stringify(originalState)),
    dataRecoveryRequired: !!options.recoveryRequired,
    dataRecoveryRaw: options.recoveryRequired ? '{broken' : null,
    dataRecoveryReason: options.recoveryRequired ? 'invalid old data' : '',
    lastSaveStateError: '',
    recentStations: ['cached station'],
    photoUrlCache: new Map([['photo-url-1', 'blob:photo1']]),
    sessionAddedPhotoIds: new Set(['photo-session']),
    confirm: () => options.confirm !== false,
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) {
        if (failWrite && key === STORAGE_KEY) throw new Error('QuotaExceededError: quota exceeded');
        storage.set(key, value);
      },
      removeItem(key) { storage.delete(key); }
    },
    URL: { revokeObjectURL() {} },
    revokePhotoUrl(id) { events.revoked.push(id); context.photoUrlCache.delete(id); },
    idbClearPhotos() { events.idbClears++; return Promise.resolve(); },
    renderAll() { events.rendered++; },
    toggleDrawer(open) { if (open === false) events.drawerClosed++; },
    showToast(message) { events.toasts.push(message); },
    console: { error() {}, warn() {} }
  };
  runInNewContext(readFileSync(new URL('../data-safety.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  const commit = context.window.YakitStateCommit.create({
    getState: () => context.state,
    setState: next => { context.state = next; },
    readPersisted: () => context.localStorage.getItem(STORAGE_KEY),
    restorePersisted: value => {
      if (value == null) context.localStorage.removeItem(STORAGE_KEY);
      else context.localStorage.setItem(STORAGE_KEY, value);
    },
    validateState: value => context.window.YakitDataSafety.inspect(JSON.stringify(value)),
    persist: () => {
      if (context.dataRecoveryRequired) throw new Error('recovery lock');
      context.localStorage.setItem(STORAGE_KEY, JSON.stringify(context.state));
      return true;
    },
    captureContext: () => ({
      dataRecoveryRequired: context.dataRecoveryRequired,
      dataRecoveryRaw: context.dataRecoveryRaw,
      dataRecoveryReason: context.dataRecoveryReason,
      lastSaveStateError: context.lastSaveStateError,
      recoveryLockRaw: context.localStorage.getItem(DATA_RECOVERY_LOCK_KEY)
    }),
    restoreContext: value => {
      context.dataRecoveryRequired = value.dataRecoveryRequired;
      context.dataRecoveryRaw = value.dataRecoveryRaw;
      context.dataRecoveryReason = value.dataRecoveryReason;
      context.lastSaveStateError = value.lastSaveStateError;
      if (value.recoveryLockRaw == null) context.localStorage.removeItem(DATA_RECOVERY_LOCK_KEY);
      else context.localStorage.setItem(DATA_RECOVERY_LOCK_KEY, value.recoveryLockRaw);
    },
    onRollbackFailure: error => {
      context.dataRecoveryRequired = true;
      context.dataRecoveryRaw = context.localStorage.getItem(STORAGE_KEY);
      context.dataRecoveryReason = 'rollback failed: ' + error.message;
    }
  });
  context.stateCommit = commit;
  context.storageRaw = () => context.localStorage.getItem(STORAGE_KEY);
  context.setWriteFailure = value => { failWrite = value; };
  const html = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const start = html.indexOf('    async function resetDemoData() {');
  const end = html.indexOf('    function showDataRecoveryNotice() {', start);
  if (start < 0 || end < 0) throw new Error('resetDemoData source not found');
  runInNewContext(html.slice(start, end), context, { timeout: 3000 });
  return { context, events };
}

export async function runResetCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const success = createResetHarness();
  await success.context.resetDemoData();
  await new Promise(resolve => setTimeout(resolve, 0));
  check('resetDemoData commits the stable empty vehicle before reporting success',
    success.context.state.vehicles.length === 1 &&
    success.context.state.vehicles[0].id === 'v-oktanote-empty-default' &&
    success.context.state.refuels.length === 0 &&
    JSON.parse(success.context.storageRaw()).vehicles[0].id === 'v-oktanote-empty-default');
  check('successful full reset reports completion after asynchronous cleanup',
    success.events.toasts.includes('Tüm kayıtlar silindi; boş araçla başlandı'));

  check('reset cleanup runs only after durable state replacement',
    success.events.revoked.includes('photo-url-1') &&
    success.events.idbClears === 1 &&
    success.events.settingsResets === 1 &&
    success.events.langResets === 1 &&
    success.events.rendered === 1 &&
    success.events.drawerClosed === 1 &&
    success.context.sessionAddedPhotoIds.size === 0);

  const failed = createResetHarness({ failWrite: true });
  const before = failed.context.storageRaw();
  await failed.context.resetDemoData();
  check('failed reset persistence restores all previous records and raw storage',
    failed.context.state.refuels.length === 1 &&
    failed.context.state.vehicles[0].id === 'v1' &&
    failed.context.storageRaw() === before);
  check('failed reset does not delete photos, settings, backups or show success',
    failed.events.revoked.length === 0 &&
    failed.events.idbClears === 0 &&
    failed.events.settingsResets === 0 &&
    failed.events.rendered === 0 &&
    !failed.events.toasts.includes('Tüm kayıtlar silindi; boş araçla başlandı'));

  const recovery = createResetHarness({ recoveryRequired: true });
  await recovery.context.resetDemoData();
  await new Promise(resolve => setTimeout(resolve, 0));
  check('confirmed full reset can recover from a previous local recovery lock',
    recovery.context.dataRecoveryRequired === false &&
    recovery.context.state.vehicles[0].id === 'v-oktanote-empty-default');

  const failedRecovery = createResetHarness({ recoveryRequired: true, failWrite: true });
  await failedRecovery.context.resetDemoData();
  check('failed reset while recovery-locked restores the original recovery protection',
    failedRecovery.context.dataRecoveryRequired === true &&
    failedRecovery.context.dataRecoveryReason === 'invalid old data' &&
    failedRecovery.context.state.vehicles[0].id === 'v1');

  const partialCleanup = createResetHarness({ failSettingsReset: true });
  await partialCleanup.context.resetDemoData();
  await new Promise(resolve => setTimeout(resolve, 0));
  check('full reset reports settings/backup cleanup failure instead of showing an unqualified success',
    partialCleanup.events.idbClears === 1 &&
    partialCleanup.events.toasts.some(x => x.includes('Ayarlar veya uygulama içi yedekler')) &&
    !partialCleanup.events.toasts.includes('Tüm kayıtlar silindi; boş araçla başlandı'));

  const cancelled = createResetHarness({ confirm: false });
  const beforeCancel = cancelled.context.storageRaw();
  await cancelled.context.resetDemoData();
  check('cancelled full reset leaves all state and side effects untouched',
    cancelled.context.storageRaw() === beforeCancel &&
    cancelled.context.state.refuels.length === 1 &&
    cancelled.events.idbClears === 0 &&
    cancelled.events.settingsResets === 0);

  return checks;
}
