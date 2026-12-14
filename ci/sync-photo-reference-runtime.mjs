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
  const syncPhotos = extractFunction(source, 'async function syncPhotos(');
  const context = { Set, Object, Array, String, Error, Date, Promise, Blob, window: { crypto: webcrypto }, BUCKET: 'oktanote-private' };
  runInNewContext(helper + '\n' + syncPhotos + '\nthis.api = { referencedPhotoIdsFromMap, syncPhotos };', context, { timeout: 3000 });
  const api = context.api;
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const refs = api.referencedPhotoIdsFromMap({
    'refuels/r1': { id: 'r1', photos: ['idb:photo-a', 'https://example.invalid/legacy'] },
    'refuels/r2': { id: 'r2', photos: ['idb:photo-b'] },
    'expenses/e1': { id: 'e1', photos: ['idb:not-a-refuel-photo'] }
  });
  check('merged refuel records determine the photo IDs that must be retained',
    refs instanceof Set && refs.size === 2 && refs.has('photo-a') && refs.has('photo-b') && !refs.has('not-a-refuel-photo'));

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
  context.sha256 = async blob => 'hash-' + blob.size;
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

  const conflict = { updates: [], downloaded: [] };
  const remoteTombstone = [{ photo_id: 'photo-a', storage_path: 'user-1/photo-a', metadata: {}, deleted_at: '2026-12-13T00:00:00.000Z' }];
  let danglingReferenceRejected = false;
  try {
    await api.syncPhotos(makeClient(remoteTombstone, conflict), { id: 'user-1' }, [], new Set(['photo-a']));
  } catch (error) { danglingReferenceRejected = /bulutta silinmiş/i.test(error.message); }
  check('cloud tombstone cannot silently leave a live record with a missing photo', danglingReferenceRejected);

  const localTombstoneConflict = { updates: [], downloaded: [], deleted: [] };
  context.window.YakitApp.deletePhoto = async id => localTombstoneConflict.deleted.push(id);
  let referencedTombstoneRejected = false;
  try {
    await api.syncPhotos(
      makeClient(remoteTombstone, localTombstoneConflict),
      { id: 'user-1' },
      [{ id: 'photo-a', blob: new Blob(['local-photo'], { type: 'image/jpeg' }) }],
      new Set(['photo-a'])
    );
  } catch (error) { referencedTombstoneRejected = /bulutta silinmiş/i.test(error.message); }
  check('cloud tombstone does not silently delete a local photo still referenced by a record',
    referencedTombstoneRejected && localTombstoneConflict.deleted.length === 0);
  return checks;
}
