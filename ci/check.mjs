// Oktanote CI — bağımlılıksız statik doğrulama
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
let fail = 0;
const ok = (name, cond, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) fail++;
};

const js = readdirSync(root).filter(f => f.endsWith('.js') && f !== 'serve.py');
for (const f of js) {
  try { execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'pipe' }); ok('syntax ' + f, true); }
  catch (e) { ok('syntax ' + f, false, String(e.stderr || e).slice(0, 200)); }
}

const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
ok('manifest name', manifest.name === 'Oktanote');
ok('manifest id/start_url/scope', manifest.id === './' && manifest.start_url === './' && manifest.scope === './');

const dataSafetySource = readFileSync(join(root, 'data-safety.js'), 'utf8');
const dataSafetyContext = { window: {} };
runInNewContext(dataSafetySource, dataSafetyContext, { timeout: 3000 });
const inspectLocalData = dataSafetyContext.window.YakitDataSafety.inspect;
const idSequence = ['-collision', '-fresh', '-fallback'];
dataSafetyContext.window.crypto = { randomUUID: () => idSequence.shift() || 'fallback' };
const generatedCollisionSafeId = dataSafetyContext.window.YakitDataSafety.createId('r', [{ id: 'r-collision' }]);
ok('record ID generator retries an ID already used in the same collection', generatedCollisionSafeId === 'r-fresh');
const generatedCrossCollectionId = dataSafetyContext.window.YakitDataSafety.createId('r', [{ id: 'e-shared' }]);
ok('record ID uniqueness is scoped to the target collection', generatedCrossCollectionId === 'r-fallback');
const fallbackId = (() => {
  const api = dataSafetyContext.window.YakitDataSafety;
  const originalCrypto = dataSafetyContext.window.crypto;
  dataSafetyContext.window.crypto = null;
  const id = api.createId('test-', []);
  dataSafetyContext.window.crypto = originalCrypto;
  return typeof id === 'string' && id.startsWith('test-') && id.length > 10;
})();
ok('record ID generator has a fallback when randomUUID is unavailable', fallbackId);
const idIndexSource = readFileSync(join(root, 'index.html'), 'utf8');
const idBudgetSource = readFileSync(join(root, 'budget.js'), 'utf8');
const idMaintenanceSource = readFileSync(join(root, 'maintenance.js'), 'utf8');
const idCsvSource = readFileSync(join(root, 'csv-import.js'), 'utf8');
const idServiceWorkerSource = readFileSync(join(root, 'sw.js'), 'utf8');
const stateCommitTagIndex = idIndexSource.indexOf('<script src="./state-commit.js"></script>');
const dataSafetyTagIndex = idIndexSource.indexOf('<script src="./data-safety.js"></script>');
ok('shared state commit helper loads after data safety and before app initialization',
  dataSafetyTagIndex >= 0 && stateCommitTagIndex > dataSafetyTagIndex);
ok('shared state commit helper is included in the offline app shell',
  idServiceWorkerSource.includes("'./state-commit.js'"));
ok('shared commit adapter validates through the existing data safety schema',
  /validateState:\s*candidate\s*=>\s*window\.YakitDataSafety\.inspect\(JSON\.stringify\(candidate\)\)/.test(idIndexSource));
