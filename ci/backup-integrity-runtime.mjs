// Runtime checks for backup creation, legacy compatibility and restore rollback.
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../settings.js', import.meta.url), 'utf8');
let storage = null;
let failSettingsWrites = 0;
const context = {
  window: {},
  localStorage: {
    getItem: () => storage,
    setItem: (_key, value) => { if (failSettingsWrites > 0) { failSettingsWrites--; throw new Error('synthetic settings write failure'); } storage = value; },
    removeItem: () => { storage = null; }
  },
  console: { warn() {}, error() {}, log() {} },
  Date, Intl, Blob, URL, TextEncoder, TextDecoder, atob, btoa,
  crypto: webcrypto, setTimeout, clearTimeout, navigator: {}
};
context.window.crypto = webcrypto;
context.FileReader = class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then(buffer => {
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + btoa(binary);
      this.onload?.();
    }).catch(error => { this.error = error; this.onerror?.(); });
  }
};
runInNewContext(source, context, { timeout: 3000 });
const api = context.window.YakitSettings;
const checks = [];
const check = (name, passed) => checks.push({ name, passed: !!passed });
const baseState = {
  vehicles: [{ id: 'v1', name: 'Test vehicle' }], activeVehicleId: 'v1',
  refuels: [], expenses: [], trips: [], reminders: [], recurring: [], budgets: {}
};
const validBackup = version => ({
  format: 'yakit-takip-backup', version,
  state: JSON.parse(JSON.stringify(baseState)), photos: {}
});

// All supported historical schema versions remain readable.
for (let version = 1; version <= 7; version++) {
  check('legacy backup schema version ' + version + ' remains accepted',
    api.validateBackup(validBackup(version)) === null);
}
check('backup without an explicit version remains accepted',
  api.validateBackup({ format: 'yakit-takip-backup', state: baseState, photos: {} }) === null);

// Empty idb: references are invalid even if a malicious backup supplies an empty key.
const emptyPhotoRef = validBackup(7);
emptyPhotoRef.state.refuels = [{ id: 'r1', photos: ['idb:'] }];
emptyPhotoRef.photos[''] = 'data:image/png;base64,AQ==';
check('backup rejects empty IndexedDB photo IDs', !!api.validateBackup(emptyPhotoRef));

const expensePhotoRef = validBackup(7);
expensePhotoRef.state.expenses = [{ id: 'e-photo', photos: ['idb:expense-1'] }];
check('backup rejects missing expense photos', !!api.validateBackup(expensePhotoRef));
expensePhotoRef.photos['expense-1'] = 'data:image/png;base64,AQ==';
check('backup accepts an expense photo when its data is present', api.validateBackup(expensePhotoRef) === null);

const vehiclePhotoRef = validBackup(7);
vehiclePhotoRef.state.vehicles[0].profilePhoto = 'idb:vehicle-picture';
check('backup rejects a missing vehicle profile photo', !!api.validateBackup(vehiclePhotoRef));
vehiclePhotoRef.photos['vehicle-picture'] = 'data:image/png;base64,AQ==';
check('backup retains vehicle profile photo references', api.validateBackup(vehiclePhotoRef) === null);

// Build a real backup using the production builder and a deterministic fake photo store.
let photoInitFinished = false;
const photoBlob = new Blob(['synthetic-photo-bytes'], { type: 'image/jpeg' });
context.window.YakitApp = {
  waitForPhotoInit: async () => { photoInitFinished = true; },
  getState: () => {
    if (!photoInitFinished) throw new Error('photo initialization was not awaited');
    return { ...baseState, refuels: [{ id: 'r-photo', photos: ['idb:photo-1'] }] };
  },
  getAllPhotos: async () => [{ id: 'photo-1', blob: photoBlob }]
};
const photoBackup = await api.buildBackup();
check('backup waits for photo initialization before reading state', photoInitFinished);
check('backup embeds the photo referenced by a record', photoBackup.photoCount === 1 && !!photoBackup.photos['photo-1']);
check('backup containing its referenced photo passes validation', api.validateBackup(photoBackup) === null);

