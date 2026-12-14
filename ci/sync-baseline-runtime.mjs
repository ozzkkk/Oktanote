import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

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

export function runSyncBaselineChecks() {
  const source = readFileSync(new URL('../sync.js', import.meta.url), 'utf8');
  const names = ['enabled', 'setEnabled', 'assertSyncOwner', 'baselineKey', 'photoBaselineKey', 'readBaseline', 'readPhotoBaseline', 'writeBaselineBundle'];
  const functions = names.map(name => extractFunction(source, 'function ' + name + '('));
  const store = new Map();
  let failWrite = false;
  let writes = 0;
  const context = {
    Object, Array, Set, Date, JSON, Error,
    ENABLED_KEY: 'oktanote-cloud-sync-enabled-v1',
    OWNER_KEY: 'oktanote-cloud-sync-owner-v1',
    BASELINE_PREFIX: 'oktanote-cloud-sync-baseline-v1:',
    PHOTO_BASELINE_PREFIX: 'oktanote-cloud-sync-photo-baseline-v1:',
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null; },
      setItem(key, value) {
        if (failWrite) throw new Error('quota exceeded');
        writes++;
        store.set(key, value);
      },
      removeItem(key) { store.delete(key); }
    }
  };
  runInNewContext(functions.join('\n') + '\nthis.api = { enabled, setEnabled, assertSyncOwner, baselineKey, photoBaselineKey, readBaseline, readPhotoBaseline, writeBaselineBundle };', context, { timeout: 3000 });
  const api = context.api;
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });
  const uid = 'user-test';
  const oldRecords = { 'vehicles/v1': { id: 'v1', name: 'Old' }, 'app_state/__app_state__': { budgets: { v1: 500 }, activeVehicleId: 'v1' } };
  store.set(api.baselineKey(uid), JSON.stringify(oldRecords));
  store.set(api.photoBaselineKey(uid), JSON.stringify(['photo-old']));
  check('legacy separate record and photo baselines remain readable before migration',
    api.readBaseline(uid)['vehicles/v1'].name === 'Old' &&
    api.readPhotoBaseline(uid)[0] === 'photo-old');

  const beforeWrites = writes;
  const nextRecords = { 'vehicles/v1': { id: 'v1', name: 'New' }, 'app_state/__app_state__': { budgets: { v1: 900 }, activeVehicleId: 'v1' } };
  api.writeBaselineBundle(uid, nextRecords, ['photo-new', 'photo-other']);
  const raw = store.get(api.baselineKey(uid));
  const bundle = JSON.parse(raw);
  check('record and photo baselines are written together in one localStorage operation',
    writes === beforeWrites + 1 && bundle._format === 'oktanote-sync-baseline' &&
    bundle.version === 1 && bundle.records['vehicles/v1'].name === 'New' &&
    bundle.photoIds.join(',') === 'photo-new,photo-other');
  check('combined baseline readers return the record map and photo IDs',
    api.readBaseline(uid)['vehicles/v1'].name === 'New' &&
    api.readPhotoBaseline(uid).join(',') === 'photo-new,photo-other');
  check('successful combined baseline migration removes the old separate photo key',
    !store.has(api.photoBaselineKey(uid)));

  const preservedRaw = store.get(api.baselineKey(uid));
  failWrite = true;
  let failedAsExpected = false;
  try { api.writeBaselineBundle(uid, { 'vehicles/v1': { id: 'v1', name: 'Should not save' } }, []); }
  catch (_) { failedAsExpected = true; }
  check('failed combined baseline write leaves the previous record and photo baseline intact',
    failedAsExpected && store.get(api.baselineKey(uid)) === preservedRaw &&
    api.readBaseline(uid)['vehicles/v1'].name === 'New' &&
    api.readPhotoBaseline(uid).join(',') === 'photo-new,photo-other');

  const legacyApp = {
    'vehicles/v1': { id: 'v1' },
    'budgets/__app_state__': { budgets: { v1: 100 }, activeVehicleId: 'v1' }
  };
  store.set(api.baselineKey('legacy'), JSON.stringify(legacyApp));
  check('legacy app-state baseline key migrates in memory without losing budget data',
    api.readBaseline('legacy')['app_state/__app_state__'].budgets.v1 === 100 &&
    !Object.prototype.hasOwnProperty.call(api.readBaseline('legacy'), 'budgets/__app_state__'));


  failWrite = false;
  store.set('oktanote-cloud-sync-enabled-v1', 'true');
  check('legacy device-wide sync preference without an account owner is not treated as enabled',
    api.enabled() === false);
  let legacyOwnerRejected = false;
  try { api.assertSyncOwner({ id: 'user-a' }); }
  catch (error) { legacyOwnerRejected = /eski senkronizasyon tercihi bir hesaba bağlı değil/i.test(error.message); }
  check('legacy sync preference cannot start a cloud transfer until explicit account opt-in',
    legacyOwnerRejected && api.enabled() === false);

  api.setEnabled(true, 'user-a');
  check('enabling sync binds the opt-in to the authenticated account',
    api.enabled() === true && store.get('oktanote-cloud-sync-owner-v1') === 'user-a');
  check('the same account can continue its existing automatic sync preference',
    api.assertSyncOwner({ id: 'user-a' }) === true && api.enabled() === true);
  let crossAccountRejected = false;
  try { api.assertSyncOwner({ id: 'user-b' }); }
  catch (error) { crossAccountRejected = /başka bir hesap için etkinleştirilmişti/i.test(error.message); }
  check('switching accounts disables sync before any data transfer',
    crossAccountRejected && api.enabled() === false &&
    store.get('oktanote-cloud-sync-enabled-v1') === 'false' &&
    !store.has('oktanote-cloud-sync-owner-v1'));
  api.setEnabled(true, 'user-b');
  check('a different account requires and can complete a separate explicit opt-in',
    api.enabled() === true && store.get('oktanote-cloud-sync-owner-v1') === 'user-b');

  return checks;
}