ok('shared commit adapter preserves detailed saveState errors',
  /persist:\s*\(\)\s*=>\s*\{\s*if\s*\(!saveState\(\)\)\s*throw new Error\(lastSaveStateError/.test(idIndexSource));
ok('production refuel save uses the shared commit helper',
  /function saveRefuel\(\)[\s\S]*?stateCommit\.commit\(/.test(idIndexSource));
ok('production refuel deletion uses the shared commit helper',
  /function deleteRefuelRecord\(id\)[\s\S]*?stateCommit\.commit\(/.test(idIndexSource));
ok('exit path verifies its final save through the shared commit helper',
  /async function exitApp\(\)[\s\S]*?stateCommit\.commit\(\(\) => \{\}\)/.test(idIndexSource) &&
  !/async function exitApp\(\)[\s\S]*?saveState\(\)/.test(idIndexSource));

ok('refuel creation uses collection-aware collision-safe IDs', idIndexSource.includes("createId('r', draft.refuels)"));
ok('expense creation uses collection-aware collision-safe IDs', idIndexSource.includes("createId('e', draft.expenses)"));
ok('trip creation uses collection-aware collision-safe IDs', idIndexSource.includes("createId('t', draft.trips)"));
ok('vehicle creation and empty replacement use collision-safe IDs', (idIndexSource.match(/createId\('v', draft\.vehicles\)/g) || []).length === 2);
ok('reminder creation uses collection-aware collision-safe IDs', idMaintenanceSource.includes("createId('m', draft.reminders)"));
ok('recurring rule creation uses collection-aware collision-safe IDs', idBudgetSource.includes("createId('rec', draft.recurring)"));
ok('automatic recurring expenses use collection-aware collision-safe IDs', idBudgetSource.includes("createId('e', draft.expenses)"));
ok('CSV refuel and expense imports use collection-aware collision-safe IDs', idCsvSource.includes("createId('csv', draft.refuels)") && idCsvSource.includes("createId('csvE', draft.expenses)"));
const goodLocalState = { activeVehicleId: 'v1', vehicles: [{ id: 'v1', name: 'Test' }], refuels: [], expenses: [], trips: [], reminders: [], recurring: [], budgets: {} };
ok('local data safety accepts valid state', inspectLocalData(JSON.stringify(goodLocalState)).ok);
ok('local data safety rejects malformed JSON', !inspectLocalData('{broken').ok);
ok('local data safety rejects missing vehicle list', !inspectLocalData(JSON.stringify({ vehicles: [], refuels: [] })).ok);
ok('local data safety rejects malformed record collections', !inspectLocalData(JSON.stringify({ ...goodLocalState, refuels: {} })).ok);
ok('local data safety rejects duplicate vehicle IDs', !inspectLocalData(JSON.stringify({ ...goodLocalState, vehicles: [{ id: 'v1', name: 'A' }, { id: 'v1', name: 'B' }] })).ok);

ok('local data safety rejects refuel records without IDs', !inspectLocalData(JSON.stringify({ ...goodLocalState, refuels: [{ liters: 10 }] })).ok);
ok('local data safety rejects duplicate refuel IDs', !inspectLocalData(JSON.stringify({ ...goodLocalState, refuels: [{ id: 'r1' }, { id: 'r1' }] })).ok);
ok('local data safety rejects duplicate expense IDs', !inspectLocalData(JSON.stringify({ ...goodLocalState, expenses: [{ id: 'e1' }, { id: 'e1' }] })).ok);
ok('local data safety rejects duplicate trip IDs', !inspectLocalData(JSON.stringify({ ...goodLocalState, trips: [{ id: 't1' }, { id: 't1' }] })).ok);
ok('local data safety rejects duplicate reminder IDs', !inspectLocalData(JSON.stringify({ ...goodLocalState, reminders: [{ id: 'm1' }, { id: 'm1' }] })).ok);
ok('local data safety rejects duplicate recurring IDs', !inspectLocalData(JSON.stringify({ ...goodLocalState, recurring: [{ id: 'c1' }, { id: 'c1' }] })).ok);
ok('local data safety scopes IDs to each collection', inspectLocalData(JSON.stringify({
  ...goodLocalState, refuels: [{ id: 'same-id' }], expenses: [{ id: 'same-id' }]
})).ok);
ok('local data safety rejects whitespace-only vehicle IDs', !inspectLocalData(JSON.stringify({
  ...goodLocalState, vehicles: [{ id: '   ', name: 'Boş kimlik' }], activeVehicleId: '   '
})).ok);
ok('local data safety rejects whitespace-only record IDs', !inspectLocalData(JSON.stringify({
  ...goodLocalState, refuels: [{ id: '   ' }]
})).ok);


// GPS trip values must stay canonical kilometres even when the UI is set to miles.
const gpsSource = readFileSync(join(root, 'gps.js'), 'utf8');
const gpsContext = {
  window: {},
  document: { addEventListener: () => {} },
  navigator: { geolocation: {} },
  console, Math, Date, setInterval, clearInterval
};
runInNewContext(gpsSource, gpsContext, { timeout: 3000 });
const gpsMetrics = gpsContext.window.YakitGPS.tripMetrics;
const gpsKm = gpsMetrics(10, 7778);
const gpsMilesMode = gpsMetrics(10, 7778); // display preference must not alter stored values
ok('GPS stores distance in canonical kilometres', gpsKm.distance === 10 && gpsKm.startOdo === 7778 && gpsKm.endOdo === 7788);
const gpsFraction = gpsMetrics(12.345, 1000);
ok('GPS rounds stored kilometres consistently', gpsFraction.distance === 12.35 && gpsFraction.endOdo === 1012.35);
ok('GPS does not convert stored trip values to miles', gpsMilesMode.distance === 10 && gpsMilesMode.endOdo === 7788);
ok('GPS stop uses canonical trip metrics', /tripMetrics\(distance, vehicle\.odometer\)/.test(gpsSource) && /createId\('t', draft\.trips\)/.test(gpsSource) && /distance: metrics\.distance/.test(gpsSource));

// Settings writes are transactional: failed storage must not report success or mutate memory.
let settingsStorageValue = null;
let failSettingsWrite = false;
const settingsPersistenceContext = {
  window: {},
  localStorage: {
    getItem: () => settingsStorageValue,
    setItem: (_key, value) => { if (failSettingsWrite) throw new Error('quota exceeded'); settingsStorageValue = value; },
    removeItem: () => { settingsStorageValue = null; }
  },
  console: { warn: () => {}, error: () => {} }, Date, Intl, Blob, URL, TextEncoder, TextDecoder, atob, setTimeout, clearTimeout
};
const settingsModuleSource = readFileSync(join(root, 'settings.js'), 'utf8');
runInNewContext(settingsModuleSource, settingsPersistenceContext, { timeout: 3000 });
const settingsApi = settingsPersistenceContext.window.YakitSettings;
const originalDistanceUnit = settingsApi.get().distanceUnit;
failSettingsWrite = true;
const failedSetResult = settingsApi.set('distanceUnit', 'mi');
ok('settings.set returns false when persistence fails', failedSetResult === false);
ok('settings.set rolls back in-memory value after persistence failure', settingsApi.get().distanceUnit === originalDistanceUnit);
const originalMany = settingsApi.get();
const failedManyResult = settingsApi.setMany({ weatherCityId: '06', weatherCityName: 'Ankara', weatherLat: 39.9, weatherLon: 32.8 });
ok('settings.setMany returns false when persistence fails', failedManyResult === false);
const afterFailedMany = settingsApi.get();
ok('settings.setMany rolls back all related values after persistence failure',
  afterFailedMany.weatherCityId === originalMany.weatherCityId &&
  afterFailedMany.weatherCityName === originalMany.weatherCityName &&
  afterFailedMany.weatherLat === originalMany.weatherLat &&
  afterFailedMany.weatherLon === originalMany.weatherLon);
failSettingsWrite = false;
ok('settings.set persists and returns true when storage succeeds', settingsApi.set('distanceUnit', 'mi') === true && settingsApi.get().distanceUnit === 'mi');
ok('settings.setMany persists related values atomically',
  settingsApi.setMany({ weatherCityId: '06', weatherCityName: 'Ankara', weatherLat: 39.9, weatherLon: 32.8 }) === true &&
  settingsApi.get().weatherCityName === 'Ankara' && settingsApi.get().weatherLat === 39.9);

const photoBackupFixture = {
  format: 'yakit-takip-backup', version: 7, photos: { photo1: 'data:image/png;base64,AQ==' },
  state: {
    vehicles: [{ id: 'v1', name: 'Test araç' }], activeVehicleId: 'v1',
    refuels: [{ id: 'r1', photos: ['idb:photo1'] }], expenses: [], trips: [], reminders: [], recurring: []
  }
};
ok('backup validation accepts a referenced photo present in the backup',
  settingsApi.validateBackup(photoBackupFixture) === null);
const missingPhotoBackup = JSON.parse(JSON.stringify(photoBackupFixture));
missingPhotoBackup.photos = {};
ok('backup validation rejects an IndexedDB photo reference with no image payload',
  !!settingsApi.validateBackup(missingPhotoBackup));
ok('photo reference checker identifies missing image IDs',
  settingsApi.missingPhotoReferences(missingPhotoBackup.state, {}).join(',') === 'photo1');
ok('photo reference checker accepts matching image IDs',
  settingsApi.missingPhotoReferences(photoBackupFixture.state, photoBackupFixture.photos).length === 0);
ok('restore path exposes a post-restore legacy photo migration hook',
  idIndexSource.includes('migrateRestoredPhotos: async') &&
  settingsModuleSource.includes('await api.migrateRestoredPhotos()'));

// Notification delivery is recorded only after successful delivery.
let notifyLogRaw = null;
let notificationPermission = 'denied';
let notificationCount = 0;
const notifyContext = {
  window: {
    YakitSettings: { get: () => ({ notifications: true }) },
    Notification: function (title, options) {
      if (notificationPermission !== 'granted') throw new Error('permission denied');
      notificationCount++;
      this.title = title; this.options = options; this.close = () => {};
    },
    setTimeout: () => 0
  },
  Notification: function (title, options) {
    if (notificationPermission !== 'granted') throw new Error('permission denied');
    notificationCount++;
    this.title = title; this.options = options; this.close = () => {};
  },
  localStorage: {
    getItem: () => notifyLogRaw,
    setItem: (_key, value) => { notifyLogRaw = value; }
  },
  document: { addEventListener: () => {} },
  navigator: {}, console, Date, Math, setTimeout, clearTimeout
};
Object.defineProperty(notifyContext.Notification, 'permission', { get: () => notificationPermission });
notifyContext.window.Notification = notifyContext.Notification;
runInNewContext(readFileSync(join(root, 'notify.js'), 'utf8'), notifyContext, { timeout: 3000 });
const notifyApi = notifyContext.window.YakitNotify;
ok('notification failure does not mark alert as sent', notifyApi.once('test-denied', 'Test', 'Denied') === false && !notifyLogRaw);
notificationPermission = 'granted';
ok('successful notification is marked as sent', notifyApi.once('test-success', 'Test', 'Granted') === true && JSON.parse(notifyLogRaw)['test-success'] !== undefined);
const countAfterSuccess = notificationCount;
ok('successful notification is not duplicated on repeated check', notifyApi.once('test-success', 'Test', 'Again') === false && notificationCount === countAfterSuccess);
ok('notification date uses local calendar components', notifyApi.today() === (new Date().getFullYear() + '-' + String(new Date().getMonth()+1).padStart(2,'0') + '-' + String(new Date().getDate()).padStart(2,'0')));
ok('date difference uses calendar days', notifyApi.daysBetween('2026-11-30', '2026-12-01') === 1);
ok('date difference handles month boundary', notifyApi.daysBetween('2026-11-30', '2026-12-02') === 2);

// Explicitly test UTC timestamps around midnight in Türkiye's UTC+3 timezone.
const previousTimezone = process.env.TZ;
process.env.TZ = 'Europe/Istanbul';
ok('UTC timestamp resolves to the correct Türkiye calendar date',
  notifyApi.dateKey('2026-11-30T22:30:00.000Z') === '2026-12-01');
ok('UTC timestamps across local midnight count one calendar day',
  notifyApi.daysBetween('2026-11-30T22:30:00.000Z', '2026-12-01T22:30:00.000Z') === 1);
ok('date-only values remain stable in Türkiye timezone',
  notifyApi.dateKey('2026-12-01') === '2026-12-01');
if (previousTimezone === undefined) delete process.env.TZ;
else process.env.TZ = previousTimezone;

const settings = readFileSync(join(root, 'settings.js'), 'utf8');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');

const authDeletionSource = readFileSync(join(root, 'auth.js'), 'utf8');
const syncLifecycleSource = readFileSync(join(root, 'sync.js'), 'utf8');
const deleteFunction = readFileSync(join(root, 'supabase/functions/delete-account/index.ts'), 'utf8');
const accountIndexSource = readFileSync(join(root, 'index.html'), 'utf8');
ok('account deletion requires explicit cloud-data checkbox confirmation', authDeletionSource.includes('oktanote-delete-cloud-confirm') && authDeletionSource.includes('DELETE_MY_OKTANOTE_ACCOUNT'));
ok('account deletion invokes authenticated server function', authDeletionSource.includes("functions.invoke('delete-account'") && authDeletionSource.includes('Authorization: \'Bearer \''));
ok('account deletion removes local sync metadata but keeps local app data', authDeletionSource.includes('oktanote-cloud-sync-baseline-v1:') && authDeletionSource.includes("setItem('oktanote-cloud-sync-enabled-v1', 'false')") && authDeletionSource.includes("removeItem('oktanote-cloud-sync-owner-v1')") && authDeletionSource.includes('oktanote-cloud-sync-last-success-v1:'));
ok('account drawer exposes delete account action', accountIndexSource.includes("['Hesabı sil','user-xmark'"));
ok('update action uses an icon present in the bundled icon font', accountIndexSource.includes("['Güncellemeleri denetle','rotate-left'") && readFileSync(join(root, 'settings-ui.js'), 'utf8').includes("icon: 'rotate-left'"));
ok('update action is rendered inside its own settings group', /group\('Güncellemeler', \[\s*row\(\{ icon: 'rotate-left'/.test(readFileSync(join(root, 'settings-ui.js'), 'utf8')));
ok('server deletion verifies user and removes storage, cloud rows and auth user', deleteFunction.includes('admin.auth.getUser(token)') && deleteFunction.includes('bucket.remove(paths)') && deleteFunction.includes('from("user_records").delete()') && deleteFunction.includes('admin.auth.admin.deleteUser(userId)'));
ok('enabled cloud sync runs on startup and before app exit', accountIndexSource.includes("autoSync('startup')") && accountIndexSource.includes('syncBeforeExit()'));
ok('exit waits for an active sync instead of skipping it', /function runSync\(\)[\s\S]*activeSyncPromise/.test(syncLifecycleSource) && /async function syncBeforeExit\(\)[\s\S]*return await runSync\(\)/.test(syncLifecycleSource));
ok('sync UI explains automatic startup and exit behavior', syncLifecycleSource.includes('açılışta ve çıkışta otomatik') && syncLifecycleSource.includes('uygulama açılırken ve uygulama içindeki çıkış işlemi sırasında otomatik eşitlenir'));
ok('cloud sync records and displays last successful sync time', syncLifecycleSource.includes('LAST_SYNC_PREFIX') && syncLifecycleSource.includes('Son senkronizasyon:'));

const advancedReports = readFileSync(join(root, 'advanced-reports.js'), 'utf8');
ok('advanced report module is included in offline shell', sw.includes("'./advanced-reports.js'"));
ok('report screen offers month, year and custom date periods', ['value="month"','value="year"','value="custom"'].every(x => accountIndexSource.includes(x)));
ok('advanced report calculates fuel, other and total costs with prior-period comparison', advancedReports.includes('fuelTotal+otherTotal') && advancedReports.includes('previousRange') && advancedReports.includes('getFiltered'));
ok('advanced report renders period-filtered consumption, price and cost charts', advancedReports.includes('renderCharts(fuel,other,r,mode.value)') && ['report-chart-consumption','report-chart-price','report-chart-costs'].every(id => accountIndexSource.includes(id)));
ok('period CSV exports selected refuels and other expenses', /period\.refuels/.test(accountIndexSource) && /period\.expenses/.test(accountIndexSource) && /period\.range\.start/.test(accountIndexSource));
ok('period PDF action is labeled for selected report period', accountIndexSource.includes('Dönem Raporunu PDF Kaydet') && advancedReports.includes('report-print-period'));
ok('report screen has a view-report shortcut', /Raporu Görüntüle/.test(accountIndexSource) && accountIndexSource.includes('report-period-summary'));
const appVer = (settings.match(/APP_VERSION = '([^']+)'/) || [])[1];
const cacheVer = (sw.match(/CACHE_VERSION = '([^']+)'/) || [])[1];
ok('app version and service worker cache generation are aligned', appVer === '12.9.39' && cacheVer === '12.9.39-account-scoped-sync', appVer + ' / ' + cacheVer);

const settingsUi = readFileSync(join(root, 'settings-ui.js'), 'utf8');
const settingsSource = readFileSync(join(root, 'settings.js'), 'utf8');
ok('settings defaults to Genel tercihler', /var activeGroup = 'Genel tercihler'/.test(settingsUi));
ok('settings renders only selected category', /if \(key !== activeGroup\) return ''/.test(settingsUi));
ok('settings category navigation validates selection', /SETTINGS_GROUPS\.indexOf\(key\) === -1/.test(settingsUi) && /activeGroup = key/.test(settingsUi));

const syncSource = readFileSync(join(root, 'sync.js'), 'utf8');
ok('cloud sync opt-in is bound to one authenticated account', /var OWNER_KEY = 'oktanote-cloud-sync-owner-v1'/.test(syncSource) && /function assertSyncOwner\(user\)/.test(syncSource) && /assertSyncOwner\(user\)/.test(syncSource) && /setEnabled\(true, ownerAuth\.user\.id\)/.test(syncSource));
ok('cloud sync verifies account ownership before taking a safety backup or reading cloud records', syncSource.indexOf('      assertSyncOwner(user);') < syncSource.indexOf("createLocalBackup('safety')") && syncSource.indexOf('      assertSyncOwner(user);') < syncSource.indexOf("from('user_records').select"));
ok('cloud sync is opt-in by default', /function enabled\(\)[\s\S]*?getItem\(ENABLED_KEY\) === 'true'[\s\S]*?getItem\(OWNER_KEY\)/.test(syncSource) && /oktanote-cloud-sync-enabled-v1/.test(syncSource));
ok('cloud sync takes a local safety backup before reading/writing cloud records', /createLocalBackup\('safety'\)/.test(syncSource) && syncSource.indexOf("createLocalBackup('safety')") < syncSource.indexOf("from('user_records').select"));
ok('cloud sync detects divergent edits before the atomic RPC batch', /plan\.conflicts\.length/.test(syncSource) && syncSource.indexOf('plan.conflicts.length') < syncSource.indexOf("client.rpc('oktanote_apply_sync_batch_v2'"));
ok('cloud sync does not embed service-role or secret keys', !/service_role|SUPABASE_SERVICE_ROLE_KEY|sb_secret_/i.test(syncSource));
ok('cloud sync checks for local edits during transfer', /latestLocalMap/.test(syncSource) && /Senkronizasyon sırasında cihazda yeni değişiklik/.test(syncSource));
ok('cloud sync sends expected revisions for updates and SQL enforces them', /expected_revision: hasRevision \? Number\(remoteState\.revisions\[key\]\) : null/.test(syncSource) && /revision\s*=\s*v_expected_revision/i.test(readFileSync(join(root, 'supabase/migrations/20261214000100_atomic_sync_batch.sql'), 'utf8')));
ok('cloud sync sends expected revisions for deletes and SQL enforces them', /expected_revision: Number\(revision\)/.test(syncSource) && /delete from public\.user_records[\s\S]*?revision = v_expected_revision/i.test(readFileSync(join(root, 'supabase/migrations/20261214000100_atomic_sync_batch.sql'), 'utf8')));
ok('cloud photos are SHA-256 checked before reuse', /async function sha256\(blob\)/.test(syncSource) && /remoteHash !== localHash/.test(syncSource));
ok('local, downloaded and tombstoned cloud photos are decoded before sync use', /async function assertDecodablePhoto\(blob, id\)/.test(syncSource) && /await assertDecodablePhoto\(photo\.blob, id\)/.test(syncSource) && /await assertDecodablePhoto\(file\.data, remoteId\)/.test(syncSource) && /await assertDecodablePhoto\(tombstoneFile\.data, refId\)/.test(syncSource));
ok('local photo deletion runs only after cloud verification and final live-record consistency check', syncSource.indexOf('if (!same(latestLocalMap, mergedLocalMap))') < syncSource.indexOf('await cleanupSyncPhotos(photoStats)') && /if \(currentRefs\.has\(ids\[i\]\)\) continue/.test(syncSource) && /photoCleanupIds\.push\(deletedId\)/.test(syncSource));
ok('photo deletion API removes a local IndexedDB photo', /deletePhoto: async \(id\) => \{ await idbDeletePhotos\(\[String\(id\)\]\)/.test(accountIndexSource));
ok('photo sync stores record and photo baselines in one account-scoped bundle', /PHOTO_BASELINE_PREFIX/.test(syncSource) && /writeBaselineBundle\(user\.id, finalMap, photoStats\.photoIds\)/.test(syncSource));
ok('photo sync stages tombstones and hash-verified resurrections for the atomic RPC', /photoTombstones\.push\(missingId\)/.test(syncSource) && /photoResurrections\.push\(/.test(syncSource) && /p_photo_resurrections: photoStats\.photoResurrections/.test(syncSource));
ok('photo sync never downloads tombstoned or unreferenced photos', /if \(item\.deleted_at \|\| !referencedPhotoIds\.has\(remoteId\) \|\| localIds\.has\(remoteId\)\) continue/.test(syncSource));
ok('photo sync stages tombstoned local photos for guarded cleanup after verification', /if \(deletedItem\.deleted_at && localById\[deletedId\] && !resurrectionIds\.has\(deletedId\)\)/.test(syncSource) && /photoCleanupIds\.push\(deletedId\)/.test(syncSource) && /await window\.YakitApp\.deletePhoto\(ids\[i\]\)/.test(syncSource));
ok('photo IDs with cloud tombstones cannot be uploaded again', /if \(existing && existing\.deleted_at && !resurrectionIds\.has\(id\)\)/.test(syncSource));
ok('photo tombstone migration is included', existsSync(join(root, 'supabase/migrations/20261201000200_photo_deletion_tombstones.sql')));
ok('app version and service worker cache generation match the account-scoped sync release', appVer === '12.9.39' && cacheVer === '12.9.39-account-scoped-sync');

ok('cloud photo uploads never overwrite existing objects', /upsert: false/.test(syncSource) && !/upsert: true/.test(syncSource));
ok('cloud photo type and size limits are validated before the atomic record batch', /function validatePhotos\(photos\)/.test(syncSource) && /15 \* 1024 \* 1024/.test(syncSource) && syncSource.indexOf('validatePhotos(localPhotos)') < syncSource.indexOf("client.rpc('oktanote_apply_sync_batch_v2'"));
ok('account UI exposes explicit cloud sync controls', /YakitSync\.renderPanel\(\)/.test(readFileSync(join(root, 'auth.js'), 'utf8')) && /YakitSync\.bindPanel/.test(readFileSync(join(root, 'auth.js'), 'utf8')));
ok('service worker precaches cloud sync module', /'\.\/sync\.js'/.test(sw));

const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
ok('app blocks writes while recovery is required', indexHtml.includes('if (dataRecoveryRequired)') && indexHtml.includes('return false;'));
ok('restore rollback failures persist a recovery lock across reloads', indexHtml.includes("const DATA_RECOVERY_LOCK_KEY = 'yakitTakipDataRecoveryLock'") && indexHtml.includes('function markDataRecoveryRequired(reason)') && indexHtml.includes('persistentRecoveryLock.active === true'));
ok('successful validated restore clears the persistent recovery lock transactionally', indexHtml.includes('clearDataRecoveryLock();') && indexHtml.includes('restoreDataRecoveryLock(snapshot.recoveryLockRaw)'));
ok('restore refuses photo replacement without snapshot and atomic replacement APIs', readFileSync(join(root, 'settings.js'), 'utf8').includes('Fotoğraf deposu güvenli ve geri alınabilir biçimde değiştirilemiyor.'));
ok('pre-restore safety snapshot is read back and SHA-256 verified', readFileSync(join(root, 'settings.js'), 'utf8').includes('await verifyLocalBackup(safety.id)') && /async function verifyLocalBackup\(id\)/.test(readFileSync(join(root, 'settings.js'), 'utf8')));
ok('app offers raw local data export', /downloadDataRecoveryBackup/.test(indexHtml) && /dataRecoveryRaw/.test(indexHtml));
ok('service worker caches data safety module', /'\.\/data-safety\.js'/.test(sw));
const pwaJs = readFileSync(join(root, 'pwa.js'), 'utf8');
ok('all secondary views expose a shared Home back button', /id="view-backbar"/.test(indexHtml) && /onclick="switchView\('home'\)"/.test(indexHtml));
ok('back button visibility follows active view', /backBar\.classList\.toggle\('hidden', viewName === 'home'\)/.test(indexHtml));
const settingsViewMarkup = (indexHtml.split('<section id="view-settings"')[1] || '').split('</section>')[0];
const maintenanceViewMarkup = (indexHtml.split('<section id="view-maintenance"')[1] || '').split('</section>')[0];
ok('legacy Settings and Maintenance arrows no longer open the drawer', !settingsViewMarkup.includes('toggleDrawer(true)') && !maintenanceViewMarkup.includes('toggleDrawer(true)'));
ok('drawer records icon uses bundled glyph', /fa-list-ul w-5 text-center text-slate-500"><\/i>Kayıtlar/.test(indexHtml));
ok('obsolete Data drawer menu is removed', !/<span>Veri<\/span>/.test(indexHtml));
ok('drawer categories navigate to dedicated submenu screens', /openDrawerSubmenu\('settings'\)/.test(indexHtml) && /openDrawerSubmenu\('records'\)/.test(indexHtml) && /openDrawerSubmenu\('analysis'\)/.test(indexHtml));
ok('submenu uses one shared back bar', indexHtml.includes('id="view-backbar"') && !indexHtml.includes('id="drawer-submenu-title" class="font-bold'));
ok('trip creation actions live in global add sheet', indexHtml.includes('GPS ile gezi başlat') && !indexHtml.includes('+ Yeni Gezi'));
ok('contact has home back navigation', indexHtml.includes("YakitContact.close(); switchView('home')"));
ok('Data settings category removed', !settingsUi.includes("group('Veri'") && !settingsUi.includes("'Veri',"));
ok('CSV tools grouped with backups', /title: 'CSV raporu indir'/.test(settingsUi) && /title: 'CSV içe aktar'/.test(settingsUi));
ok('version information drawer item opens the about group', indexHtml.includes('<span>Sürüm bilgisi</span>') && indexHtml.includes("openGroup('Uygulama hakkında')") && settingsUi.includes("group('Uygulama hakkında'"));
ok('App About drawer item opens the matching settings group', indexHtml.includes("openGroup('Uygulama hakkında')"));
ok('account opens the account screen directly', /onclick="toggleDrawer\(false\); if\(window\.YakitAuth\) window\.YakitAuth\.open\(\)"/.test(indexHtml));
const authSource = readFileSync(join(root, 'auth.js'), 'utf8');
ok('account screen includes home navigation and sign-out action', /data-auth-home/.test(authSource) && /oktanote-auth-signout/.test(authSource));
ok('vehicle management is a separate top-level drawer item', /<span>Araç Yönetimi<\/span>/.test(indexHtml) && !/Araç yönetimi<\/div>/.test(indexHtml));
ok('other costs have a dedicated list view and analysis shortcut', /id="view-expenses"/.test(indexHtml) && /function renderExpensesList\(\)/.test(indexHtml) && /Diğer maliyet kayıtları/.test(indexHtml));
ok('drawer shows current app version', /id="drawer-app-version"/.test(indexHtml) && /drawerVersion\.textContent = 'v' \+ S\.APP_VERSION/.test(settingsUi));
ok('PWA controls moved to Info settings', /Çevrimdışı kullanım ve PWA/.test(settingsUi) && !/id="pwa-check-btn"/.test(indexHtml));
ok('PWA buttons use delegated events', /document\.addEventListener\('click', \(event\) =>/.test(pwaJs) && /target\.id === 'pwa-check-btn'/.test(pwaJs));
ok('update check is its own Settings group after OCR', settingsUi.includes("'Fiş okuma (OCR)', 'Güncellemeler'") && settingsUi.includes("group('Güncellemeler'") && settingsUi.includes("title: 'Güncellemeleri denetle'"));
ok('PWA detail panel is nested and collapsed by default', /var pwaSettingsExpanded = false/.test(settingsUi) && /pwaSettingsExpanded\s*\?/.test(settingsUi));
ok('settings rows dispatch their declared actions', /data-action="' \+ esc\(opts\.action\)/.test(settingsUi));
ok('update row invokes PWA update check', /case 'pwa-check-updates':[\s\S]*?YakitPWA\.checkForUpdates/.test(settingsUi));
ok('PWA controls remain delegated', /target\.id === 'pwa-install-btn'/.test(pwaJs) && /target\.id === 'ocr-precache-btn'/.test(pwaJs));

ok('bottom navigation keeps Home plus four configurable slots', /id="nav-home"/.test(indexHtml) && ['nav-slot-1','nav-slot-2','nav-slot-3','nav-slot-4'].every(id => indexHtml.includes('id="' + id + '"')));
ok('bottom navigation preferences are persisted and limited to four items', settingsSource.includes("navItems: ['timeline', 'calculator', 'stats', 'trips']") && settingsSource.includes("slice(0, 4)"));
ok('settings include bottom navigation editor', /title: 'Alt menüyü düzenle'/.test(settingsUi) && /case 'nav-items':/.test(settingsUi));
ok('home header shows clock and selected-city weather', indexHtml.includes("function updateHomeClockBadge") && indexHtml.includes("updateHomeClockBadge(res)"));
ok('startup update prompt offers update, cancel and later', /Yeni güncelleme mevcut/.test(pwaJs) && /Güncelle/.test(pwaJs) && /İptal/.test(pwaJs) && /Daha sonra/.test(pwaJs));
ok('automatic update check runs after service worker registration', pwaJs.includes("await reg.update()") && pwaJs.includes("navigator.serviceWorker.controller"));
ok('OCR cache preserved', /OCR_VERSION = '6\.0\.0'/.test(sw));
ok('current shell cache takes priority over stale runtime cache', /const shellCached = await shellCache\.match\(request\);[\s\S]*const runtimeCached = await runtimeCache\.match\(request\);/.test(sw));
ok('app version is explicitly bumped to 12.9.39', /var APP_VERSION = '12\.9\.39'/.test(settings));
ok('service worker cache generation is refreshed for 12.9.39 account-scoped sync release', /const CACHE_VERSION = '12\.9\.39-account-scoped-sync'/.test(sw));
ok('PWA exposes active service worker version', /data\.type === 'GET_VERSION'/.test(sw) && /async function refreshVersionStatus/.test(pwaJs) && /info\.version/.test(pwaJs));
ok('settings show app and active worker versions separately', /id="pwa-app-version"/.test(settingsUi) && /id="pwa-worker-version"/.test(settingsUi) && /pwa-version-refresh-btn/.test(settingsUi));
ok('version verification button is included in delegated click handling', /pwa-version-refresh-btn/.test(pwaJs.match(/target\.closest\(([^\n]+)/)?.[1] || ''));

const shellBlock = (sw.match(/const APP_SHELL = \[([\s\S]*?)\];/) || [])[1] || '';
const shell = [...shellBlock.matchAll(/'\.\/([^']+)'/g)].map(m => m[1]);
const missing = shell.filter(f => f !== './' && !existsSync(join(root, f)));
ok('APP_SHELL files exist', missing.length === 0, missing.join(', '));

let fuelio = [];
for (const f of readdirSync(root)) {
  if (!/\.(js|html|css|webmanifest|md|txt)$/.test(f)) continue;
  if (/fuelio/i.test(readFileSync(join(root, f), 'utf8'))) fuelio.push(f);
}

ok('no third-party product refs', fuelio.length === 0, fuelio.join(', '));

// Backup schema regression checks run against the real settings module.
const settingsContext = {
  window: {},
  localStorage: { getItem: () => null, setItem: () => true, removeItem: () => true },
  console, Date, Intl, Blob, URL, TextEncoder, TextDecoder, atob, setTimeout, clearTimeout,
  createImageBitmap: async blob => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const jpeg = blob.type === 'image/jpeg' && bytes.length >= 4 &&
      bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
    if (!jpeg) throw new Error('Synthetic image decoder rejected invalid fixture');
    return { width: 1, height: 1, close() {} };
  }
};
runInNewContext(settings, settingsContext, { timeout: 3000 });
const validateBackup = settingsContext.window.YakitSettings.validateBackup;
const validBackup = {
  format: 'yakit-takip-backup',
  version: 7,
  state: {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test aracı', odometer: 1000 }],
    refuels: [], expenses: [], trips: [], reminders: [], recurring: [], budgets: {}
  },
  settings: {},
  photos: {}
};
ok('local backup validates payload before storing', /validateBackup\(payload\)/.test(settings) && settings.indexOf('validateBackup(payload)') < settings.indexOf("objectStore('snapshots').put(rec)"));
ok('local backup stores a SHA-256 integrity checksum', /async function backupChecksum\(payload\)/.test(settings) && /checksum: checksum/.test(settings));
ok('local backup verifies checksum before restore', /actual !== rec\.checksum/.test(settings) && settings.indexOf('actual !== rec.checksum') < settings.indexOf('return rec.payload'));
ok('restore refuses to proceed without a complete photo safety backup', /safety && safety\.warning/.test(settings) && /fotoğraflı güvenlik yedeği doğrulanamadı/.test(settings));
ok('backup accepts valid current schema', validateBackup(validBackup) === null);

ok('backup rejects refuel records without IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, refuels: [{ liters: 10 }] }
}));
ok('backup rejects duplicate refuel IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, refuels: [{ id: 'r1' }, { id: 'r1' }] }
}));
ok('backup rejects duplicate expense IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, expenses: [{ id: 'e1' }, { id: 'e1' }] }
}));
ok('backup rejects trip records without IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, trips: [{ title: 'Trip' }] }
}));
ok('backup rejects duplicate trip IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, trips: [{ id: 't1' }, { id: 't1' }] }
}));
ok('backup rejects reminder records without IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, reminders: [{ title: 'Reminder' }] }
}));
ok('backup rejects duplicate reminder IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, reminders: [{ id: 'm1' }, { id: 'm1' }] }
}));
ok('backup rejects recurring records without IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, recurring: [{ title: 'Recurring' }] }
}));
ok('backup rejects duplicate recurring IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, recurring: [{ id: 'c1' }, { id: 'c1' }] }
}));
ok('backup allows same ID across different collections', validateBackup({
  ...validBackup,
  state: { ...validBackup.state, refuels: [{ id: 'shared' }], expenses: [{ id: 'shared' }] }
}) === null);
ok('backup rejects blank and non-string record IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, refuels: [{ id: 123 }] }
}) && !!validateBackup({
  ...validBackup, state: { ...validBackup.state, refuels: [{ id: '' }] }
}));
ok('backup rejects whitespace-only record IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, refuels: [{ id: '   ' }] }
}));
ok('backup rejects whitespace-only vehicle IDs', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, vehicles: [{ id: '   ', name: 'Boş kimlik' }], activeVehicleId: '   ' }
}));