context.window.YakitApp.getAllPhotos = async () => [];
const incompleteBackup = await api.buildBackup();
check('backup builder flags a missing referenced photo', !!incompleteBackup.photoWarning);
check('incomplete photo backup is rejected by schema validation', !!api.validateBackup(incompleteBackup));
let localBackupRejected = false;
try { await api.createLocalBackup('manual'); } catch (error) { localBackupRejected = /fotoğraf|yedek/i.test(error.message); }
check('local snapshot creation fails closed when a referenced photo is missing', localBackupRejected);
await api.maybeAutoBackup(true);
const autoStatus = api.getAutoBackupStatus();
check('failed automatic backup is recorded as failed, not successful', !!autoStatus && autoStatus.ok === false && !!autoStatus.error);

// Restore failure must roll back the in-memory state through the production restore path.
let liveState = JSON.parse(JSON.stringify(baseState));
let replaceCalls = 0;
context.window.YakitApp = {
  waitForPhotoInit: async () => {},
  getState: () => liveState,
  replaceState: next => {
    replaceCalls++;
    liveState = JSON.parse(JSON.stringify(next));
    if (replaceCalls === 1) throw new Error('synthetic restore write failure');
  }
};
const incoming = validBackup(7);
incoming.state.refuels = [{ id: 'incoming-r1' }];
let restoreFailed = false;
try { await api.restoreBackup(incoming, { photos: false, safety: false }); }
catch (_) { restoreFailed = true; }
check('failed restore reports an error', restoreFailed);
check('failed restore restores the original local state', liveState.refuels.length === 0 && liveState.vehicles[0].id === 'v1');

// Concurrent restore attempts are rejected while the first restore is waiting for photo init.
let releaseInit;
const initGate = new Promise(resolve => { releaseInit = resolve; });
context.window.YakitApp.waitForPhotoInit = () => initGate;
context.window.YakitApp.replaceState = next => { liveState = JSON.parse(JSON.stringify(next)); };
const firstRestore = api.restoreBackup(validBackup(7), { photos: false, safety: false });
await Promise.resolve();
let concurrentRejected = false;
try { await api.restoreBackup(validBackup(7), { photos: false, safety: false }); }
catch (error) { concurrentRejected = /zaten devam/i.test(error.message); }
releaseInit();
await firstRestore;
check('concurrent restore is rejected while another restore is active', concurrentRejected);


// An empty or non-image Blob can be stored in IndexedDB by a damaged/legacy
// record. Export must reject it before creating a file that restore cannot read.
context.window.YakitApp = {
  waitForPhotoInit: async () => {},
  getState: () => ({ ...baseState, refuels: [{ id: 'r-empty-photo', photos: ['idb:empty-photo'] }] }),
  getAllPhotos: async () => [{ id: 'empty-photo', blob: new Blob([], { type: 'image/jpeg' }) }]
};
let emptyPhotoExportRejected = false;
try { await api.downloadBackup(); }
catch (error) { emptyPhotoExportRejected = /Yedek doğrulanamadı|fotoğraf/i.test(error.message); }
check('file export rejects an empty referenced photo before creating an unusable backup', emptyPhotoExportRejected);

context.window.YakitApp.getAllPhotos = async () => [
  { id: 'empty-photo', blob: new Blob(['not an image'], { type: 'text/plain' }) }
];
let invalidMimeExportRejected = false;
try { await api.shareBackup(); }
catch (error) { invalidMimeExportRejected = /Yedek doğrulanamadı|fotoğraf/i.test(error.message); }
check('share export rejects a referenced non-image Blob before sharing', invalidMimeExportRejected);


