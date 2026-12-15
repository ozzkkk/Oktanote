import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createSyncHarness() {
  const uid = 'user-1';
  const photoId = 'photo-deleted';
  const baseMap = {
    'vehicles/v1': { id: 'v1', name: 'Test araç', odometer: 1000, tankCapacity: 50, fuelType: 'Benzin' },
    'refuels/r1': { id: 'r1', vehicleId: 'v1', odometer: 1000, liters: 10, totalCost: 500, pricePerLiter: 50, photos: ['idb:' + photoId] },
    'trips/t1': { id: 't1', vehicleId: 'v1', title: 'Eski gezi', distance: 10 },
    'app_state/__app_state__': { budgets: { v1: 1000 }, activeVehicleId: 'v1' }
  };
  let state = {
    activeVehicleId: 'v1',
    vehicles: [clone(baseMap['vehicles/v1'])],
    refuels: [{ ...clone(baseMap['refuels/r1']), totalCost: 600, photos: [] }],
    expenses: [{ id: 'e1', vehicleId: 'v1', category: 'Bakım', amount: 250, date: '2026-12-14' }],
    trips: [],
    reminders: [],
    budgets: { v1: 1200 },
    recurring: []
  };
  let remoteRows = Object.keys(baseMap).map(key => {
    const parts = key.split('/');
    return { user_id: uid, collection: parts[0], record_id: parts.slice(1).join('/'), data: clone(baseMap[key]), revision: 1 };
  });
  let remotePhotos = [{ user_id: uid, photo_id: photoId, storage_path: uid + '/' + photoId,
    mime_type: 'image/jpeg', metadata: { sha256: 'hash' }, deleted_at: null }];
  const localPhotos = [{ id: photoId, blob: new Blob(['photo bytes'], { type: 'image/jpeg' }) }];
  const storage = new Map([
    ['oktanote-cloud-sync-enabled-v1', 'true'],
    ['oktanote-cloud-sync-owner-v1', uid],
    ['oktanote-cloud-sync-baseline-v1:' + uid, JSON.stringify(baseMap)],
    ['oktanote-cloud-sync-photo-baseline-v1:' + uid, JSON.stringify([photoId])]
  ]);
  const events = { rpcCalls: [], deletedLocalPhotos: [], directRecordWrites: 0, baselineWrites: 0 };
  let failNextBatch = true;
  let failNextVerification = false;
  let batchCommittedSinceVerification = false;
  let beforeNextBatch = null;
  let afterNextBatch = null;

  function queryFor(table) {
    const query = {
      select() { return query; },
      eq() { return query; },
      then(resolve, reject) {
        if (table === 'user_records' && batchCommittedSinceVerification) {
          batchCommittedSinceVerification = false;
          if (failNextVerification) {
            failNextVerification = false;
            return Promise.resolve({ data: null, error: { message: 'simulated network loss after cloud commit' } }).then(resolve, reject);
          }
        }
        const data = table === 'user_records' ? clone(remoteRows) : clone(remotePhotos);
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      }
    };
    return query;
  }

  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: uid } } }, error: null }) },
    from(table) {
      if (table === 'user_records' || table === 'user_photos') {
        return {
          select() { return queryFor(table); },
          insert() { events.directRecordWrites++; throw new Error('Direct table writes must not be used by atomic sync.'); },
          update() { events.directRecordWrites++; throw new Error('Direct table writes must not be used by atomic sync.'); },
          delete() { events.directRecordWrites++; throw new Error('Direct table writes must not be used by atomic sync.'); }
        };
      }
      throw new Error('Unexpected table: ' + table);
    },
    async rpc(name, args) {
      events.rpcCalls.push({ name, args: clone(args) });
      if (beforeNextBatch) { const hook = beforeNextBatch; beforeNextBatch = null; hook(); }
      const beforeRows = clone(remoteRows);
      const beforePhotos = clone(remotePhotos);
      let operationCount = 0;
      try {
        for (const item of (args.p_photo_resurrections || [])) {
          const photo = remotePhotos.find(p => p.user_id === uid && p.photo_id === item.photo_id);
          if (!photo || !photo.deleted_at || !photo.metadata || photo.metadata.sha256 !== item.expected_sha256) {
            throw new Error('photo resurrection hash conflict');
          }
          photo.deleted_at = null;
          operationCount++;
          if (failNextBatch && operationCount === 1) throw new Error('simulated failure after first SQL statement');
        }
        for (const item of args.p_upserts) {
          if (item.expected_revision == null) {
            if (remoteRows.some(r => r.user_id === uid && r.collection === item.collection && r.record_id === item.record_id)) {
              throw new Error('duplicate insert');
            }
            remoteRows.push({ user_id: uid, collection: item.collection, record_id: item.record_id, data: clone(item.data), revision: 1 });
          } else {
            const row = remoteRows.find(r => r.user_id === uid &&
              r.collection === item.expected_collection && r.record_id === item.expected_record_id &&
              r.revision === item.expected_revision);
            if (!row) throw new Error('revision conflict');
            row.collection = item.collection;
            row.record_id = item.record_id;
            row.data = clone(item.data);
            row.revision++;
          }
          operationCount++;
          if (failNextBatch && operationCount === 1) throw new Error('simulated failure after first SQL statement');
        }
        for (const item of args.p_deletes) {
          const index = remoteRows.findIndex(r => r.user_id === uid &&
            r.collection === item.expected_collection && r.record_id === item.expected_record_id &&
            r.revision === item.expected_revision);
          if (index < 0) throw new Error('delete revision conflict');
          remoteRows.splice(index, 1);
          operationCount++;
          if (failNextBatch && operationCount === 1) throw new Error('simulated failure after first SQL statement');
        }
        for (const id of args.p_photo_tombstones) {
          const stillReferenced = remoteRows.some(r => r.user_id === uid && r.collection === 'refuels' &&
            Array.isArray(r.data.photos) && r.data.photos.includes('idb:' + id));
          if (stillReferenced) throw new Error('photo still referenced');
          const photo = remotePhotos.find(p => p.user_id === uid && p.photo_id === id);
          if (photo) photo.deleted_at = '2026-12-14T10:00:00.000Z';
        }
        failNextBatch = false;
        batchCommittedSinceVerification = true;
        if (afterNextBatch) { const hook = afterNextBatch; afterNextBatch = null; hook(); }
        return { data: { inserted: args.p_upserts.filter(x => x.expected_revision == null).length,
          updated: args.p_upserts.filter(x => x.expected_revision != null).length,
          deleted: args.p_deletes.length, photo_tombstones: args.p_photo_tombstones.length }, error: null };
      } catch (error) {
        // Simulate PostgreSQL transaction rollback: all table changes are reverted.
        remoteRows = beforeRows;
        remotePhotos = beforePhotos;
        failNextBatch = false;
        return { data: null, error: { code: '40001', message: error.message } };
      }
    }
  };

  const context = {
    window: {
      YakitAuth: { getClient: async () => client },
      YakitSettings: { createLocalBackup: async () => ({ warning: null }) },
      YakitApp: {
        getState: () => state,
        normalizeState: value => value,
        replaceState: next => { state = clone(next); return true; },
        getAllPhotos: async () => localPhotos.slice(),
        deletePhoto: async id => {
          events.deletedLocalPhotos.push(id);
          const index = localPhotos.findIndex(p => p.id === id);
          if (index >= 0) localPhotos.splice(index, 1);
        },
        putPhoto: async () => {}
      },
      addEventListener() {}
    },
    document: { addEventListener() {} },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) {
        if (key === 'oktanote-cloud-sync-baseline-v1:' + uid) events.baselineWrites++;
        storage.set(key, value);
      },
      removeItem(key) { storage.delete(key); }
    },
    Blob,
    Set, Map, Object, Array, String, Number, Boolean, Math, Date, JSON, Promise, Error,
    console: { warn() {}, error() {}, log() {} }
  };
  runInNewContext(readFileSync(new URL('../sync-plan.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../sync.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  return {
    context, events,
    getState: () => state,
    getRemoteRows: () => clone(remoteRows),
    getRemotePhotos: () => clone(remotePhotos),
    getLocalPhotos: () => localPhotos.slice(),
    getStorage: key => storage.get(key),
    setFailNextVerification: () => { failNextVerification = true; },
    allowNextBatch: () => { failNextBatch = false; },
    beforeNextBatch: fn => { beforeNextBatch = fn; },
    afterNextBatch: fn => { afterNextBatch = fn; },
    mutateRemoteRecord: (collection, id, mutate) => {
      const row = remoteRows.find(r => r.collection === collection && r.record_id === id);
      if (!row) throw new Error('Harness remote row not found');
      mutate(row); row.revision++;
    },
    mutateLocalRefuel: mutate => { const row = state.refuels.find(r => r.id === 'r1'); mutate(row); }
  };
}

export async function runSyncAtomicChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });
  const harness = createSyncHarness();

  let firstFailed = false;
  try { await harness.context.window.YakitSync.syncNow(); }
  catch (error) { firstFailed = /Atomik bulut kayıt işlemi başarısız/i.test(error.message); }

  const firstRemote = harness.getRemoteRows();
  const firstPhoto = harness.getRemotePhotos()[0];
  const baselineKey = 'oktanote-cloud-sync-baseline-v1:user-1';
  const photoBaselineKey = 'oktanote-cloud-sync-photo-baseline-v1:user-1';
  check('sync uses one RPC batch rather than sequential user_records writes',
    harness.events.rpcCalls.length === 1 &&
    harness.events.rpcCalls[0].name === 'oktanote_apply_sync_batch_v2' &&
    harness.events.directRecordWrites === 0);
  check('partial RPC failure leaves every cloud record unchanged',
    firstFailed && firstRemote.length === 4 &&
    firstRemote.find(r => r.collection === 'refuels').data.totalCost === 500 &&
    firstRemote.some(r => r.collection === 'trips' && r.record_id === 't1') &&
    !firstRemote.some(r => r.collection === 'expenses' && r.record_id === 'e1'));
  check('failed RPC batch does not tombstone or locally delete the referenced photo',
    firstPhoto.deleted_at === null &&
    harness.getLocalPhotos().some(p => p.id === 'photo-deleted') &&
    harness.events.deletedLocalPhotos.length === 0);
  check('failed RPC batch does not advance either sync baseline',
    JSON.parse(harness.getStorage(baselineKey))['refuels/r1'].totalCost === 500 &&
    JSON.parse(harness.getStorage(photoBaselineKey))[0] === 'photo-deleted' &&
    harness.events.baselineWrites === 0);
  check('local merged records remain durable after a cloud batch failure for safe retry',
    harness.getState().refuels[0].totalCost === 600 &&
    harness.getState().trips.length === 0 &&
    harness.getState().expenses.some(e => e.id === 'e1'));

  const second = await harness.context.window.YakitSync.syncNow();
  const finalRemote = harness.getRemoteRows();
  const finalPhoto = harness.getRemotePhotos()[0];
  const bundle = JSON.parse(harness.getStorage(baselineKey));
  check('retry commits the complete remote record batch and verifies the cloud snapshot',
    second.uploaded >= 3 &&
    finalRemote.find(r => r.collection === 'refuels').data.totalCost === 600 &&
    finalRemote.some(r => r.collection === 'expenses' && r.record_id === 'e1') &&
    !finalRemote.some(r => r.collection === 'trips' && r.record_id === 't1'));
  check('photo tombstone is included in the same atomic RPC and local cleanup follows success',
    harness.events.rpcCalls[1].args.p_photo_tombstones.includes('photo-deleted') &&
    !!finalPhoto.deleted_at &&
    harness.events.deletedLocalPhotos.includes('photo-deleted') &&
    harness.getLocalPhotos().length === 0);
  check('record and photo baselines advance together in one combined local write',
    bundle._format === 'oktanote-sync-baseline' &&
    bundle.records['refuels/r1'].totalCost === 600 &&
    bundle.photoIds.length === 0 &&
    !harness.getStorage(photoBaselineKey) &&
    harness.events.baselineWrites === 1);

  // The RPC may commit even when the client loses the verification response.
  // A retry must reconcile the committed cloud state without duplicating records.
  harness.getState().expenses.push({ id: 'e2', vehicleId: 'v1', category: 'Bakım', amount: 300, date: '2026-12-14' });
  const beforeAmbiguousBundle = JSON.parse(harness.getStorage(baselineKey));
  harness.setFailNextVerification();
  let verificationNetworkFailure = false;
  try { await harness.context.window.YakitSync.syncNow(); }
  catch (error) { verificationNetworkFailure = /simulated network loss after cloud commit/.test(error.message); }
  const ambiguousRemote = harness.getRemoteRows();
  const ambiguousBundle = JSON.parse(harness.getStorage(baselineKey));
  check('network loss after a committed RPC keeps the local edit and does not advance the old baseline',
    verificationNetworkFailure &&
    ambiguousRemote.filter(r => r.collection === 'expenses' && r.record_id === 'e2').length === 1 &&
    harness.getState().expenses.some(e => e.id === 'e2') &&
    !Object.prototype.hasOwnProperty.call(ambiguousBundle.records, 'expenses/e2') &&
    ambiguousBundle.records['refuels/r1'].totalCost === beforeAmbiguousBundle.records['refuels/r1'].totalCost);

  const afterAmbiguousRetry = await harness.context.window.YakitSync.syncNow();
  const reconciledBundle = JSON.parse(harness.getStorage(baselineKey));
  const reconciledRemote = harness.getRemoteRows();
  check('retry after an ambiguous commit reconciles the existing cloud row without duplicating it',
    reconciledRemote.filter(r => r.collection === 'expenses' && r.record_id === 'e2').length === 1 &&
    reconciledBundle.records['expenses/e2'].amount === 300 &&
    afterAmbiguousRetry.uploaded === 0);

  // A second device changes the same remote row after our snapshot but before
  // the atomic RPC. The stale expected_revision must reject our whole batch.
  const revisionRace = createSyncHarness();
  revisionRace.beforeNextBatch(() => revisionRace.mutateRemoteRecord('refuels', 'r1', row => { row.data.totalCost = 550; }));
  let revisionRejected = false;
  try { await revisionRace.context.window.YakitSync.syncNow(); }
  catch (error) { revisionRejected = /Atomik bulut kayıt işlemi başarısız/i.test(error.message); }
  const revisionBaseline = JSON.parse(revisionRace.getStorage(baselineKey));
  check('stale revision after another device update rejects the atomic batch and preserves the competing cloud edit',
    revisionRejected &&
    revisionRace.getRemoteRows().find(r => r.collection === 'refuels').data.totalCost === 550 &&
    revisionRace.getRemoteRows().find(r => r.collection === 'refuels').revision === 2 &&
    revisionRace.getState().refuels[0].totalCost === 600 &&
    revisionBaseline['refuels/r1'].totalCost === 500);
  let revisionConflictShown = false;
  try { await revisionRace.context.window.YakitSync.syncNow(); }
  catch (error) { revisionConflictShown = /Çakışan kayıtlar bulundu/i.test(error.message); }
  check('retry after a revision conflict requests an explicit merge choice instead of overwriting either device',
    revisionConflictShown &&
    revisionRace.getRemoteRows().find(r => r.collection === 'refuels').data.totalCost === 550 &&
    revisionRace.getState().refuels[0].totalCost === 600);

  // A local edit made while the RPC is in flight must not be hidden by the
  // already-committed snapshot or acknowledged by an advanced baseline.
  const localRace = createSyncHarness();
  localRace.allowNextBatch();
  localRace.afterNextBatch(() => localRace.mutateLocalRefuel(row => { row.totalCost = 700; }));
  let localChangeDetected = false, localRaceError = '';
  try { await localRace.context.window.YakitSync.syncNow(); }
  catch (error) { localRaceError = error.message; localChangeDetected = /cihazda yeni değişiklik yapıldı/i.test(error.message); }
  const localRaceBaseline = JSON.parse(localRace.getStorage(baselineKey));
  check('local edit during an in-flight RPC is detected and the old baseline is retained ' + JSON.stringify({ error: localRaceError, local: localRace.getState().refuels[0].totalCost, cloud: localRace.getRemoteRows().find(r => r.collection === 'refuels').data.totalCost, baseline: localRaceBaseline['refuels/r1'].totalCost }),
    localChangeDetected &&
    localRace.getRemoteRows().find(r => r.collection === 'refuels').data.totalCost === 600 &&
    localRace.getState().refuels[0].totalCost === 700 &&
    localRaceBaseline['refuels/r1'].totalCost === 500);
  let localConflictShown = false;
  try { await localRace.context.window.YakitSync.syncNow(); }
  catch (error) { localConflictShown = /Çakışan kayıtlar bulundu/i.test(error.message); }
  check('next sync surfaces the in-flight local edit as a conflict instead of silently reverting it',
    localConflictShown &&
    localRace.getRemoteRows().find(r => r.collection === 'refuels').data.totalCost === 600 &&
    localRace.getState().refuels[0].totalCost === 700);

  const migration = readFileSync(new URL('../supabase/migrations/20261214000100_atomic_sync_batch.sql', import.meta.url), 'utf8');
  const photoRestoreMigration = readFileSync(new URL('../supabase/migrations/20261214000200_verified_photo_resurrection.sql', import.meta.url), 'utf8');
  check('Supabase atomic RPC is SECURITY INVOKER and grants execution only to authenticated',
    /security invoker/i.test(migration) &&
    /grant execute on function public\.oktanote_apply_sync_batch\(jsonb, jsonb, jsonb\)\s+to authenticated/i.test(migration) &&
    /revoke all on function public\.oktanote_apply_sync_batch[\s\S]*?from public, anon, authenticated, service_role/i.test(migration) &&
    !/security definer/i.test(migration));
  check('verified photo resurrection RPC is SECURITY INVOKER and authenticated-only',
    /oktanote_apply_sync_batch_v2/.test(photoRestoreMigration) &&
    /p_photo_resurrections jsonb/i.test(photoRestoreMigration) &&
    /security invoker/i.test(photoRestoreMigration) &&
    /grant execute on function public\.oktanote_apply_sync_batch_v2\(jsonb, jsonb, jsonb, jsonb\)\s+to authenticated/i.test(photoRestoreMigration) &&
    /metadata->>'sha256'\s*=\s*v_expected_sha256/i.test(photoRestoreMigration) &&
    /deleted_at\s*=\s*null/i.test(photoRestoreMigration));
  check('Supabase migration enforces revision checks, per-user write serialization and photo reference guards',
    /revision\s*=\s*v_expected_revision/i.test(migration) &&
    /pg_advisory_xact_lock/i.test(migration) &&
    /still referenced by a cloud record/i.test(migration) &&
    /oktanote_reject_tombstoned_photo_refs/i.test(migration));

  return checks;
}