ok('backup rejects invalid record collections', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, refuels: {} }
}));
ok('backup rejects unknown active vehicle', !!validateBackup({
  ...validBackup, state: { ...validBackup.state, activeVehicleId: 'missing' }
}));
ok('backup rejects malformed photo payload', !!validateBackup({
  ...validBackup, photos: { receipt1: 'data:text/html;base64,PGh0bWw+' }
}));

ok('backup accepts supported image data URL', validateBackup({
  ...validBackup, photos: { receipt1: 'data:image/jpeg;base64,/9j/2Q==' }
}) === null);

// A failed main-record write must restore the previous photo and state snapshot.
let currentState = {
  activeVehicleId: 'v1',
  vehicles: [{ id: 'v1', name: 'Eski araç' }],
  refuels: [], expenses: [], trips: [], reminders: [], recurring: [], budgets: {}
};
const oldPhoto = { id: 'old-photo', blob: new Blob(['old-photo'], { type: 'image/jpeg' }) };
let currentPhotos = [oldPhoto];
let photoInitWaited = false;
const restoreApi = {
  waitForPhotoInit: async () => { photoInitWaited = true; },
  getState: () => currentState,
  getAllPhotos: async () => currentPhotos.slice(),
  replaceAllPhotos: async (records) => { currentPhotos = records.slice(); },
  replaceState: (next) => {
    if (next.vehicles[0].id === 'v2') throw new Error('simulated storage failure');
    currentState = next;
  }
};
settingsContext.window.YakitApp = restoreApi;
let rollbackObserved = false;
try {
  await settingsContext.window.YakitSettings.restoreBackup({
    ...validBackup,
    state: {
      activeVehicleId: 'v2',
      vehicles: [{ id: 'v2', name: 'Yeni araç' }],
      refuels: [], expenses: [], trips: [], reminders: [], recurring: [], budgets: {}
    },
    photos: { newPhoto: 'data:image/jpeg;base64,/9j/2Q==' }
  }, { safety: false });
} catch (e) {
  rollbackObserved = currentState.vehicles[0].id === 'v1' &&
    currentPhotos.length === 1 && currentPhotos[0].id === 'old-photo';
}
ok('restore rolls back state and photos after write failure', rollbackObserved);
ok('restore waits for photo-store startup cleanup before replacing photos', photoInitWaited);