// A MIME-labelled payload is not necessarily a decodable image. Reject it
// before the photo store, settings, or live state can be modified.
const fakeImageDecoder = async blob => {
  if (await blob.text() !== 'valid-image-fixture') throw new Error('not a decodable image');
  return { width: 1, height: 1, close() {} };
};
context.createImageBitmap = fakeImageDecoder;
let photoWrites = 0;
let restoredPhotos = [];
liveState = JSON.parse(JSON.stringify(baseState));
context.window.YakitApp = {
  waitForPhotoInit: async () => {},
  getState: () => liveState,
  getAllPhotos: async () => restoredPhotos,
  replaceAllPhotos: async records => { photoWrites++; restoredPhotos = records; },
  replaceState: next => { liveState = JSON.parse(JSON.stringify(next)); }
};
const invalidImageBackup = validBackup(7);
invalidImageBackup.state.refuels = [{ id: 'r-invalid-image', photos: ['idb:bad-image'] }];
invalidImageBackup.photos = { 'bad-image': 'data:image/png;base64,' + Buffer.from('not-an-image').toString('base64') };
let invalidImageRejected = false;
try { await api.restoreBackup(invalidImageBackup, { safety: false }); }
catch (error) { invalidImageRejected = /fotoğraf doğrulanamadı/i.test(error.message); }
check('restore rejects MIME-labelled non-image bytes before writing photos', invalidImageRejected);
check('invalid image restore leaves existing photos and records untouched',
  photoWrites === 0 && restoredPhotos.length === 0 && liveState.refuels.length === 0);

const validImageBackup = validBackup(7);
validImageBackup.state.refuels = [{ id: 'r-valid-image', photos: ['idb:good-image'] }];
validImageBackup.photos = { 'good-image': 'data:image/png;base64,' + Buffer.from('valid-image-fixture').toString('base64') };
let validImageRestore = false;
try {
  const result = await api.restoreBackup(validImageBackup, { safety: false });
  validImageRestore = result.photoCount === 1;
} catch (_) {}
check('restore accepts a decodable image and verifies its stored photo reference',
  validImageRestore && photoWrites === 1 && restoredPhotos.length === 1 &&
  liveState.refuels[0].photos[0] === 'idb:good-image');


// If the record write fails after photo replacement, both stores must return
// to their previous contents before the restore reports failure.
let restorePhotoCalls = 0;
let photoState = [{ id: 'old-photo', blob: new Blob(['old-photo'], { type: 'image/jpeg' }) }];
liveState = JSON.parse(JSON.stringify(baseState));
let restoreStateCalls = 0;
context.window.YakitApp = {
  waitForPhotoInit: async () => {},
  getState: () => liveState,
  getAllPhotos: async () => photoState,
  replaceAllPhotos: async records => { restorePhotoCalls++; photoState = records; },
  replaceState: next => {
    restoreStateCalls++;
    if (restoreStateCalls === 1) {
      liveState = JSON.parse(JSON.stringify(next));
      throw new Error('synthetic state write failure after photos');
    }
    liveState = JSON.parse(JSON.stringify(next));
  }
};
const rollbackPhotoBackup = validBackup(7);
rollbackPhotoBackup.state.refuels = [{ id: 'r-photo-restore', photos: ['idb:new-photo'] }];
rollbackPhotoBackup.photos = { 'new-photo': 'data:image/jpeg;base64,' + Buffer.from('valid-image-fixture').toString('base64') };
let photoThenStateFailure = false;
try { await api.restoreBackup(rollbackPhotoBackup, { safety: false }); }
catch (_) { photoThenStateFailure = true; }
check('state write failure after photo replacement restores old photos and records',
  photoThenStateFailure && restorePhotoCalls === 2 &&
  photoState.length === 1 && photoState[0].id === 'old-photo' &&
  liveState.refuels.length === 0 && liveState.vehicles[0].id === 'v1');

// A failed photo rollback must persistently lock record writes via the app adapter.
let recoveryLockReason = '';
context.window.YakitApp = {
  waitForPhotoInit: async () => {},
  getState: () => liveState,
  getAllPhotos: async () => photoState,
  replaceAllPhotos: async records => {
    restorePhotoCalls++;
    if (restorePhotoCalls % 2 === 0) throw new Error('synthetic photo rollback failure');
    photoState = records;
  },
  replaceState: next => {
    liveState = JSON.parse(JSON.stringify(next));
    if (restoreStateCalls++ === 0) throw new Error('synthetic post-photo state failure');
  }
};
context.window.YakitApp.markDataRecoveryRequired = reason => { recoveryLockReason = reason; };
restorePhotoCalls = 0;
restoreStateCalls = 0;
let photoRollbackLockTriggered = false;
try { await api.restoreBackup(rollbackPhotoBackup, { safety: false }); }
catch (error) { photoRollbackLockTriggered = /Fotoğraflar geri alınamadı/.test(error.message); }
check('photo rollback failure activates the persistent recovery lock',
  photoRollbackLockTriggered && /Fotoğraflar geri alınamadı/.test(recoveryLockReason));

