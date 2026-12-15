// Runtime checks for sync photo deletion semantics using the production syncPhotos function.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error('Production function not found: ' + signature);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unclosed production function: ' + signature);
}

export async function runSyncPhotoReferenceChecks() {
  const source = readFileSync(new URL('../sync.js', import.meta.url), 'utf8');
  const helper = extractFunction(source, 'function referencedPhotoIdsFromMap(');
  const assertDecodablePhoto = extractFunction(source, 'async function assertDecodablePhoto(');
  const stateToMap = extractFunction(readFileSync(new URL('../sync-plan.js', import.meta.url), 'utf8'), 'function stateToMap(');
  const cleanupSyncPhotos = extractFunction(source, 'async function cleanupSyncPhotos(');
  const syncPhotos = extractFunction(source, 'async function syncPhotos(');
  const context = { COLLECTIONS: ['vehicles', 'refuels', 'expenses', 'trips', 'reminders', 'recurring'], Set, Object, Array, String, Error, Date, Promise, Blob, URL, console: { warn() {} }, createImageBitmap: async blob => { const value = await blob.text(); if (value.includes('not-an-image')) throw new Error('decode failed'); return { width: 1, height: 1, close() {} }; }, window: { crypto: webcrypto }, BUCKET: 'oktanote-private' };
  runInNewContext(helper + '\n' + stateToMap + '\n' + assertDecodablePhoto + '\n' + cleanupSyncPhotos + '\n' + syncPhotos + '\nthis.api = { referencedPhotoIdsFromMap, assertDecodablePhoto, cleanupSyncPhotos, syncPhotos };', context, { timeout: 3000 });
  const api = context.api;
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const refs = api.referencedPhotoIdsFromMap({
    'refuels/r1': { id: 'r1', photos: ['idb:photo-a', 'https://example.invalid/legacy'] },
    'refuels/r2': { id: 'r2', photos: ['idb:photo-b'] },
    'expenses/e1': { id: 'e1', photos: ['idb:not-a-refuel-photo'] },
    'vehicles/v1': { id: 'v1', profilePhoto: 'idb:vehicle-picture' }
  });
  check('merged refuel, expense and vehicle records determine photo IDs to retain',
    refs instanceof Set && refs.size === 4 && refs.has('photo-a') && refs.has('photo-b') && refs.has('not-a-refuel-photo') && refs.has('vehicle-picture'));

  let malformedRejected = false;
  try { api.referencedPhotoIdsFromMap({ 'refuels/r1': { photos: ['idb:'] } }); }
  catch (_) { malformedRejected = true; }
  check('malformed empty or unsafe photo references stop sync planning', malformedRejected);

  function makeClient(remoteRows, state) {
    const remote = remoteRows;
    const client = {
      from(table) {
        if (table !== 'user_photos') throw new Error('Unexpected table ' + table);
        return {
          select() { return { eq: async () => ({ data: remote, error: null }) }; },
          update(values) {
            state.updates.push(values);
            const query = { eq() { return query; }, is() { return Promise.resolve({ error: null }); } };
            return query;
          }
        };
      },
      storage: {
        from() {
          return {
            download: async path => ({ data: path === 'user-1/photo-a' ? new Blob(['cloud-photo'], { type: 'image/jpeg' }) : null, error: null })
          };
        }
      }
    };
    return client;
  }

  const restored = { updates: [], downloaded: [] };
  context.readPhotoBaseline = () => ['photo-a'];
  context.sha256 = async blob => 'hash-' + await blob.text();
  context.window.YakitApp = {
    putPhoto: async (id, blob) => restored.downloaded.push({ id, size: blob.size }),
    deletePhoto: async () => {}
  };
  const remoteActive = [{ photo_id: 'photo-a', storage_path: 'user-1/photo-a', metadata: {}, deleted_at: null }];
  const stats = await api.syncPhotos(makeClient(remoteActive, restored), { id: 'user-1' }, [], new Set(['photo-a']));
  check('missing local IndexedDB photo is restored from cloud while its record still references it',
    stats.downloaded === 1 && restored.downloaded[0]?.id === 'photo-a');
  check('missing local photo with a live record reference does not create a cloud tombstone',
    restored.updates.length === 0);

  const deleted = { updates: [], downloaded: [] };
  const remoteForDelete = [{ photo_id: 'photo-a', storage_path: 'user-1/photo-a', metadata: {}, deleted_at: null }];
  const deletedStats = await api.syncPhotos(makeClient(remoteForDelete, deleted), { id: 'user-1' }, [], new Set());
  check('photo deletion is staged as a tombstone without mutating cloud metadata before the record batch',
    deleted.updates.length === 0 && deletedStats.photoIds.length === 0 &&
    deletedStats.photoTombstones.length === 1 && deletedStats.photoTombstones[0] === 'photo-a');

  const remoteTombstone = [{ photo_id: 'photo-a', storage_path: 'user-1/photo-a',
    metadata: { sha256: 'hash-cloud-photo' }, deleted_at: '2026-12-13T00:00:00.000Z' }];
  const restoredTombstone = { updates: [], downloaded: [], deleted: [] };
  context.window.YakitApp.putPhoto = async (id, blob) => restoredTombstone.downloaded.push({ id, size: blob.size });
  const restoredStats = await api.syncPhotos(
    makeClient(remoteTombstone, restoredTombstone), { id: 'user-1' },
    [{ id: 'photo-a', blob: new Blob(['cloud-photo'], { type: 'image/jpeg' }) }], new Set(['photo-a'])
  );
  check('a tombstoned photo is eligible for restoration only after local and cloud SHA-256 match',
    restoredStats.photoResurrections.length === 1 &&
    restoredStats.photoResurrections[0].photo_id === 'photo-a' &&
    restoredStats.photoResurrections[0].expected_sha256 === 'hash-cloud-photo');

  const cloudOnlyRestore = { updates: [], downloaded: [], deleted: [] };
  context.window.YakitApp.putPhoto = async (id, blob) => cloudOnlyRestore.downloaded.push({ id, size: blob.size });
  const cloudOnlyStats = await api.syncPhotos(
    makeClient(remoteTombstone, cloudOnlyRestore), { id: 'user-1' }, [], new Set(['photo-a'])
  );
  check('a missing local tombstoned photo is restored from its verified cloud object',
    cloudOnlyRestore.downloaded.some(item => item.id === 'photo-a'));
  check('a cloud-only tombstone restoration is included in the atomic resurrection batch',
    cloudOnlyStats.photoResurrections && cloudOnlyStats.photoResurrections.length === 1);
  check('a cloud-only tombstone restoration is retained in the resulting photo baseline',
    cloudOnlyStats.photoIds.includes('photo-a'));

  const missingObject = { updates: [], downloaded: [], deleted: [] };
  const tombstoneWithoutObject = [{ photo_id: 'photo-a', storage_path: 'missing/object',
    metadata: { sha256: 'hash-cloud-photo' }, deleted_at: '2026-12-13T00:00:00.000Z' }];
  let missingObjectRejected = false;
  try {
    await api.syncPhotos(makeClient(tombstoneWithoutObject, missingObject), { id: 'user-1' },
      [{ id: 'photo-a', blob: new Blob(['cloud-photo'], { type: 'image/jpeg' }) }], new Set(['photo-a']));
  } catch (error) { missingObjectRejected = /bulut dosyası doğrulanamadı/i.test(error.message); }
  check('a tombstone is not reversed when the actual storage object is missing', missingObjectRejected);

  const mismatch = { updates: [], downloaded: [], deleted: [] };
  let hashMismatchRejected = false;
  try {
    await api.syncPhotos(makeClient(remoteTombstone, mismatch), { id: 'user-1' },
      [{ id: 'photo-a', blob: new Blob(['different-photo'], { type: 'image/jpeg' }) }], new Set(['photo-a']));
  } catch (error) { hashMismatchRejected = /cihazdaki fotoğraf ile bulut dosyası farklı/i.test(error.message); }
  check('a tombstone is not reversed when the local photo differs from the verified cloud object', hashMismatchRejected);

  const corruptLocal = new Blob(['not-an-image-local'], { type: 'image/jpeg' });
  let corruptLocalRejected = false;
  try {
    await api.syncPhotos(makeClient(remoteActive, { updates: [], downloaded: [] }), { id: 'user-1' },
      [{ id: 'photo-a', blob: corruptLocal }], new Set(['photo-a']));
  } catch (error) { corruptLocalRejected = /geçerli bir görsel olarak çözümlenemedi/i.test(error.message); }
  check('referenced local photo is decoded before upload or cloud comparison', corruptLocalRejected);

  const corruptCloudClient = makeClient(remoteActive, { updates: [], downloaded: [] });
  corruptCloudClient.storage.from = () => ({
    download: async () => ({ data: new Blob(['not-an-image-cloud'], { type: 'image/jpeg' }), error: null })
  });
  let corruptCloudRejected = false;
  try {
    await api.syncPhotos(corruptCloudClient, { id: 'user-1' }, [], new Set(['photo-a']));
  } catch (error) { corruptCloudRejected = /geçerli bir görsel olarak çözümlenemedi/i.test(error.message); }
  check('downloaded cloud photo is decoded before writing to IndexedDB', corruptCloudRejected);

  const corruptTombstoneClient = makeClient(remoteTombstone, { updates: [], downloaded: [] });
  corruptTombstoneClient.storage.from = () => ({
    download: async () => ({ data: new Blob(['not-an-image-tombstone'], { type: 'image/jpeg' }), error: null })
  });
  let corruptTombstoneRejected = false;
  try {
    await api.syncPhotos(corruptTombstoneClient, { id: 'user-1' }, [], new Set(['photo-a']));
  } catch (error) { corruptTombstoneRejected = /geçerli bir görsel olarak çözümlenemedi/i.test(error.message); }
  check('tombstoned cloud photo is decoded before verified resurrection is staged', corruptTombstoneRejected);


  const stagedDelete = { updates: [], downloaded: [], deleted: [] };
  context.window.YakitApp.deletePhoto = async id => stagedDelete.deleted.push(id);
  const stagedStats = await api.syncPhotos(
    makeClient(remoteTombstone, stagedDelete), { id: 'user-1' },
    [{ id: 'photo-a', blob: new Blob(['cloud-photo'], { type: 'image/jpeg' }) }], new Set()
  );
  check('existing cloud tombstones stage local photo cleanup without deleting before final sync verification',
    stagedStats.photoCleanupIds.includes('photo-a') && stagedDelete.deleted.length === 0);

  const cleanupEvents = [];
  let liveCleanupState = { vehicles: [{ id: 'v1', name: 'Test' }], refuels: [], expenses: [], trips: [], reminders: [], recurring: [] };
  context.window.YakitApp = {
    getState: () => liveCleanupState,
    deletePhoto: async id => cleanupEvents.push(id)
  };
  await api.cleanupSyncPhotos({ photoTombstones: ['photo-b'], photoCleanupIds: ['photo-a', 'photo-b'] });
  check('final cleanup deduplicates photo IDs and deletes only after caller verification',
    cleanupEvents.join(',') === 'photo-b,photo-a');
  cleanupEvents.length = 0;
  liveCleanupState.refuels.push({ id: 'r-live', photos: ['idb:photo-c'] });
  await api.cleanupSyncPhotos({ photoCleanupIds: ['photo-c', 'photo-d'] });
  check('final cleanup rechecks live records and preserves a photo newly referenced during sync',
    cleanupEvents.join(',') === 'photo-d');

  return checks;
}