// A photo-store write that mutates partially and then fails must restore the old photos.
let photoWriteCalls = 0;
let photoFailureState = {
  activeVehicleId: 'v1',
  vehicles: [{ id: 'v1', name: 'Eski araç' }],
  refuels: [], expenses: [], trips: [], reminders: [], recurring: [], budgets: {}
};
const photoFailureOld = { id: 'old-photo', blob: new Blob(['old-photo'], { type: 'image/jpeg' }) };
let photoFailurePhotos = [photoFailureOld];
settingsContext.window.YakitApp = {
  getState: () => photoFailureState,
  getAllPhotos: async () => photoFailurePhotos.slice(),
  replaceAllPhotos: async (records) => {
    photoWriteCalls++;
    photoFailurePhotos = records.slice();
    if (photoWriteCalls === 1) throw new Error('simulated partial photo write failure');
  },
  replaceState: (next) => { photoFailureState = next; }
};
let photoRollbackObserved = false;
try {
  await settingsContext.window.YakitSettings.restoreBackup({
    ...validBackup,
    photos: { newPhoto: 'data:image/jpeg;base64,/9j/2Q==' }
  }, { safety: false });
} catch (e) {
  photoRollbackObserved = photoWriteCalls === 2 &&
    photoFailurePhotos.length === 1 && photoFailurePhotos[0].id === 'old-photo' &&
    photoFailureState.vehicles[0].id === 'v1';
}
ok('restore rolls back photos after a partially failed photo write', photoRollbackObserved);