// Settings rollback restores the exact prior bytes. If that rollback cannot be
// verified, the same recovery lock must be requested.
api.set('currency', 'USD');
const settingsRawBefore = storage;
failSettingsWrites = 2; // fail the incoming settings write and the prior-byte restoration
let settingsRollbackLock = '';
context.window.YakitApp = {
  waitForPhotoInit: async () => {},
  getState: () => liveState,
  replaceState: next => { liveState = JSON.parse(JSON.stringify(next)); },
  markDataRecoveryRequired: reason => { settingsRollbackLock = reason; }
};
const settingsRestore = validBackup(7);
settingsRestore.settings = { currency: 'EUR' };
let settingsRestoreFailed = false;
try { await api.restoreBackup(settingsRestore, { photos: false, safety: false }); }
catch (error) { settingsRestoreFailed = /Ayarlar geri alınamadı/.test(error.message); }
check('settings write and rollback failure activates recovery lock',
  settingsRestoreFailed && /Ayarlar geri alınamadı/.test(settingsRollbackLock) &&
  api.get().currency === 'USD' && storage === settingsRawBefore);


// Verify the checksum gate against a simulated local IndexedDB snapshot store.
const localSnapshots = new Map();
const fakeSnapshotDb = {
  objectStoreNames: { contains: () => true },
  transaction() {
    return {
      objectStore() {
        return {
          get(id) {
            const request = {};
            queueMicrotask(() => { request.result = localSnapshots.get(id) || null; request.onsuccess?.(); });
            return request;
          }
        };
      }
    };
  }
};
context.indexedDB = {
  open() {
    const request = {};
    queueMicrotask(() => { request.result = fakeSnapshotDb; request.onsuccess?.(); });
    return request;
  }
};
const checksumPayload = validBackup(7);
const checksumBytes = new TextEncoder().encode(JSON.stringify(checksumPayload));
const checksumDigest = await webcrypto.subtle.digest('SHA-256', checksumBytes);
const checksumHex = Array.from(new Uint8Array(checksumDigest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
localSnapshots.set('safety-valid', { id: 'safety-valid', payload: checksumPayload, checksum: checksumHex });
let validSafetyChecksum = false;
try { validSafetyChecksum = await api.verifyLocalBackup('safety-valid'); } catch (_) {}
check('safety snapshot read-back accepts a matching SHA-256 checksum', validSafetyChecksum === true);

const tamperedPayload = validBackup(7);
tamperedPayload.state.refuels = [{ id: 'tampered-after-checksum' }];
localSnapshots.set('safety-tampered', { id: 'safety-tampered', payload: tamperedPayload, checksum: checksumHex });
let tamperedSafetyRejected = false;
try { await api.verifyLocalBackup('safety-tampered'); }
catch (error) { tamperedSafetyRejected = /SHA-256 doğrulaması başarısız/i.test(error.message); }
check('safety snapshot read-back rejects payload changed after checksum creation', tamperedSafetyRejected);

localSnapshots.set('safety-no-checksum', { id: 'safety-no-checksum', payload: checksumPayload });
let missingSafetyChecksumRejected = false;
try { await api.verifyLocalBackup('safety-no-checksum'); }
catch (error) { missingSafetyChecksumRejected = /SHA-256 doğrulama bilgisi bulunamadı/i.test(error.message); }
check('safety snapshot read-back rejects a missing checksum', missingSafetyChecksumRejected);

// Disabling the map discovery UI must not discard favorites already present in settings or backups.
const legacyFavorites = [{ id: 'node:123', name: 'Eski istasyon', lat: 41, lon: 26 }];
check('legacy station favorites can still be stored for backup compatibility', api.set('favoriteStations', legacyFavorites));
check('legacy station favorites remain available for backup', api.get().favoriteStations[0]?.id === 'node:123');

export { checks };
