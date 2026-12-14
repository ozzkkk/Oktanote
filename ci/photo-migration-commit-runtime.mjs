import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function createPhotoMigrationHarness(options = {}) {
  const events = { toasts: [], idb: new Map(), deleted: [] };
  let idCounter = 0;
  let raw = null;
  const state = options.state || {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 1000, tankCapacity: 50 }],
    refuels: [
      { id: 'r1', vehicleId: 'v1', odometer: 1000, liters: 10, totalCost: 500, photos: ['data:image/jpeg;base64,AAAA'] },
      { id: 'r2', vehicleId: 'v1', odometer: 1100, liters: 12, totalCost: 600, photos: ['data:image/jpeg;base64,BBBB'] }
    ],
    expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
  };
  const context = {
    window: {},
    state,
    IDB_PREFIX: 'idb:',
    dataUrlToBlob(value) { return new Blob([value], { type: 'image/jpeg' }); },
    newPhotoId() { idCounter++; return 'photo-migrated-' + idCounter; },
    idbPutPhoto: async (id, blob) => {
      if (options.failSecondPut && id === 'photo-migrated-2') throw new Error('IndexedDB write failed');
      events.idb.set(id, blob);
      if (options.changeDuringPut && id === 'photo-migrated-1') {
        context.state.refuels[0].photos[0] = 'data:image/jpeg;base64,CHANGED';
      }
    },
    idbDeletePhotos: async ids => {
      ids.forEach(id => { events.deleted.push(id); events.idb.delete(id); });
    },
    showToast(message) { events.toasts.push(message); },
    console: { error() {}, warn() {} }
  };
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
      if (options.failWrite) return false;
      raw = JSON.stringify(context.state);
      return true;
    }
  });
  context.stateCommit = commit;
  context.stateRaw = () => raw;
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const start = html.indexOf('    async function migratePhotosToIndexedDb() {');
  const end = html.indexOf('    // Hiçbir kaydın referans vermediği fotoğrafları temizle', start);
  if (start < 0 || end < 0) throw new Error('Photo migration production function not found');
  runInNewContext(html.slice(start, end), context, { timeout: 3000 });
  return { context, events };
}

export async function runPhotoMigrationCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const success = createPhotoMigrationHarness();
  const migrated = await success.context.migratePhotosToIndexedDb();
  check('photo migration commits IDB references only after all selected blobs are stored',
    migrated === 2 &&
    success.context.state.refuels.every(r => r.photos[0].startsWith('idb:')) &&
    JSON.parse(success.context.stateRaw()).refuels.every(r => r.photos[0].startsWith('idb:')) &&
    success.events.idb.size === 2 &&
    success.events.toasts.includes('2 fotoğraf IndexedDB\'ye taşındı ✓'));

  const failed = createPhotoMigrationHarness({ failWrite: true });
  const before = failed.context.stateRaw();
  const failedCount = await failed.context.migratePhotosToIndexedDb();
  check('failed photo-reference persistence restores base64 references and removes staged IDB blobs',
    failedCount === 0 &&
    failed.context.state.refuels.every(r => r.photos[0].startsWith('data:')) &&
    failed.context.stateRaw() === before &&
    failed.events.idb.size === 0 &&
    failed.events.toasts.some(x => x.includes('eski fotoğraflar korundu')));

  const partial = createPhotoMigrationHarness({ failSecondPut: true });
  const partialCount = await partial.context.migratePhotosToIndexedDb();
  check('one failed IndexedDB write does not block independent successful photo migrations',
    partialCount === 1 &&
    partial.context.state.refuels[0].photos[0].startsWith('idb:') &&
    partial.context.state.refuels[1].photos[0].startsWith('data:') &&
    partial.events.idb.size === 1);

  const changed = createPhotoMigrationHarness({ changeDuringPut: true });
  const changedCount = await changed.context.migratePhotosToIndexedDb();
  check('photo changed while IndexedDB write was pending is not overwritten by stale migration',
    changedCount === 1 &&
    changed.context.state.refuels[0].photos[0] === 'data:image/jpeg;base64,CHANGED' &&
    changed.context.state.refuels[1].photos[0].startsWith('idb:') &&
    changed.events.deleted.includes('photo-migrated-1'));

  return checks;
}