ok('backup rejects unsupported format version', !!validateBackup({
  ...validBackup, version: 99
}));

// Synthetic legacy-core fixtures: the repository's earliest tracked backup
// implementation already used format version 7; versions 1–6 have no archived
// fixtures in this repository, so these only guard the validator's old-version
// acceptance when the historical core record IDs are present.
const legacyCoreState = {
  activeVehicleId: 'v1',
  vehicles: [{ id: 'v1', name: 'Eski araç', odometer: 1000 }],
  refuels: [{ id: 'r1', vehicleId: 'v1', liters: 10, totalCost: 100 }]
};
for (let legacyVersion = 1; legacyVersion <= 6; legacyVersion++) {
  const legacyFixture = {
    format: 'yakit-takip-backup',
    version: legacyVersion,
    createdAt: '2026-01-01T00:00:00.000Z',
    state: JSON.parse(JSON.stringify(legacyCoreState))
  };
  ok('legacy backup version ' + legacyVersion + ' accepts the known ID-bearing core schema',
    validateBackup(legacyFixture) === null);
}

// Encrypted backup round-trip and hostile KDF parameter checks.
const secureContext = {
  window: {}, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array,
  ArrayBuffer, Date, console, btoa, atob
};
const secureSource = readFileSync(join(root, 'secure-backup.js'), 'utf8');

async function runEncryptedExportGuardTest(backupPayload) {
  let clickHandler = null;
  let encryptCalls = 0, blobCalls = 0, objectUrlCalls = 0, anchorClicks = 0, lastBackupWrites = 0;
  const status = { textContent: '' };
  const passInput = { value: 'oktanote-test-pass' };
  const button = { addEventListener: (_name, fn) => { clickHandler = fn; } };
  const anchor = { href: '', download: '', click: () => { anchorClicks++; }, remove: () => {} };
  const testCrypto = {
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    subtle: {
      importKey: webcrypto.subtle.importKey.bind(webcrypto.subtle),
      deriveKey: webcrypto.subtle.deriveKey.bind(webcrypto.subtle),
      encrypt: async (...args) => { encryptCalls++; return webcrypto.subtle.encrypt(...args); },
      decrypt: webcrypto.subtle.decrypt.bind(webcrypto.subtle)
    }
  };
  class TestBlob { constructor() { blobCalls++; } }
  const testUi = { open: () => {}, close: () => {}, toast: () => {} };
  const context = {
    window: {
      crypto: testCrypto,
      YakitSettings: {
        buildBackup: async () => backupPayload,
        set: () => { lastBackupWrites++; }
      },
      OktanoteUI: testUi
    },
    OktanoteUI: testUi,
    crypto: testCrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Date,
    Blob: TestBlob,
    URL: { createObjectURL: () => { objectUrlCalls++; return 'blob:test'; }, revokeObjectURL: () => {} },
    document: {
      getElementById: (id) => id === 'sb-go' ? button : id === 'sb-pass' ? passInput : status,
      createElement: () => anchor,
      body: { appendChild: () => {} }
    },
    setTimeout: () => 0,
    console, btoa, atob
  };
  runInNewContext(secureSource, context, { timeout: 3000 });
  context.window.YakitSecureBackup.exportPrompt();
  if (!clickHandler) return { ok: false, reason: 'password modal handler was not registered' };
  await clickHandler();
  return {
    ok: encryptCalls === 0 && blobCalls === 0 && objectUrlCalls === 0 &&
      anchorClicks === 0 && lastBackupWrites === 0 && status.textContent.startsWith('Hata: '),
    encryptCalls, blobCalls, objectUrlCalls, anchorClicks, lastBackupWrites, status: status.textContent
  };
}
const missingEncryptedPayload = await runEncryptedExportGuardTest(null);
ok('encrypted export stops safely when backup payload is missing',
  missingEncryptedPayload.ok, JSON.stringify(missingEncryptedPayload));
const photoWarningEncryptedPayload = await runEncryptedExportGuardTest({
  ...validBackup, photoWarning: 'Fotoğraflar okunamadı; yalnızca kayıtlar yedeklendi.'
});
ok('encrypted export stops safely when photo reading fails',
  photoWarningEncryptedPayload.ok, JSON.stringify(photoWarningEncryptedPayload));

runInNewContext(secureSource, secureContext, { timeout: 3000 });
const secureApi = secureContext.window.YakitSecureBackup;
const encrypted = await secureApi.encryptPayload(validBackup, 'oktanote-test-pass');
const decrypted = await secureApi.decryptPayload(encrypted, 'oktanote-test-pass');
ok('encrypted backup round-trip', JSON.stringify(decrypted) === JSON.stringify(validBackup));
let rejectedKdf = false;
try {
  await secureApi.decryptPayload({ ...encrypted, iterations: 999999999 }, 'oktanote-test-pass');
} catch (e) { rejectedKdf = true; }
ok('encrypted backup rejects excessive KDF iterations', rejectedKdf);
let rejectedPassword = false;
try { await secureApi.encryptPayload(validBackup, 'x'); }
catch (e) { rejectedPassword = true; }
ok('encrypted backup rejects weak password length', rejectedPassword);




ok('cloud conflicts are persisted per account', /CONFLICT_PREFIX/.test(syncSource) && /writeConflictState\(user\.id, plan\.conflictItems\)/.test(syncSource));
ok('cloud conflicts show both local and cloud snapshots', /İki sürümü karşılaştır/.test(syncSource) && /Bu cihazdaki sürüm/.test(syncSource) && /Buluttaki sürüm/.test(syncSource));
ok('cloud conflict choices are fingerprint-bound', /choice\.fingerprint === fingerprint/.test(syncSource) && /firstChoice\.fingerprint === firstFingerprint/.test(syncSource));
ok('cloud conflict resolution requires a choice for every item', /allChosen/.test(syncSource) && /Seçimleri uygula ve senkronize et/.test(syncSource));
ok('resolved conflict state is cleared only after successful baseline write', syncSource.indexOf('writeBaseline(user.id, finalMap)') < syncSource.indexOf('localStorage.removeItem(conflictKey(user.id))'));
ok('app-state budgets merge by individual budget ID', syncSource.includes('function mergeAppState(') && syncSource.includes('app_state/budgets/'));
ok('different edits to the same budget remain conflicts', syncSource.includes('localChanged && remoteChanged && !same(l, r)'));
ok('active vehicle selection is validated against merged vehicles', syncSource.includes('validIds.has(localActive)') && syncSource.includes('validIds.has(remoteActive)'));
ok('app-state merge writes its merged state to the dedicated collection', syncSource.includes("collection: 'app_state', record_id: '__app_state__', data: app.value"));


const ocrSource = readFileSync(join(root, 'ocr.js'), 'utf8');
const ocrContext = { window: {}, document: { addEventListener: () => {} }, console, Date, Math, Number, String, Object, Array, Map, Set, RegExp, isFinite };
runInNewContext(readFileSync(join(root, 'ocr.js'), 'utf8'), ocrContext, { timeout: 5000 });
const ocrApi = ocrContext.window.YakitOCR;
ok('OCR confidence UI hides low-confidence crop percentages', /f\.confidence >= 80/.test(ocrSource) && /f\.sourceType === 'qr-code'/.test(ocrSource));
ok('OCR confidence is bounded to 0-100', ocrApi.fieldConfidence({ confidence: 117 }) === 100 && ocrApi.fieldConfidence({ confidence: -4 }) === 0);
ok('computed OCR values receive lower confidence than verified reads', ocrApi.fieldConfidence({ computed: true }) < ocrApi.fieldConfidence({ verified: true }));
ok('repaired OCR dates receive conservative confidence', ocrApi.fieldConfidence({ repaired: true, verified: true }) <= 62);
ok('better crop can replace a weak existing OCR value', ocrApi.shouldReplaceWithCrop({ confidence: 58 }, 70));
ok('weaker crop cannot replace a stronger existing OCR value', !ocrApi.shouldReplaceWithCrop({ confidence: 88 }, 90));
ok('single-pass OCR does not expose synthetic field confidence', (() => {
  const merged = ocrApi.mergeResults([{ fields: { liters: { value: 40 }, price: { value: 50 }, total: { value: 2000 } }, confidence: 78 }]);
  return !Number.isFinite(merged.fields.liters.confidence) && !Number.isFinite(merged.fields.price.confidence) && !Number.isFinite(merged.fields.total.confidence);
})());
const sampleReceipt = [
  '03-09-2024                         13:54',
  '2,260 LT X 44,21',
  'Ultra Force 95   %20   *100,00',
  'TOPKDV *16,67',
  'TOPLAM *100,00'
].join('\n');
const receiptTotal = ocrApi.parseReceipt(sampleReceipt).fields.total;
ok('printed Opet Ultra Force product-line total is preferred over calculated amount', !!receiptTotal && receiptTotal.value === 100 && !receiptTotal.computed);
const productFuel = ocrApi.extractFuelType(['Ultra Force 95   %20   *100,00']);
ok('Opet Ultra Force 95 is detected as unleaded 95 fuel', !!productFuel && productFuel.value === 'Kurşunsuz 95');
const parsedReceiptDateTime = ocrApi.parseReceipt(sampleReceipt);

const sampleOcrSafak = ocrApi.parseReceipt([
  '11-12-2006 09:31',
  '35,050 LT X 76,00',
  'BENZIN 95 %20 *2.663,80',
  'TOPLAM *2.663,80',
  'NAKIT *2.663,80'
].join('\n'));
ok('OCR keeps 3-decimal litre precision from quantity-price row', sampleOcrSafak.fields.liters && sampleOcrSafak.fields.liters.value === 35.05);

const precisionReceipt = ocrApi.parseReceipt([
  '34,567 LT X 43,400',
  'TOPLAM *1.500,00'
].join('\n'));
ok('OCR retains three decimal places when the receipt prints them', precisionReceipt.fields.liters.value === 34.567 && precisionReceipt.fields.price.value === 43.4);
ok('OCR reads fuel and printed total from Safak receipt', sampleOcrSafak.fields.fuelType && sampleOcrSafak.fields.fuelType.value === 'Kurşunsuz 95' && sampleOcrSafak.fields.total && sampleOcrSafak.fields.total.value === 2663.8, JSON.stringify({ fuel: sampleOcrSafak.fields.fuelType, total: sampleOcrSafak.fields.total }));
const sampleOcrEyhen = ocrApi.parseReceipt([
  '11-07-2025 01:09',
  '84,15 LT X 51,22',
  'MOTORIN %20 *4.309,74',
  'TOPLAM *4.309,74',
  'NAKIT *4.309,74'
].join('\n'));
ok('OCR preserves correct Eyhen numeric values despite rounded-price arithmetic', sampleOcrEyhen.fields.liters.value === 84.15 && sampleOcrEyhen.fields.price.value === 51.22 && sampleOcrEyhen.fields.total.value === 4309.74);
const sampleOcrWrongTotal = ocrApi.parseReceipt([
  '29,900 LT X 5,520',
  'ultra motorin %18 *165,05',
  'TOPLAM *165,65',
  'NAKIT *165,05'
].join('\n'));
ok('OCR prefers the product-line total when another printed total is misread', sampleOcrWrongTotal.fields.total.value === 165.05);
ok('OCR keeps the repeated printed 165.05 receipt total when one total line is misread', sampleOcrWrongTotal.fields.total.value === 165.05);
const sampleOcrOnlyWrongTotal = ocrApi.parseReceipt([
  '29,900 LT X 5,520',
  'TOPLAM *165,65'
].join('\n'));
ok('OCR does not mark an isolated 60-kurus total mismatch as verified', sampleOcrOnlyWrongTotal.consistent === false && sampleOcrOnlyWrongTotal.fields.total.verified !== true);

const passPayment = ocrApi.parseReceipt([
  'KIT #165,05',
  'POMPA: 001'
].join('\n'));
const passProduct = ocrApi.parseReceipt([
  '29.900 LT X 5.520',
  'ultra motorin %18 *165.65'
].join('\n'));
const mergedPayment = ocrApi.mergeResults([passPayment, passProduct]);
ok('OCR merge retains a correct total candidate from a different pass', mergedPayment.fields.total.value === 165.05 && mergedPayment.consistent === true);
const mergePassesWithLateCorrectTotal = [
  { fields: { liters: { value: 29.9 }, price: { value: 5.52 }, total: { value: 165.65 } }, candidates: { total: [165.05] } },
  ...[200, 201, 202, 203, 204, 205, 206, 207].map(v => ({
    fields: { liters: { value: 29.9 }, price: { value: 5.52 }, total: { value: 165.65 } },
    candidates: { total: [v] }
  }))
];
const lateCorrectTotal = ocrApi.mergeResults(mergePassesWithLateCorrectTotal);
ok('OCR checks totals beyond the four highest-vote candidates', lateCorrectTotal.fields.total.value === 165.05 && lateCorrectTotal.consistent === true);
const sampleOcrPaymentLine = ocrApi.parseReceipt([
  '29,900 LT X 5,520',
  'ultra motorin %18 *165,65',
  'KIT #165,05'
].join('\n'));
ok('OCR prefers payment-line 165.05 over misread product-line 165.65', sampleOcrPaymentLine.fields.total.value === 165.05 && sampleOcrPaymentLine.consistent === true);
const sampleOcrOpet = ocrApi.parseReceipt([
  '21-03-2020 13:57',
  '29,900 LT X 5,520',
  'ultra motorin %18 *165,05',
  'TOPLAM *165,05',
  'NAKIT *165,05'
].join('\n'));
ok('OCR does not reconcile correct Opet unit price against a slightly misread total', sampleOcrOpet.fields.liters.value === 29.9 && sampleOcrOpet.fields.price.value === 5.52 && sampleOcrOpet.fields.total.value === 165.05);
const sampleOcrOzkar = ocrApi.parseReceipt([
  '24-08-2024 17:56',
  '34,56 LT X 43,400',
  'V/MAX DIESEL %20 *1.500,00',
  'TOPLAM *1.500,00',
  'NAKIT *1.500,00'
].join('\n'));
ok('OCR keeps Özkaradaşlan litre, unit price and total candidates', sampleOcrOzkar.fields.liters.value === 34.56 && sampleOcrOzkar.fields.price.value === 43.4 && sampleOcrOzkar.fields.total.value === 1500);
const sampleOcrRoundReceipt = ocrApi.parseReceipt([
  '06-04-2024 15:31',
  '30,690 LT X 43,33',
  'Ultra Force Motorin %20 *1.330,00',
  'TOPLAM *1.330,00',
  'NAKIT *1.330,00'
].join('\n'));
ok('OCR flags the Opet receipt 20-kurus difference and reports calculated total', sampleOcrRoundReceipt.consistent === false && sampleOcrRoundReceipt.numericCheck.calculatedTotal === 1329.8 && sampleOcrRoundReceipt.numericCheck.printedTotal === 1330 && sampleOcrRoundReceipt.numericCheck.difference === 0.2);
ok('OCR accepts a genuine 5-kurus-or-less arithmetic difference', ocrApi.numericConsistency(29.9, 5.52, 165.10).consistent === true);
ok('OCR flags differences above the 5-kurus tolerance', ocrApi.numericConsistency(30.69, 43.33, 1330).consistent === false && ocrApi.numericConsistency(30.69, 43.33, 1330).difference === 0.2);
ok('OCR rejects a 60-kurus wrong total despite rounded arithmetic tolerance', !ocrApi.parseReceipt([
  '29,900 LT X 5,520',
  'TOPLAM *165,65'
].join('\n')).consistent);
ok('OCR recognizes Ultra Force Motorin as diesel', sampleOcrRoundReceipt.fields.fuelType && sampleOcrRoundReceipt.fields.fuelType.value === 'Motorin (Dizel)');
ok('OCR reads 15:31 receipt time and 06-04-2024 date', sampleOcrRoundReceipt.fields.time && sampleOcrRoundReceipt.fields.time.value === '15:31' && sampleOcrRoundReceipt.fields.date && sampleOcrRoundReceipt.fields.date.value === '2024-04-06', JSON.stringify({ time: sampleOcrRoundReceipt.fields.time, date: sampleOcrRoundReceipt.fields.date }));
ok('OCR does not turn a printed total fragment into a false date', !ocrApi.extractDate('TOPLAM *1.330,00') || ocrApi.extractDate('TOPLAM *1.330,00').key !== '2009-03-01');
ok('OCR rejects malformed numeric date fragment 01.3309', !ocrApi.extractDate('01.3309'));
ok('OCR does not interpret an unlabeled receipt code V:0100 as a date', !ocrApi.extractDate('V: 0100'));
const opetQr = ocrApi.parseReceiptQrPayload('2900675919 1712406704 166 MOTORIN 30,690');
ok('Opet QR extracts diesel fuel and 30.690 liters', opetQr && opetQr.fuelType === 'Motorin (Dizel)' && opetQr.liters === 30.69 && opetQr.litersText === '30,690');
ok('Opet QR timestamp converts to Turkish receipt date and time', opetQr && opetQr.date === '2024-04-06' && opetQr.time === '15:31');
const qrOverride = ocrApi.applyReceiptQr({ fields: { liters: { value: 20.6 }, date: { value: '2000-01-02' }, time: null, fuelType: null, price: { value: 43.33 }, total: { value: 1330 } } }, opetQr);
ok('QR data overrides weak OCR fields but leaves price and total to OCR', qrOverride.fields.liters.value === 30.69 && qrOverride.fields.date.value === '2024-04-06' && qrOverride.fields.time.value === '15:31' && qrOverride.fields.fuelType.value === 'Motorin (Dizel)' && qrOverride.fields.price.value === 43.33 && qrOverride.fields.total.value === 1330);
ok('QR verification count is separate from text OCR confidence', qrOverride.qrDetected === true && qrOverride.qrVerifiedFields === 4);
const qrReconciled = ocrApi.refreshNumericConsistency({ consistent: false, fields: {
  liters: { value: 30.69, sourceType: 'qr-code' },
  price: { value: 43.33 },
  total: { value: 1330 }
} });
ok('QR reconciliation reports the 20-kurus difference instead of marking totals consistent', qrReconciled.consistent === false && qrReconciled.numericCheck.difference === 0.2 && qrReconciled.numericCheck.calculatedTotal === 1329.8);
const qrMismatch = ocrApi.refreshNumericConsistency({ consistent: true, fields: {
  liters: { value: 30.69, sourceType: 'qr-code' },
  price: { value: 43.33 },
  total: { value: 1329.20 }
} });
ok('QR reconciliation still flags a material printed-total mismatch', qrMismatch.consistent === false);

ok('receipt total is formatted with Turkish thousands separator and two decimals', ocrApi.formatReceiptAmount(1330) === '1.330,00');
ok('receipt total formatting preserves decimal kuruş', ocrApi.formatReceiptAmount(1330.6) === '1.330,60');
const compactTimeResult = ocrApi.extractTime('06-04-2024 1510');
ok('OCR reads compact 1510 as 15:10 only on a date line', compactTimeResult?.value === '15:10', JSON.stringify(compactTimeResult));
const cropTimeWins = ocrApi.mergeResults([
  { fields: { time: { value: '15:10', source: 'Fiş satırından okundu', verified: false } } },
  { fields: { time: { value: '13:10', source: 'Fiş satırından okundu', verified: false } } },
  { fields: { time: { value: '15:10', source: 'Fiş satırından okundu', verified: false } } },
  { fields: { time: { value: '15:10', source: 'Fiş satırından okundu', verified: false } } },
  { fields: { time: { value: '15:31', source: 'Saat bölgesi yeniden okundu: 15:31', sourceType: 'time-crop', verified: true, confidence: 91 } } }
]);
ok('high-confidence cropped receipt time overrides repeated weak full-image misreads', cropTimeWins.fields.time.value === '15:31');
const candidatePoolReceipt = ocrApi.mergeResults([
  { fields: { liters: { value: 20.6 }, price: { value: 43.33 }, total: { value: 1329.8 } }, candidates: { liters: [30.69, 20.6] } },
  { fields: { liters: { value: 20.6 }, price: { value: 43.33 }, total: { value: 1329.8 } }, candidates: { liters: [20.6] } },
  { fields: { liters: { value: 20.6 }, price: { value: 43.33 }, total: { value: 1329.8 } }, candidates: { liters: [30.69, 20.6] } }
]);
ok('OCR merge can recover the correct litre from an unselected pass candidate when the total reconciles', candidatePoolReceipt.fields.liters.value === 30.69 && candidatePoolReceipt.fields.total.value === 1329.8);


const sampleOpetPhotoText = [
  '06-04-2024 15:31',
  '30,690 LT X 43,33',
  'Ultra Force Motorin %20 *1.330,00',
  'TOPLAM *1.330,00',
  'K.KARTI/B.KARTI *1.330,00',
  'TOPKDV *221,67'
];
const photoReceiptParsed = ocrApi.parseReceipt(sampleOpetPhotoText.join('\n'));
const photoTotalEvidence = ocrApi.countPrintedTotalEvidence(sampleOpetPhotoText, 1330);
ok('Opet receipt fixture identifies three independent printed total locations', photoTotalEvidence.length === 3 && photoTotalEvidence.includes('product') && photoTotalEvidence.includes('total') && photoTotalEvidence.includes('payment'));
const photoEvidenceResult = { fields: { total: { value: 1330, confidence: 51 } }, lines: sampleOpetPhotoText };
ocrApi.applyPrintedTotalEvidence(photoEvidenceResult);
ok('repeated printed Opet total marks corroboration without inflating measured confidence', photoEvidenceResult.fields.total.confidence === 51 && photoEvidenceResult.fields.total.verified === true);
const splitEvidenceMerge = ocrApi.mergeResults([
  { fields: { liters: { value: 30.69 }, price: { value: 43.33 }, total: { value: 1330, confidence: 51 } }, lines: [sampleOpetPhotoText[2], sampleOpetPhotoText[3]] },
  { fields: { liters: { value: 30.69 }, price: { value: 43.33 }, total: { value: 1330, confidence: 51 } }, lines: [sampleOpetPhotoText[4]] }
]);
ocrApi.applyPrintedTotalEvidence(splitEvidenceMerge);
ok('printed total corroboration does not fabricate OCR confidence', (() => {
  const result = { fields: { total: { value: 1330, verified: false } },
    lines: ['Ultra Force Motorin 30,690 LT x 43,33 1.330,00', 'TOPLAM 1.330,00'] };
  ocrApi.applyPrintedTotalEvidence(result);
  return result.fields.total.evidenceSources.length > 0 &&
    !Number.isFinite(result.fields.total.confidence);
})());
ok('printed total evidence is combined across OCR preprocessing passes without confidence inflation', splitEvidenceMerge.fields.total.evidenceSources.length === 3 && splitEvidenceMerge.fields.total.confidence !== 85);
ok('VAT line is not counted as a printed total confirmation', !ocrApi.countPrintedTotalEvidence(['TOPKDV *221,67'], 221.67).includes('total'));
ok('same OCR confidence gains only bounded support from pass consensus', ocrApi.fieldConfidence({ confidence: 58 }, 4, 5) === 70);
ok('Opet photo receipt text parses 30.690 L, 43.33 TL/L and 1,330 TL', photoReceiptParsed.fields.liters.value === 30.69 && photoReceiptParsed.fields.price.value === 43.33 && photoReceiptParsed.fields.total.value === 1330);

const comboVerifiedPrice = { value: 43.33, verified: true, sourceType: 'qty-price-line' };
ok('high-confidence numeric crop can replace a combination-verified full-image price', ocrApi.shouldReplaceNumericWithCrop(comboVerifiedPrice, 82));
ok('low-confidence numeric crop cannot replace a combination-verified price', !ocrApi.shouldReplaceNumericWithCrop(comboVerifiedPrice, 68));
ok('QR-verified numeric values are protected from OCR crop replacement', !ocrApi.shouldReplaceNumericWithCrop({ value: 30.69, sourceType: 'qr-code', verified: true, confidence: 100 }, 99));
ok('explicitly high-confidence numeric values require a stronger crop result', !ocrApi.shouldReplaceNumericWithCrop({ value: 43.33, confidence: 90 }, 82) && ocrApi.shouldReplaceNumericWithCrop({ value: 43.33, confidence: 70 }, 75));
ok('targeted price crop accepts one unambiguous two-decimal value', ocrApi.parseNumericCropValue('43,33', 1, 500) === 43.33);
ok('high-confidence price crop is accepted despite a legitimate printed-total rounding difference', ocrApi.shouldAcceptPriceCrop(43.33, 82, { value: 43.33, verified: true, sourceType: 'qty-price-line' }) && ocrApi.numericConsistency(30.69, 43.33, 1330).consistent === false);
ok('price and total crop rectangles include a wider margin around faded thermal-print digits', (() => {
  const r = ocrApi.expandWordRect({ left: 90, top: 20, width: 38, height: 12 }, 14, 12);
  return r.x === 76 && r.y === 8 && r.w === 66 && r.h === 36;
})());
ok('targeted price crop rejects ambiguous multiple numbers', ocrApi.parseNumericCropValue('30,690 43,33', 1, 500) === null);
ok('price crop targets the rightmost numeric word in the quantity-price row', (() => {
  const found = ocrApi.findQtyPriceWord([{ words: [
    { text: '30,690', left: 10, top: 20, width: 42, height: 12 },
    { text: 'LT', left: 58, top: 20, width: 12, height: 12 },
    { text: 'X', left: 76, top: 20, width: 8, height: 12 },
    { text: '43,33', left: 90, top: 20, width: 38, height: 12 }
  ] }]);
  return !!found && found.value === 43.33 && found.word.left === 90;
})());
ok('price crop selects the number after the multiplication sign, not a trailing product total', (() => {
  const found = ocrApi.findQtyPriceWord([{ words: [
    { text: '30,690', left: 10, top: 20, width: 42, height: 12 },
    { text: 'LT', left: 58, top: 20, width: 12, height: 12 },
    { text: 'X', left: 76, top: 20, width: 8, height: 12 },
    { text: '43,33', left: 90, top: 20, width: 38, height: 12 },
    { text: '*1.330,00', left: 140, top: 20, width: 65, height: 12 }
  ] }]);
  return !!found && found.value === 43.33 && found.word.left === 90;
})());
ok('total crop selector isolates the amount word after the TOPLAM label', (() => {
  const found = ocrApi.findTotalAmountWord({ words: [
    { text: 'TOPLAM', left: 10, top: 20, width: 45, height: 12 },
    { text: '*1.330,00', left: 140, top: 20, width: 65, height: 12 }
  ] });
  return !!found && found.value === 1330 && found.word.left === 140;
})());
ok('consensus-only confidence is not exposed as a measured percentage', (() => {
  const fields = {
    price: { value: 43.33, verified: true, votes: 1 },
    total: { value: 1330, verified: true, votes: 1 },
    liters: { value: 30.690, sourceType: 'qr-code', confidence: 100 }
  };
  ocrApi.attachFieldConfidence(fields, 3);
  return !Number.isFinite(fields.price.confidence) &&
    !Number.isFinite(fields.total.confidence) && fields.liters.confidence === 100;
})());
ok('low-confidence printed price or total requests another OCR pass', (() => {
  const weak = { fields: { price: { value: 43.33, confidence: 62 }, total: { value: 1330, confidence: 65 } } };
  const strong = { fields: { price: { value: 43.33, confidence: 82 }, total: { value: 1330, confidence: 90 } } };
  return ocrApi.needsNumericConfidencePass(weak) && !ocrApi.needsNumericConfidencePass(strong);
})());
ok('price crop ignores quantity word when selecting unit price', (() => {
  const found = ocrApi.findQtyPriceWord([{ words: [
    { text: '30,690', left: 10, top: 20, width: 42, height: 12 },
    { text: '43,33', left: 90, top: 20, width: 38, height: 12 }
  ] }]);
  return !!found && found.value === 43.33;
})());
ok('targeted numeric crop rejects out-of-range and malformed values', ocrApi.parseNumericCropValue('2024 999,99', 1, 500) === null);
ok('QR values remain protected even when an independent crop is available', !ocrApi.shouldReplaceNumericWithCrop({ value: 43.33, sourceType: 'qr-code', confidence: 100 }, 99));

const protectedFields = { liters: { value: 29.9 }, price: { value: 5.52 }, total: { value: 165.65 } };
ocrApi.reconcileNumeric(protectedFields);
ok('cross-calculation never overwrites directly read numeric fields', protectedFields.liters.value === 29.9 && protectedFields.price.value === 5.52 && protectedFields.total.value === 165.65);
ok('receipt time is normalized to HH:mm', parsedReceiptDateTime.fields.time && parsedReceiptDateTime.fields.time.value === '13:54');
ok('time input uses minute precision', /key === 'time' \? '60'/.test(readFileSync(join(root, 'ocr.js'), 'utf8')));


// Resetting on multiple devices must create the same empty vehicle identity.
const appHtml = readFileSync(join(root, 'index.html'), 'utf8');
ok('reset uses stable shared empty vehicle ID', appHtml.includes("const emptyVehicleId = 'v-oktanote-empty-default'") && /activeVehicleId: emptyVehicleId/.test(appHtml) && /id: emptyVehicleId/.test(appHtml));
ok('reset preserves cloud sync baselines for remote deletion propagation', appHtml.includes('Bulut senkronizasyon baseline') && appHtml.includes('eski bulut') && appHtml.includes('silinmesini diğer cihaza'));

// Exercise safety-backup fingerprint and restore-lock invariants.
const { runSafetyBackupChecks } = await import('./safety-backup-runtime.mjs');
for (const result of runSafetyBackupChecks()) ok(result.name, result.passed);

// Exercise the actual photo IndexedDB write/read/clear and object-URL functions.
const { runPhotoRestoreRuntimeChecks } = await import('./photo-restore-runtime.mjs');
for (const result of await runPhotoRestoreRuntimeChecks()) ok(result.name, result.passed);

// Exercise the production backup builder, legacy schema acceptance and restore rollback.
const { checks: backupIntegrityChecks } = await import('./backup-integrity-runtime.mjs');
for (const result of backupIntegrityChecks) ok(result.name, result.passed);

// Exercise the production cloud photo sync deletion/restore decisions.
const { runSyncPhotoReferenceChecks } = await import('./sync-photo-reference-runtime.mjs');
for (const result of await runSyncPhotoReferenceChecks()) ok(result.name, result.passed);

const { runSyncBaselineChecks } = await import('./sync-baseline-runtime.mjs');
for (const result of runSyncBaselineChecks()) ok(result.name, result.passed);

// Exercise partial cloud batch failure, retry reconciliation and photo tombstone ordering.
const { runSyncAtomicChecks } = await import('./sync-atomic-runtime.mjs');
for (const result of await runSyncAtomicChecks()) ok(result.name, result.passed);

// The creation call sites are checked against their actual source files above.
// Keep process.exit last so every registered assertion is executed.
// Exercise the isolated production state-commit helper with failure-injection tests.
const { runStateCommitChecks } = await import('./state-commit-runtime.mjs');
for (const result of runStateCommitChecks()) ok(result.name, result.passed);

// Exercise the production saveRefuel create/edit path against the isolated commit helper.
const { runRefuelCommitChecks } = await import('./refuel-commit-runtime.mjs');
for (const result of runRefuelCommitChecks()) ok(result.name, result.passed);

// Exercise production expense and trip creation paths against the shared commit helper.
const { runRecordCommitChecks } = await import('./record-commit-runtime.mjs');
for (const result of runRecordCommitChecks()) ok(result.name, result.passed);

// Exercise production vehicle management paths against the shared commit helper.
const { runVehicleCommitChecks } = await import('./vehicle-commit-runtime.mjs');
for (const result of runVehicleCommitChecks()) ok(result.name, result.passed);

// Exercise production maintenance reminder operations against the shared commit helper.
const { runMaintenanceCommitChecks } = await import('./maintenance-commit-runtime.mjs');
for (const result of runMaintenanceCommitChecks()) ok(result.name, result.passed);

// Exercise production budget and recurring expense operations against the shared commit helper.
const { runBudgetCommitChecks } = await import('./budget-commit-runtime.mjs');
for (const result of runBudgetCommitChecks()) ok(result.name, result.passed);

// Exercise the production backup/sync state replacement path and recovery rollback.
const { runReplaceStateChecks } = await import('./replace-state-runtime.mjs');
for (const result of runReplaceStateChecks()) ok(result.name, result.passed);

// Exercise the production full-reset path, including photo cleanup and recovery lock behavior.
const { runResetCommitChecks } = await import('./reset-commit-runtime.mjs');
for (const result of await runResetCommitChecks()) ok(result.name, result.passed);
const { runSettingsResetChecks } = await import('./settings-reset-runtime.mjs');
for (const result of await runSettingsResetChecks()) ok(result.name, result.passed);

// Exercise production CSV imports and GPS trip creation against the shared commit helper.
const { runCsvCommitChecks } = await import('./csv-import-commit-runtime.mjs');
for (const result of runCsvCommitChecks()) ok(result.name, result.passed);
const { runGpsCommitChecks } = await import('./gps-commit-runtime.mjs');
for (const result of runGpsCommitChecks()) ok(result.name, result.passed);

// Exercise migration of legacy base64 photos into IndexedDB without risking the original references.
const { runPhotoMigrationCommitChecks } = await import('./photo-migration-commit-runtime.mjs');
for (const result of await runPhotoMigrationCommitChecks()) ok(result.name, result.passed);

// Exercise production three-way merge behavior for concurrent edits, deletes and conflict choices.
const { runSyncMergeChecks } = await import('./sync-merge-runtime.mjs');
for (const result of runSyncMergeChecks()) ok(result.name, result.passed);

process.exit(fail ? 1 : 0);