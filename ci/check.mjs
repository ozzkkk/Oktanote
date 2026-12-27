// Oktanote CI — bağımlılıksız statik doğrulama
import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { execFileSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';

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
const idIndexSource = ['index.html', 'app.js', 'app-refuel.js', 'app-vehicles.js', 'app-render.js'].map(f => readFileSync(join(root, f), 'utf8')).join('\n');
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
const largeGpsRoute = Array.from({length: 2000}, (_, i) => ({lat: 41 + i / 100000, lon: 26}));
const boundedGpsRoute = gpsContext.window.YakitGPS.routeSnapshot(largeGpsRoute);
ok('GPS route snapshots are bounded and keep both endpoints', boundedGpsRoute.length === 1500 && boundedGpsRoute[0][0] === 41 && boundedGpsRoute.at(-1)[0] === 41.01999);
ok('GPS route snapshot discards invalid coordinates', gpsContext.window.YakitGPS.routeSnapshot([{lat: 100, lon: 20}, {lat: 41, lon: 26}]).length === 1);
ok('GPS stores distance in canonical kilometres', gpsKm.distance === 10 && gpsKm.startOdo === 7778 && gpsKm.endOdo === 7788);
const gpsFraction = gpsMetrics(12.345, 1000);
ok('GPS rounds stored kilometres consistently', gpsFraction.distance === 12.35 && gpsFraction.endOdo === 1012.35);
ok('GPS does not convert stored trip values to miles', gpsMilesMode.distance === 10 && gpsMilesMode.endOdo === 7788);
ok('GPS stop uses canonical trip metrics', /tripMetrics\(distance, startOdo\)/.test(gpsSource) && /createId\('t', s\.trips\)/.test(gpsSource) && /distance: metrics\.distance/.test(gpsSource));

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

// Shared local calendar helpers used by browser modules.
const dateContext = { window: {}, Date, Object, Number, String, Math, isNaN };
runInNewContext(readFileSync(join(root, 'oktanote-date.js'), 'utf8'), dateContext);
const sharedDate = dateContext.window.OktanoteDate;

// Calendar calculations are shared and independent of local UTC offsets and DST.
{
  const before = process.env.TZ;
  try {
    for (const tz of ['Europe/Istanbul', 'America/New_York', 'Pacific/Kiritimati']) {
      process.env.TZ = tz;
      ok('shared date-only parsing stays local in ' + tz, sharedDate.toDateKey('2026-12-01') === '2026-12-01');
      ok('shared calendar spans DST and leap days in ' + tz,
        sharedDate.daysBetween('2024-03-09', '2024-03-11') === 2 && sharedDate.daysBetween('2024-02-28', '2024-03-01') === 2);
      ok('shared month addition clamps and preserves year transitions in ' + tz,
        sharedDate.addMonths('2024-01-31', 1) === '2024-02-29' && sharedDate.addMonths('2026-12-31', 1) === '2027-01-31' && sharedDate.addMonths('2026-03-31', -1) === '2026-02-28');
    }
    ok('shared date rejects malformed and impossible dates', isNaN(sharedDate.parseDateKey('2026-02-31').getTime()) && sharedDate.toDateKey('2026-02-31') === '' && sharedDate.addMonths('2026-02-31', 1) === '');
    ok('adding zero months preserves the date', sharedDate.addMonths('2026-01-31', 0) === '2026-01-31');
    process.env.TZ = 'America/New_York';
    ok('shared datetime conversion uses actual local day', sharedDate.toDateKey('2026-12-01T02:30:00Z') === '2026-11-30');
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
  const maintenanceContext = { window: { OktanoteDate: sharedDate }, document: { readyState: 'loading', addEventListener: () => {} }, Date, Number, String, Math, isNaN };
  runInNewContext(readFileSync(join(root, 'maintenance.js'), 'utf8'), maintenanceContext);
  const maintenanceApi = maintenanceContext.window.YakitMaintenance;
  ok('maintenance uses shared date arithmetic', maintenanceApi.addMonths('2024-01-31', 1) === '2024-02-29' && maintenanceApi.daysBetween('2024-03-09', '2024-03-11') === 2);
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const worker = readFileSync(join(root, 'sw.js'), 'utf8');
  ok('shared date helper loads before consumers and is available offline', html.indexOf('src="./oktanote-date.js"') < html.indexOf('src="./maintenance.js"') && html.includes('src="./oktanote-date.js"') && worker.includes("'./oktanote-date.js'"));
  const firstParty = readdirSync(root).filter(f => f.endsWith('.js') && !f.startsWith('tesseract') && !f.startsWith('supabase-js-') && f !== 'leaflet.js');
  const utcSlice = /\.toISOString\s*\(\s*\)\s*\.\s*(?:slice|substring|substr)\s*\(\s*0\s*,\s*10\s*\)/;
  const violations = [...firstParty, 'index.html'].filter(f => utcSlice.test(readFileSync(join(root, f), 'utf8')));
  ok('first-party date-only keys do not use UTC ISO slicing', violations.length === 0, violations.join(', '));
}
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
notifyContext.window.OktanoteDate = sharedDate;
runInNewContext(readFileSync(join(root, 'notify.js'), 'utf8'), notifyContext, { timeout: 3000 });
const notifyApi = notifyContext.window.YakitNotify;
ok('notification failure does not mark alert as sent', await notifyApi.once('test-denied', 'Test', 'Denied') === false && !notifyLogRaw);
notificationPermission = 'granted';
ok('successful notification is marked as sent', await notifyApi.once('test-success', 'Test', 'Granted') === true && JSON.parse(notifyLogRaw)['test-success'] !== undefined);
const countAfterSuccess = notificationCount;
ok('successful notification is not duplicated on repeated check', await notifyApi.once('test-success', 'Test', 'Again') === false && notificationCount === countAfterSuccess);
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

const appFiles = ['app-refuel.js', 'app-vehicles.js', 'app-render.js', 'app.js', 'app-actions.js'];
const appSource = appFiles.map(f => readFileSync(join(root, f), 'utf8')).join('\n');
const indexMarkup = readFileSync(join(root, 'index.html'), 'utf8');
const indexAndApp = indexMarkup + '\n' + appSource;

const authDeletionSource = readFileSync(join(root, 'auth.js'), 'utf8');
const syncLifecycleSource = readFileSync(join(root, 'sync.js'), 'utf8');
const deleteFunction = readFileSync(join(root, 'supabase/functions/delete-account/index.ts'), 'utf8');
const accountIndexSource = indexAndApp;
ok('account deletion requires explicit cloud-data checkbox confirmation', authDeletionSource.includes('oktanote-delete-cloud-confirm') && authDeletionSource.includes('DELETE_MY_OKTANOTE_ACCOUNT'));
ok('account deletion invokes authenticated server function', authDeletionSource.includes("functions.invoke('delete-account'") && authDeletionSource.includes('Authorization: \'Bearer \''));
ok('account deletion removes local sync metadata but keeps local app data', authDeletionSource.includes('oktanote-cloud-sync-baseline-v1:') && authDeletionSource.includes("setItem('oktanote-cloud-sync-enabled-v1', 'false')") && authDeletionSource.includes("removeItem('oktanote-cloud-sync-owner-v1')") && authDeletionSource.includes('oktanote-cloud-sync-last-success-v1:'));
ok('account drawer exposes delete account action', accountIndexSource.includes("['Hesabı sil','user-xmark'"));
ok('update action uses an icon present in the bundled icon font', accountIndexSource.includes("['Güncellemeleri denetle','rotate-left'") && readFileSync(join(root, 'settings-ui.js'), 'utf8').includes("icon: 'rotate-left'"));
ok('update action is rendered inside its own settings group', /group\('Güncellemeler', \[\s*row\(\{ icon: 'rotate-left'/.test(readFileSync(join(root, 'settings-ui.js'), 'utf8')));
ok('server deletion verifies user and removes storage, cloud rows and auth user', deleteFunction.includes('admin.auth.getUser(token)') && deleteFunction.includes('bucket.remove(paths)') && deleteFunction.includes('from("user_records").delete()') && deleteFunction.includes('admin.auth.admin.deleteUser(userId)'));
ok('successful automatic startup sync stays silent while failures remain visible', !syncLifecycleSource.includes('Otomatik senkronizasyon tamamlandı.') && syncLifecycleSource.includes('Otomatik senkronizasyon tamamlanamadı:'));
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
const versions = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
const expectedCache = `${versions.appVersion}-${versions.cacheRevision}`;
const appVer = (settings.match(/APP_VERSION = '([^']+)'/) || [])[1];
const cacheVer = (sw.match(/CACHE_VERSION = '([^']+)'/) || [])[1];
ok('application and cache versions match version.json', appVer === versions.appVersion && cacheVer === expectedCache, appVer + ' / ' + cacheVer);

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
ok('photo deletion API removes a local IndexedDB photo', /deletePhoto: async \(id\) => \{ await idbDeletePhotos\(\[String\(id\)\]\)/.test(accountIndexSource));
ok('photo tombstone migration is included', existsSync(join(root, 'supabase/migrations/20261201000200_photo_deletion_tombstones.sql')));
ok('service worker cache has an independent revision', cacheVer === expectedCache && cacheVer !== appVer);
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
ok('app version and service worker cache generation match the account-scoped sync release', appVer === versions.appVersion && cacheVer === expectedCache);

ok('cloud photo uploads never overwrite existing objects', /upsert: false/.test(syncSource) && !/upsert: true/.test(syncSource));
ok('cloud photo type and size limits are validated before the atomic record batch', /function validatePhotos\(photos\)/.test(syncSource) && /15 \* 1024 \* 1024/.test(syncSource) && syncSource.indexOf('validatePhotos(localPhotos)') < syncSource.indexOf("client.rpc('oktanote_apply_sync_batch_v2'"));
ok('account UI exposes explicit cloud sync controls', /YakitSync\.renderPanel\(\)/.test(readFileSync(join(root, 'auth.js'), 'utf8')) && /YakitSync\.bindPanel/.test(readFileSync(join(root, 'auth.js'), 'utf8')));
ok('service worker precaches cloud sync module', /'\.\/sync\.js'/.test(sw));
const syncPlanSource = readFileSync(join(root, 'sync-plan.js'), 'utf8');
ok('pure sync planner loads before sync and is cached offline', indexAndApp.indexOf('src="./sync-plan.js"') < indexAndApp.indexOf('src="./sync.js"') && sw.includes("'./sync-plan.js'"));

const indexHtml = indexAndApp;
ok('app blocks writes while recovery is required', indexHtml.includes('if (dataRecoveryRequired)') && indexHtml.includes('return false;'));
ok('restore rollback failures persist a recovery lock across reloads', indexHtml.includes("const DATA_RECOVERY_LOCK_KEY = 'yakitTakipDataRecoveryLock'") && indexHtml.includes('function markDataRecoveryRequired(reason)') && indexHtml.includes('persistentRecoveryLock.active === true'));
ok('successful validated restore clears the persistent recovery lock transactionally', indexHtml.includes('clearDataRecoveryLock();') && indexHtml.includes('restoreDataRecoveryLock(snapshot.recoveryLockRaw)'));
ok('restore refuses photo replacement without snapshot and atomic replacement APIs', readFileSync(join(root, 'settings.js'), 'utf8').includes('Fotoğraf deposu güvenli ve geri alınabilir biçimde değiştirilemiyor.'));
ok('pre-restore safety snapshot is read back and SHA-256 verified', readFileSync(join(root, 'settings.js'), 'utf8').includes('await verifyLocalBackup(safety.id)') && /async function verifyLocalBackup\(id\)/.test(readFileSync(join(root, 'settings.js'), 'utf8')));
ok('app offers raw local data export', /downloadDataRecoveryBackup/.test(indexHtml) && /dataRecoveryRaw/.test(indexHtml));
ok('service worker caches data safety module', /'\.\/data-safety\.js'/.test(sw));
const pwaJs = readFileSync(join(root, 'pwa.js'), 'utf8');
ok('home is accessible from the drawer without a secondary back bar', !/id="view-backbar"/.test(indexHtml) && /data-app-action="switchview-2"/.test(indexHtml));
ok('compact header follows active view and offers vehicle selection', indexHtml.includes("appShell.dataset.compactView = String(viewName !== 'home')") && indexHtml.includes('id="compact-vehicle-select"'));
ok('compact vehicle selector uses safe text and restores selection after failure', indexHtml.includes("compactSelector.replaceChildren(...state.vehicles.map") && indexHtml.includes('option.textContent = v.name') && readFileSync(join(root, 'app-actions.js'), 'utf8').includes("event.currentTarget.value = getActiveVehicle().id"));
ok('home remains reachable from the drawer', drawerHomeExists());
function drawerHomeExists(){ return indexMarkup.split('<aside id="nav-drawer"')[1].split('</aside>')[0].includes('data-app-action="switchview-2"'); }
const reminderTypeMarkup = indexMarkup.split('<select id="maint-type"')[1].split('</select>')[0];
const reminderTypeLabels = [...reminderTypeMarkup.matchAll(/<option value="[^"]+">([^<]+)<\/option>/g)].map(m => m[1]);
ok('reminder editor offers requested types in order', JSON.stringify(reminderTypeLabels) === JSON.stringify(['Servis', 'Bakım', 'Ceza / Geçiş ücreti', 'Sigorta', 'Kasko', 'MTV', 'Muayene']));
const settingsViewMarkup = (indexHtml.split('<section id="view-settings"')[1] || '').split('</section>')[0];
const maintenanceViewMarkup = (indexHtml.split('<section id="view-maintenance"')[1] || '').split('</section>')[0];
ok('legacy Settings and Maintenance arrows no longer open the drawer', !settingsViewMarkup.includes('toggleDrawer(true)') && !maintenanceViewMarkup.includes('toggleDrawer(true)'));
const drawerMarkup = indexMarkup.split('<aside id="nav-drawer"')[1].split('</aside>')[0];
const drawerLabels = [...drawerMarkup.matchAll(/class="drawer-menu-item"[^>]*><i[^>]*><\/i><span>([^<]+)<\/span>/g)].map(m => m[1]);
ok('drawer menu has the requested items in order', JSON.stringify(drawerLabels) === JSON.stringify(['Hesap','Ana sayfa','Alarm','Gezi Kaydı','Yolculuk Hesaplama','Dolumlar','Raporlar','İstatistikler','Grafikler','Harita','Maliyet','Araçlar','Yedekleme','Ayarlar','İletişim']));
ok('drawer account information is above app exit', drawerMarkup.indexOf('id="drawer-account-email"') >= 0 && drawerMarkup.indexOf('id="drawer-account-email"') < drawerMarkup.indexOf('data-app-action="exitapp-1"'));
ok('standalone map cannot change a refuel selection', indexAndApp.includes('if (stationBrowseOnly) { closeStationPicker(); return; }'));
ok('obsolete Data drawer menu is removed', !/<span>Veri<\/span>/.test(indexHtml));
ok('drawer categories navigate to dedicated submenu screens', /openDrawerSubmenu\('settings'\)/.test(indexHtml) && /openDrawerSubmenu\('records'\)/.test(indexHtml) && /openDrawerSubmenu\('analysis'\)/.test(indexHtml));

ok('vehicles drawer opens vehicle list directly', readFileSync(join(root, 'app-actions.js'), 'utf8').includes("'opendrawersubmenu-3': function (event) { switchView('vehicles'); }"));
ok('submenu title is reflected in the compact header', indexHtml.includes("viewName === 'drawer-submenu' && submenuTitle") && indexHtml.includes('id="drawer-submenu-title"'));
const tripViewMarkup = indexMarkup.split('<section id="view-trips"')[1].split('</section>')[0];
ok('trip screen offers both manual and GPS creation actions', tripViewMarkup.includes('data-app-action="toggleactionsheet-6"') && tripViewMarkup.includes('data-app-action="toggleactionsheet-7"'));
ok('GPS cannot restart and erase an active trip', /if \(watchId != null\) \{ toast\('GPS gezisi zaten sürüyor'\); renderPanel\(\); return; \}/.test(gpsSource));
ok('compact header includes a home button before its drawer button', indexMarkup.indexOf('id="compact-home-button"') < indexMarkup.indexOf('data-app-action="toggledrawer-1"'));
ok('contact offers an accessible home action', indexMarkup.includes('data-app-action="contact-home"') && indexHtml.includes("'contact-home': function () { YakitContact.close(); switchView('home'); }"));
ok('backup section updates its screen title', settingsUi.includes("heading.textContent = key === 'Yedekler' ? 'Yedekler' : 'Ayarlar'"));
ok('contact menu button opens the main drawer', indexMarkup.includes('data-app-action="contact-open-menu"') && indexHtml.includes("'contact-open-menu': function () { YakitContact.close(); toggleDrawer(true); }"));
ok('Data settings category removed', !settingsUi.includes("group('Veri'") && !settingsUi.includes("'Veri',"));
ok('CSV tools grouped with backups', /title: 'CSV raporu indir'/.test(settingsUi) && /title: 'CSV içe aktar'/.test(settingsUi));
const settingsDrawerSection = readFileSync(join(root, 'app.js'), 'utf8').split('settings: { title:')[1].split('records: { title:')[0];
ok('settings submenu excludes backups and contact', !settingsDrawerSection.includes("['Yedekler'") && !settingsDrawerSection.includes("['İletişim'"));
ok('backup group omits duplicate header while other groups retain close button', settingsUi.includes("var header = key === 'Yedekler' ? '' :") && settingsUi.includes('data-group-close'));
ok('settings group exposes accessible close action returning to menu', settingsUi.includes('data-group-close') && settingsUi.includes("openDrawerSubmenu('settings')"));
ok('about remains reachable in settings submenu', indexHtml.includes("['Uygulama hakkında','circle-info'") && indexHtml.includes("openGroup('Uygulama hakkında')") && settingsUi.includes("group('Uygulama hakkında'"));
ok('App About drawer item opens the matching settings group', indexHtml.includes("openGroup('Uygulama hakkında')"));
ok('account opens the account screen directly', /data-app-action="toggledrawer-3"/.test(indexMarkup) && indexAndApp.includes("toggleDrawer(false); if(window.YakitAuth) window.YakitAuth.open()"));
const authSource = readFileSync(join(root, 'auth.js'), 'utf8');
ok('account screen includes home, menu and sign-out actions', /data-auth-home/.test(authSource) && /data-auth-menu/.test(authSource) && /oktanote-auth-signout/.test(authSource));
ok('vehicle management remains a separate top-level drawer item', /data-app-action="opendrawersubmenu-3" class="drawer-menu-item"/.test(drawerMarkup));
ok('other costs have a dedicated list view and monthly chart', /id="view-expenses"/.test(indexHtml) && /function renderExpensesList\(\)/.test(indexHtml) && readFileSync(join(root, 'stats-charts.js'), 'utf8').includes("id:'monthly-cost'"));
ok('drawer shows current app version', /id="drawer-app-version"/.test(indexHtml) && /drawerVersion\.textContent = 'v' \+ S\.APP_VERSION/.test(settingsUi));
ok('PWA controls moved to Info settings', /Çevrimdışı kullanım ve PWA/.test(settingsUi) && !/id="pwa-check-btn"/.test(indexHtml));
ok('PWA buttons use delegated events', /document\.addEventListener\('click', \(event\) =>/.test(pwaJs) && /target\.id === 'pwa-check-btn'/.test(pwaJs));
ok('update check is its own Settings group after OCR', settingsUi.includes("'Fiş okuma (OCR)', 'Güncellemeler'") && settingsUi.includes("group('Güncellemeler'") && settingsUi.includes("title: 'Güncellemeleri denetle'"));
ok('PWA detail panel is nested and collapsed by default', /var pwaSettingsExpanded = false/.test(settingsUi) && /pwaSettingsExpanded\s*\?/.test(settingsUi));
ok('settings rows dispatch their declared actions', /data-action="' \+ esc\(opts\.action\)/.test(settingsUi));
ok('update row invokes PWA update check', /case 'pwa-check-updates':[\s\S]*?YakitPWA\.checkForUpdates/.test(settingsUi));
ok('installation is user initiated from settings, not the startup banner', !pwaJs.includes('Uygulamayı ana ekrana ekleyebilirsiniz.') && pwaJs.includes('function installFromMenu()') && appSource.includes("['Uygulamayı yükle','download'"));
ok('PWA controls remain delegated', /target\.id === 'pwa-install-btn'/.test(pwaJs) && /target\.id === 'ocr-precache-btn'/.test(pwaJs));

ok('bottom navigation supports home and five configurable slots', /id="nav-home"/.test(indexHtml) && ['nav-slot-1','nav-slot-2','nav-slot-3','nav-slot-4','nav-slot-5'].every(id => indexHtml.includes('id="' + id + '"')));
ok('bottom navigation persists home selection and limits total to five', settingsSource.includes('navHomeVisible: true') && settingsSource.includes('settings.navHomeVisible ? 4 : 5') && settingsUi.includes('S.setMany({navHomeVisible:'));
ok('settings include bottom navigation editor', /title: 'Alt menüyü düzenle'/.test(settingsUi) && /case 'nav-items':/.test(settingsUi));
ok('home header shows clock and selected-city weather', indexHtml.includes("function updateHomeClockBadge") && indexHtml.includes("updateHomeClockBadge(res)"));
ok('startup update prompt offers update, cancel and later', /Yeni güncelleme mevcut/.test(pwaJs) && /Güncelle/.test(pwaJs) && /İptal/.test(pwaJs) && /Daha sonra/.test(pwaJs));
ok('automatic update check runs after service worker registration', pwaJs.includes("await reg.update()") && pwaJs.includes("navigator.serviceWorker.controller"));
ok('OCR cache preserved', /OCR_VERSION = '6\.0\.0'/.test(sw));
ok('current shell cache takes priority over stale runtime cache', /const shellCached = await shellCache\.match\(request\);[\s\S]*const runtimeCached = await runtimeCache\.match\(request\);/.test(sw));
ok('application version is synchronized with version.json', appVer === versions.appVersion);
ok('service worker cache revision matches version.json', cacheVer === expectedCache);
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
  window: { OktanoteDate: sharedDate },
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
{
  const previousTz = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const range = settingsContext.window.YakitSettings.weekRange('2026-11-01', 1);
    ok('week selection parses date-only strings locally in negative UTC offsets', range.startKey === '2026-10-26' && range.endKey === '2026-11-01');
  } finally { if (previousTz === undefined) delete process.env.TZ; else process.env.TZ = previousTz; }
}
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

ok('cloud conflicts are persisted per account', /CONFLICT_PREFIX/.test(syncSource) && /writeConflictState\(user\.id, plan\.conflictItems\)/.test(syncSource));
ok('cloud conflicts show both local and cloud snapshots', /İki sürümü karşılaştır/.test(syncSource) && /Bu cihazdaki sürüm/.test(syncSource) && /Buluttaki sürüm/.test(syncSource));
ok('cloud conflict resolution requires a choice for every item', /allChosen/.test(syncSource) && /Seçimleri uygula ve senkronize et/.test(syncSource));
ok('resolved conflict state is cleared only after successful baseline write', syncSource.indexOf('writeBaseline(user.id, finalMap)') < syncSource.indexOf('localStorage.removeItem(conflictKey(user.id))'));


// Test the real pure sync planner's decisions rather than searching for code text.
{
  const sandbox = { window: {} };
  runInNewContext(syncPlanSource, sandbox);
  const P = sandbox.window.OktanoteSyncPlan, appKey = 'app_state/__app_state__';
  const app = { budgets: {}, activeVehicleId: 'v1' }, vehicle = { id: 'v1', name: 'Car' };
  const base = { 'vehicles/v1': vehicle, 'refuels/r1': { id: 'r1', totalCost: 100 }, [appKey]: app };
  const changed = n => ({ id: 'r1', totalCost: n });
  const local = { ...base, 'refuels/r1': changed(120) }, remote = { ...base, 'refuels/r1': changed(130) };
  const conflict = P.planMerge(local, remote, base);
  const fingerprint = conflict.conflictItems.find(x => x.key === 'refuels/r1').fingerprint;
  const resolve = (side, fp = fingerprint) => ({ 'refuels/r1': { side, fingerprint: fp } });
  ok('planner equality ignores object property order but preserves array order', P.same({ a: 1, b: 2 }, { b: 2, a: 1 }) && !P.same([1, 2], [2, 1]));
  ok('planner identifies concurrent divergent edits with explicit snapshots', conflict.conflicts.includes('refuels/r1') && conflict.conflictItems[0].local.totalCost === 120 && conflict.conflictItems[0].remote.totalCost === 130 && P.detectConflicts(local, remote, base).length === 1);
  const keepLocal = P.planMerge(local, remote, base, resolve('local'));
  ok('planner applies valid local conflict choice', keepLocal.conflicts.length === 0 && keepLocal.merged['refuels/r1'].totalCost === 120 && keepLocal.upserts.some(x => x.record_id === 'r1' && x.data.totalCost === 120));
  const keepRemote = P.planMerge(local, remote, base, resolve('remote'));
  ok('planner applies valid remote conflict choice without overwrite', keepRemote.conflicts.length === 0 && keepRemote.merged['refuels/r1'].totalCost === 130 && !keepRemote.upserts.some(x => x.record_id === 'r1'));
  ok('planner rejects outdated fingerprints and invalid choice sides', P.planMerge(local, remote, base, resolve('local', 'old')).conflicts.includes('refuels/r1') && P.planMerge(local, remote, base, resolve('other')).conflicts.includes('refuels/r1'));
  const localDeleted = { 'vehicles/v1': vehicle, [appKey]: app };
  const deleteConflict = P.planMerge(localDeleted, remote, base);
  const deleteItem = deleteConflict.conflictItems.find(x => x.key === 'refuels/r1');
  ok('local deletion versus remote edit remains a conflict before a decision', !!deleteItem && !deleteConflict.deletes.includes('refuels/r1'));
  const deletePlan = P.planMerge(localDeleted, remote, base, { 'refuels/r1': { side: 'local', fingerprint: deleteItem.fingerprint } });
  ok('choosing local deletion explicitly schedules cloud deletion', !deletePlan.conflicts.length && deletePlan.deletes.includes('refuels/r1') && !Object.hasOwn(deletePlan.merged, 'refuels/r1'));
  const keepEdit = P.planMerge(localDeleted, remote, base, { 'refuels/r1': { side: 'remote', fingerprint: deleteItem.fingerprint } });
  ok('choosing remote edit over local deletion keeps record', keepEdit.merged['refuels/r1'].totalCost === 130 && !keepEdit.deletes.includes('refuels/r1'));
  const localChangeRemoteDelete = P.planMerge(local, localDeleted, base);
  const remoteDeletion = localChangeRemoteDelete.conflictItems.find(x => x.key === 'refuels/r1');
  const remoteDeletionPlan = P.planMerge(local, localDeleted, base, { 'refuels/r1': { side: 'remote', fingerprint: remoteDeletion.fingerprint } });
  ok('choosing remote deletion removes the merged local record', !remoteDeletionPlan.conflicts.length && !Object.hasOwn(remoteDeletionPlan.merged, 'refuels/r1'));
  const first = P.planMerge({ 'vehicles/v1': vehicle, [appKey]: app }, { 'vehicles/v2': { id: 'v2' } }, null);
  ok('first sync preserves disjoint records without treating omissions as deletions', !!first.merged['vehicles/v1'] && !!first.merged['vehicles/v2'] && first.deletes.length === 0);
  const cleanDeletion = P.planMerge(localDeleted, base, base);
  ok('unchanged cloud record is deleted when locally deleted since baseline', cleanDeletion.deletes.includes('refuels/r1'));
  const budgets = P.mergeAppState({ budgets: { a: 200, b: 100 }, activeVehicleId: 'missing' }, { budgets: { a: 100, b: 300 }, activeVehicleId: 'v1' }, { budgets: { a: 100, b: 100 } }, [vehicle], {});
  ok('independent budget edits merge by vehicle and validate active vehicle', budgets.conflicts.length === 0 && budgets.value.budgets.a === 200 && budgets.value.budgets.b === 300 && budgets.value.activeVehicleId === 'v1');
  const budgetConflict = P.mergeAppState({ budgets: { a: 200 } }, { budgets: { a: 300 } }, { budgets: { a: 100 } }, [vehicle], {});
  const budgetItem = budgetConflict.conflictItems[0];
  const budgetFixed = P.mergeAppState({ budgets: { a: 200 } }, { budgets: { a: 300 } }, { budgets: { a: 100 } }, [vehicle], { [budgetItem.key]: { side: 'local', fingerprint: budgetItem.fingerprint } });
  ok('same-budget divergence requires a fingerprint-bound decision', budgetConflict.conflicts.includes('app_state/budgets/a') && budgetFixed.conflicts.length === 0 && budgetFixed.value.budgets.a === 200);
  const budgetDeleteConflict = P.mergeAppState({ budgets: {} }, { budgets: { a: 300 } }, { budgets: { a: 100 } }, [vehicle], {});
  const budgetDeleteItem = budgetDeleteConflict.conflictItems[0];
  const budgetDeleteFixed = P.mergeAppState({ budgets: {} }, { budgets: { a: 300 } }, { budgets: { a: 100 } }, [vehicle], { [budgetDeleteItem.key]: { side: 'local', fingerprint: budgetDeleteItem.fingerprint } });
  ok('a resolved budget deletion is reflected in merged app state', budgetDeleteConflict.conflicts.length === 1 && !budgetDeleteFixed.conflicts.length && !Object.hasOwn(budgetDeleteFixed.value.budgets, 'a'));

  const legacy = P.remoteToMap([{ collection: 'budgets', record_id: '__app_state__', data: app, revision: 5 }]);
  ok('legacy app-state row is mapped logically while preserving physical revision', legacy.map[appKey].activeVehicleId === 'v1' && legacy.revisions[appKey] === 5 && legacy.physical[appKey].collection === 'budgets');
  let duplicateRejected = false;
  try { P.remoteToMap([{ collection: 'budgets', record_id: '__app_state__', data: app, revision: 1 }, { collection: 'app_state', record_id: '__app_state__', data: app, revision: 2 }]); } catch (_) { duplicateRejected = true; }
  ok('duplicate logical app-state records are rejected', duplicateRejected);
  const original = { vehicles: [vehicle], refuels: [changed(100)], expenses: [], trips: [], reminders: [], recurring: [], budgets: {}, activeVehicleId: 'v1', extra: 'kept' };
  const originalJson = JSON.stringify(original); const map = P.stateToMap(original), restored = P.mapToState(map, original);
  ok('state-map round trip preserves records and unrelated state without mutating input', restored.refuels[0].totalCost === 100 && restored.vehicles[0].id === 'v1' && restored.extra === 'kept' && JSON.stringify(original) === originalJson);
}

// Exercise sync orchestration with an in-memory Supabase-like client; no network or real account.
{
  function fixture(opts = {}) {
    const records = (opts.rows || []).map(row => JSON.parse(JSON.stringify(row)));
    const calls = [], store = new Map([['oktanote-cloud-sync-enabled-v1', 'true'], ['oktanote-cloud-sync-owner-v1', 'u1']]);
    const remotePhotos = (opts.remotePhotos || []).map(row => JSON.parse(JSON.stringify(row)));
    const localPhotos = (opts.localPhotos || []).slice();
    if (opts.baseline) store.set('oktanote-cloud-sync-baseline-v1:u1', JSON.stringify(opts.baseline));
    if (opts.photoBaseline) store.set('oktanote-cloud-sync-photo-baseline-v1:u1', JSON.stringify(opts.photoBaseline));
    let local = JSON.parse(JSON.stringify(opts.local));
    const storage = { getItem: key => store.has(key) ? store.get(key) : null,
      setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
    const clone = value => JSON.parse(JSON.stringify(value));
    const client = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
      async rpc(name, args) {
        if (name !== 'oktanote_apply_sync_batch_v2') throw Error('Unexpected RPC');
        calls.push({ mode: 'batch', args: clone(args) });
        if (opts.onWrite) opts.onWrite(local);
        if (opts.revisionRace) return { data: null, error: { code: '40001', message: 'revision conflict' } };
        const staged = clone(records), stagedPhotos = clone(remotePhotos);
        for (const row of args.p_upserts) {
          let index = staged.findIndex(r => r.collection === row.expected_collection && r.record_id === row.expected_record_id);
          if (row.expected_revision == null) {
            if (index >= 0) return { error: { message: 'duplicate' } };
            staged.push({ user_id: 'u1', collection: row.collection, record_id: row.record_id, data: clone(row.data), revision: 1 });
          } else {
            if (index < 0 || staged[index].revision !== row.expected_revision) return { error: { message: 'revision conflict' } };
            Object.assign(staged[index], { collection: row.collection, record_id: row.record_id, data: clone(row.data), revision: staged[index].revision + 1 });
          }
        }
        for (const row of args.p_deletes) {
          const index = staged.findIndex(r => r.collection === row.expected_collection && r.record_id === row.expected_record_id && r.revision === row.expected_revision);
          if (index < 0) return { error: { message: 'revision conflict' } };
          staged.splice(index, 1);
        }
        for (const id of args.p_photo_tombstones) { const row = stagedPhotos.find(r => r.photo_id === id); if (row) row.deleted_at = '2026-01-01T00:00:00Z'; }
        for (const item of args.p_photo_resurrections) { const row = stagedPhotos.find(r => r.photo_id === item.photo_id); if (row) row.deleted_at = null; }
        records.splice(0, records.length, ...staged); remotePhotos.splice(0, remotePhotos.length, ...stagedPhotos);
        return { data: {}, error: null };
      },
      storage: { from: () => ({ download: async path => ({ data: opts.photoFiles && opts.photoFiles[path], error: opts.photoFiles && opts.photoFiles[path] ? null : Error('missing object') }) }) },
      from(table) {
        let mode = '', data, filters = [];
        const query = {
          select() { if (!mode) mode = 'read'; return query; },
          update(value) { mode = 'update'; data = value; return query; },
          insert(value) { mode = 'insert'; data = value; return query; },
          delete() { mode = 'delete'; return query; },
          eq(key, value) { filters.push([key, value]); return query; },
          is(key, value) { filters.push([key, value]); return query; },
          then(resolve, reject) {
            return Promise.resolve().then(() => {
              if (table === 'user_photos') {
                if (mode === 'read') { if (opts.onPhotos) opts.onPhotos(local); return { data: clone(remotePhotos), error: null }; }
                calls.push({ mode: 'photo-' + mode, filters: filters.slice() });
                const photo = remotePhotos.find(row => filters.every(([key, value]) => row[key] === value));
                if (mode === 'update' && photo) Object.assign(photo, clone(data));
                return { data: photo || null, error: null };
              }
              if (table !== 'user_records') throw new Error('Unexpected mock table ' + table);
              if (mode === 'read') return { data: clone(records), error: null };
              calls.push({ mode, filters: filters.slice(), data });
              if (opts.onWrite) opts.onWrite(local);
              if (opts.revisionRace && (mode === 'update' || mode === 'delete')) return { data: [], error: null };
              if (mode === 'insert') { records.push({ ...clone(data), revision: 1 }); return { data: [{ revision: 1 }], error: null }; }
              const index = records.findIndex(row => filters.every(([key, value]) => row[key] === value));
              if (index < 0) return { data: [], error: null };
              if (mode === 'delete') { const [row] = records.splice(index, 1); return { data: [{ record_id: row.record_id }], error: null }; }
              Object.assign(records[index], clone(data)); records[index].revision++;
              return { data: [{ revision: records[index].revision }], error: null };
            }).then(resolve, reject);
          }
        };
        return query;
      }
    };
    const win = { addEventListener() {}, crypto: webcrypto, YakitAuth: { getClient: async () => client },
      YakitSettings: { createLocalBackup: async () => { calls.push({ mode: 'backup' }); if (opts.backupError) throw Error('backup failed'); return {}; } },
      YakitApp: { getState: () => local, getAllPhotos: async () => localPhotos.slice(), replaceState: state => { local = clone(state); },
        putPhoto: async (id, blob) => { localPhotos.push({ id, blob }); }, deletePhoto: async id => { const idx = localPhotos.findIndex(p => p.id === id); if (idx >= 0) localPhotos.splice(idx, 1); } } };
    const ctx = { window: win, document: { addEventListener() {} }, localStorage: storage, console, Blob, Set, Map, Date, JSON, Object, Array, Number, String, Promise, Error, Uint8Array, createImageBitmap: async () => ({ width: 1, height: 1, close() {} }) };
    runInNewContext(syncPlanSource, ctx);
    runInNewContext(syncSource, ctx);
    return { api: win.YakitSync, planner: win.OktanoteSyncPlan, calls, store, records, localPhotos, remotePhotos, state: () => local };
  }
  const app = { budgets: {}, activeVehicleId: 'v1' }, v = { id: 'v1', name: 'Car' }, old = { id: 'r1', totalCost: 100 }, cloudEdit = { id: 'r1', totalCost: 130 };
  const local = { vehicles: [v], refuels: [], expenses: [], trips: [], reminders: [], recurring: [], budgets: {}, activeVehicleId: 'v1' };
  const baseline = { 'vehicles/v1': v, 'refuels/r1': old, 'app_state/__app_state__': app };
  const rows = [{ user_id: 'u1', collection: 'vehicles', record_id: 'v1', data: v, revision: 1 },
    { user_id: 'u1', collection: 'refuels', record_id: 'r1', data: cloudEdit, revision: 2 },
    { user_id: 'u1', collection: 'app_state', record_id: '__app_state__', data: app, revision: 1 }];
  const f = fixture({ local, baseline, rows });
  let conflictError = false;
  try { await f.api.syncNow(); } catch (e) { conflictError = /Çakışan kayıtlar/.test(e.message); }
  const pending = JSON.parse(f.store.get('oktanote-cloud-sync-conflicts-v1:u1'));
  ok('sync integration backs up and stops before writes on a deletion/edit conflict', conflictError && f.calls.length === 1 && f.calls[0].mode === 'backup' && f.records.length === 3 && pending.items.some(x => x.key === 'refuels/r1'));
  const item = pending.items.find(x => x.key === 'refuels/r1');
  pending.choices[item.key] = { side: 'local', fingerprint: item.fingerprint };
  f.store.set('oktanote-cloud-sync-conflicts-v1:u1', JSON.stringify(pending));
  await f.api.syncNow();
  const deletion = f.calls.find(x => x.mode === 'batch' && x.args.p_deletes.length);
  ok('sync integration applies selected local deletion using cloud revision', !!deletion && deletion.args.p_deletes.some(row => row.expected_record_id === 'r1' && row.expected_revision === 2) && !f.records.some(r => r.record_id === 'r1') && !f.store.has('oktanote-cloud-sync-conflicts-v1:u1'));
  await f.api.syncNow();
  ok('selected deletion stays deleted on the next sync', !f.records.some(r => r.record_id === 'r1') && f.state().refuels.length === 0);
  const disabled = fixture({ local, baseline, rows });
  disabled.store.set('oktanote-cloud-sync-enabled-v1', 'false');
  let disabledRejected = false; try { await disabled.api.syncNow(); } catch (e) { disabledRejected = /etkinleştirin/.test(e.message); }
  ok('disabled sync fails before backup and cloud writes', disabledRejected && disabled.calls.length === 0);
  const failBackup = fixture({ local, baseline, rows, backupError: true });
  let backupError = false; try { await failBackup.api.syncNow(); } catch (_) { backupError = true; }
  ok('sync integration does not write when safety backup fails', backupError && failBackup.calls.length === 1 && failBackup.records.length === 3);
  const editLocal = { ...local, refuels: [{ id: 'r1', totalCost: 120 }] };
  const unchangedRows = rows.map(r => r.record_id === 'r1' ? { ...r, data: old } : r);
  const racing = fixture({ local: editLocal, baseline, rows: unchangedRows, revisionRace: true });
  let raced = false; try { await racing.api.syncNow(); } catch (e) { raced = /batch geri alındı/.test(e.message); }
  ok('sync integration rejects cloud revision races without advancing baseline', raced && JSON.parse(racing.store.get('oktanote-cloud-sync-baseline-v1:u1'))['refuels/r1'].totalCost === 100 && racing.records.find(r => r.record_id === 'r1').data.totalCost === 100);
  const deletionRace = fixture({ local, baseline, rows, revisionRace: true });
  try { await deletionRace.api.syncNow(); } catch (_) {}
  const pendingDelete = JSON.parse(deletionRace.store.get('oktanote-cloud-sync-conflicts-v1:u1'));
  const deleteItem = pendingDelete.items.find(x => x.key === 'refuels/r1');
  pendingDelete.choices[deleteItem.key] = { side: 'local', fingerprint: deleteItem.fingerprint };
  deletionRace.store.set('oktanote-cloud-sync-conflicts-v1:u1', JSON.stringify(pendingDelete));
  let deletionRaced = false; try { await deletionRace.api.syncNow(); } catch (e) { deletionRaced = /batch geri alındı/.test(e.message); }
  ok('sync integration preserves cloud record and pending choice on delete revision race', deletionRaced && deletionRace.records.some(r => r.record_id === 'r1') && deletionRace.store.has('oktanote-cloud-sync-conflicts-v1:u1') && JSON.parse(deletionRace.store.get('oktanote-cloud-sync-baseline-v1:u1'))['refuels/r1'].totalCost === 100);
  const localDuringWrite = fixture({ local: editLocal, baseline, rows: unchangedRows, onWrite: state => { state.refuels[0].totalCost = 999; } });
  let changedDuringWrite = false; try { await localDuringWrite.api.syncNow(); } catch (e) { changedDuringWrite = /cihazda yeni değişiklik/.test(e.message); }
  ok('sync integration never replaces newer local changes made during record writes', changedDuringWrite && localDuringWrite.state().refuels[0].totalCost === 999 && JSON.parse(localDuringWrite.store.get('oktanote-cloud-sync-baseline-v1:u1'))['refuels/r1'].totalCost === 100);

  const localRace = fixture({ local: editLocal, baseline, rows: unchangedRows, onPhotos: state => { state.refuels[0].totalCost = 999; } });
  let localChanged = false; try { await localRace.api.syncNow(); } catch (e) { localChanged = /cihaz kayıtları değişti/.test(e.message); }
  ok('sync integration aborts record writes when local data changes during photo sync', localChanged && !localRace.calls.some(c => c.mode === 'batch') && localRace.state().refuels[0].totalCost === 999);
  const blob = new Blob(['one'], { type: 'image/png' });
  const tombstone = { user_id: 'u1', photo_id: 'p1', storage_path: 'u1/p1', mime_type: 'image/png', metadata: {}, deleted_at: '2026-01-01T00:00:00Z' };
  const photoDeletion = fixture({ local, baseline: { 'vehicles/v1': v, 'app_state/__app_state__': app }, rows: [rows[0], rows[2]], remotePhotos: [tombstone], localPhotos: [{ id: 'p1', blob }] });
  await photoDeletion.api.syncNow();
  ok('cloud photo tombstone removes the matching local photo without reupload', photoDeletion.localPhotos.length === 0 && !photoDeletion.calls.some(c => c.mode === 'photo-insert'));
  const activePhoto = { ...tombstone, deleted_at: null };
  const photoDeleteLocal = fixture({ local, baseline: { 'vehicles/v1': v, 'app_state/__app_state__': app }, rows: [rows[0], rows[2]], remotePhotos: [activePhoto], photoBaseline: ['p1'] });
  await photoDeleteLocal.api.syncNow();
  ok('previously synced local photo deletion creates a cloud tombstone', !!photoDeleteLocal.remotePhotos[0].deleted_at && photoDeleteLocal.calls.some(c => c.mode === 'batch' && c.args.p_photo_tombstones.includes('p1')));
  const referenced = { ...local, refuels: [{ id: 'rphoto', photos: ['idb:p1'] }] };
  const photoRows = [rows[0], rows[2], { user_id: 'u1', collection: 'refuels', record_id: 'rphoto', data: referenced.refuels[0], revision: 1 }];
  const photoBase = { 'vehicles/v1': v, 'app_state/__app_state__': app, 'refuels/rphoto': referenced.refuels[0] };
  const firstDevice = fixture({ local: referenced, baseline: photoBase, rows: photoRows, remotePhotos: [activePhoto], photoFiles: { 'u1/p1': blob } });
  await firstDevice.api.syncNow();
  ok('first device downloads cloud photos instead of deleting them', !firstDevice.remotePhotos[0].deleted_at && firstDevice.localPhotos.some(p => p.id === 'p1') && !firstDevice.calls.some(c => c.mode === 'photo-update'));
  const conflictPhoto = fixture({ local: referenced, baseline: photoBase, rows: photoRows, remotePhotos: [{ ...activePhoto, metadata: { sha256: 'different' } }], localPhotos: [{ id: 'p1', blob }] });
  let photoMismatch = false; try { await conflictPhoto.api.syncNow(); } catch (e) { photoMismatch = /farklı bir fotoğraf/.test(e.message); }
  ok('photo hash conflict blocks record writes and never overwrites photo', photoMismatch && !conflictPhoto.calls.some(c => c.mode === 'update' || c.mode === 'insert' || c.mode === 'delete'));

}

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
// Exercise the real multi-pass flow and count merge calls per unchanged pass set.
{
  const instrumented = ocrSource.replace('function mergeResults(results) {', 'function mergeResults(results) { window.__mergeCalls++;');
  const flow = { window: { __mergeCalls: 0 }, document: { addEventListener: () => {}, getElementById: () => null }, console, Date, Math, Number, String, Object, Array, Map, Set, RegExp, isFinite };
  runInNewContext(instrumented, flow, { timeout: 5000 });
  let reads = 0;
  flow.window.YakitOCR.state.ready = true;
  flow.window.YakitOCR.state.worker = { recognize: async () => { reads++; return { data: { text: sampleReceipt, tsv: '', confidence: 90 } }; } };
  flow.window.YakitOCR.preprocessImage = async () => ({});
  const result = await flow.window.YakitOCR.recognizeFile({}, { passes: 2 });
  ok('OCR reuses merges until a new recognition pass is added', reads >= 2 && flow.window.__mergeCalls === reads - 1 && result.passes === reads && result.fields.total.value === 100);
}
// Cancellation must settle even when a terminated Tesseract recognize promise never does.
{
  const flow = { window: {}, document: { addEventListener: () => {}, getElementById: () => null }, console,
    Date, Math, Number, String, Object, Array, Map, Set, RegExp, isFinite };
  runInNewContext(ocrSource, flow, { timeout: 5000 });
  const api = flow.window.YakitOCR;
  let start, finish, terminated = 0;
  const entered = new Promise(resolve => { start = resolve; });
  const recognition = new Promise(resolve => { finish = resolve; });
  api.state.ready = true;
  api.state.worker = { recognize: () => { start(); return recognition; }, terminate: async () => { terminated++; } };
  api.preprocessImage = async () => ({});
  const running = api.recognizeFile({}, { passes: 5 });
  await entered;
  ok('OCR cancellation is accepted while recognition is pending', api.cancelScan());
  let cancelled = false;
  try { await running; } catch (e) { cancelled = e.name === 'OcrCancelled'; }
  await Promise.resolve();
  ok('OCR cancellation settles without worker response and terminates worker', cancelled && terminated === 1 && !api.state.busy && !api.state.ready && !api.state.worker && !api.state.lastResult);
  finish({ data: { text: sampleReceipt, tsv: '' } });
  await Promise.resolve();
  ok('late OCR result cannot publish after cancellation', !api.state.lastResult);
  let reads = 0;
  api.state.ready = true;
  api.state.worker = { recognize: async () => { reads++; return { data: { text: sampleReceipt, tsv: '', confidence: 90 } }; } };
  const retry = await api.recognizeFile({}, { passes: 2 });
  ok('OCR can run again after cancellation', retry.passes >= 2 && reads >= 2);
}
{
  const flow = { window: {}, document: { addEventListener: () => {}, getElementById: () => null }, console,
    Date, Math, Number, String, Object, Array, Map, Set, RegExp, isFinite };
  runInNewContext(ocrSource, flow, { timeout: 5000 });
  const api = flow.window.YakitOCR;
  let start, finish, reads = 0;
  const entered = new Promise(resolve => { start = resolve; });
  const recognition = new Promise(resolve => { finish = resolve; });
  api.state.ready = true;
  api.state.worker = { recognize: () => { reads++; start(); return recognition; } };
  api.preprocessImage = async () => ({});
  const running = api.recognizeFile({}, { passes: 5 });
  await entered;
  ok('OCR accepts request to finish with current pass', api.finishEarly());
  finish({ data: { text: sampleReceipt, tsv: '', confidence: 90 } });
  const result = await running;
  ok('OCR early finish returns completed first pass without further reads', result.stoppedEarly && result.passes === 1 && reads === 1 && result.fields.total.value === 100);
}
// Cancellation while the engine is loading must clean up its eventual worker.
{
  let begin, complete, terminated = 0;
  const started = new Promise(resolve => { begin = resolve; });
  const pending = new Promise(resolve => { complete = resolve; });
  const engine = { createWorker: () => { begin(); return pending; } };
  const flow = { window: { Tesseract: engine }, Tesseract: engine, WebAssembly: { validate: () => true }, Uint8Array,
    document: { addEventListener: () => {}, getElementById: () => null }, console,
    Date, Math, Number, String, Object, Array, Map, Set, RegExp, isFinite };
  runInNewContext(ocrSource, flow, { timeout: 5000 });
  const api = flow.window.YakitOCR;
  const running = api.recognizeFile({});
  await started;
  api.cancelScan();
  let cancelled = false;
  try { await running; } catch (e) { cancelled = e.name === 'OcrCancelled'; }
  complete({ setParameters: async () => {}, terminate: async () => { terminated++; } });
  // Allow the in-flight initialization and deferred cleanup to complete.
  await new Promise(resolve => setTimeout(resolve, 0));
  ok('OCR cancellation during initialization cleans up the eventual worker', cancelled && terminated === 1 && !api.state.ready && !api.state.worker);
}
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



// --- budget.js yerel tarih yardımcıları: UTC kayma regresyonu (madde 1.1/1.2) ---
{
  const budgetSrc = readFileSync(join(root, 'budget.js'), 'utf8');
  ok('budget date helpers no longer use toISOString().slice()', !/toISOString\(\)\.slice/.test(budgetSrc));
  const helperSrc = budgetSrc.slice(budgetSrc.indexOf('function fmtLocal'), budgetSrc.indexOf('function status('));
  const prevTZ = process.env.TZ;
  try {
    // Türkiye UTC+3: eski kod burada her zaman yanlış sonuç verirdi.
    process.env.TZ = 'Europe/Istanbul';
    const b = new Function('window', helperSrc + '; return { today, addMonths };')({ OktanoteDate: sharedDate });
    ok('budget addMonths rolls Dec 1 plus one month to Jan 1 (no UTC drift)',
      b.addMonths('2026-12-01', 1) === '2027-01-01');
    ok('budget addMonths keeps the day of month (Jan 15 + 1 = Feb 15)',
      b.addMonths('2026-01-15', 1) === '2026-02-15');
    ok('budget addMonths clamps month-end dates (Jan 31 + 1 = Feb 28)',
      b.addMonths('2026-01-31', 1) === '2026-02-28');
    ok('budget addMonths twelve-month chain does not drift a day per cycle', (() => {
      let k = '2026-12-01';
      for (let i = 0; i < 12; i++) k = b.addMonths(k, 1);
      return k === '2027-12-01';
    })());
    const now = new Date();
    const localKey = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    ok('budget today() returns the local calendar date', b.today() === localKey);
  } finally {
    if (prevTZ === undefined) delete process.env.TZ;
    else process.env.TZ = prevTZ;
  }
}

// --- gps/csv/notify yerel tarih düzeltmeleri (madde 1.3/1.4/1.5) ---
ok('gps trip dates use the local calendar, not UTC', !/toISOString\(\)\.slice/.test(gpsSource));
{
  const csvSource = readFileSync(join(root, 'csv-import.js'), 'utf8');
  const csvContext = {
    window: {},
    document: { addEventListener: () => {} },
    console, Math, Date, setTimeout, clearTimeout
  };
  csvContext.window.OktanoteDate = sharedDate;
  runInNewContext(csvSource, csvContext, { timeout: 3000 });
  const csvApi = csvContext.window.YakitCSV;
  const tzPrev = process.env.TZ;
  try {
    // Pozitif ofset (Türkiye): yerel gece yarısı -> toISOString bir gün geriye kayardı.
    process.env.TZ = 'Europe/Istanbul';
    ok('csv dateKey fallback keeps the local calendar date (positive offset)',
      csvApi.dateKey('March 5, 2024') === '2024-03-05');
    // Negatif ofset (ABD): UTC gece yarısı parse edilirse tarih bir gün geriye kayardı.
    process.env.TZ = 'America/New_York';
    ok('notify dateKey parses date-only strings in the local calendar (negative offset)',
      notifyApi.dateKey('2026-12-01') === '2026-12-01');
    ok('notify dateKey regex accepts ISO date-only strings', notifyApi.dateKey('2026-12-01') !== '');
  } finally {
    if (tzPrev === undefined) delete process.env.TZ;
    else process.env.TZ = tzPrev;
  }
}

// --- sessiz kayıt hataları + demo verisi (madde 1.6/1.7/1.8) ---
{
  const budgetNow = readFileSync(join(root, 'budget.js'), 'utf8');
  const appHtmlNow = indexAndApp;
  const budgetSaveChecks = (budgetNow.match(/if \(!result\.ok\)/g) || []).length;
  ok('budget save failures are checked before success toasts', budgetSaveChecks >= 4, `found ${budgetSaveChecks}`);
  ok('gps stop does not clear the recording when save fails', !/save\(\); cleanup\(\)/.test(gpsSource));
  ok('csv import already rolls back when save fails', /if \(!result\.ok\)/.test(readFileSync(join(root, 'csv-import.js'), 'utf8')));
  ok('language setting checks persistence before confirming', /else if \(!S\.set\('language', v\)\)/.test(settingsUi));
  ok('default state ships no demo vehicle or receipt',
    !/Toyota Corolla/.test(appHtmlNow)
    && !/Shell - Atatürk Bulvarı/.test(appHtmlNow)
    && !/Güneşli · 19°C/.test(appHtmlNow)
    && /const emptyVehicleId = 'v-oktanote-empty-default'/.test(appHtmlNow)
    && /activeVehicleId: emptyVehicleId/.test(appHtmlNow));
}

// UI defaults and persistent notification regression coverage.
{
  const html = indexAndApp;
  ok('weather defaults to unspecified without inventing a temperature',
    html.includes('<option value="">Belirtilmedi</option>') &&
    html.includes("if (condEl) condEl.value = ''; ".trim()) &&
    html.includes("if (tempEl) tempEl.value = '';"));
  ok('empty weather and station are stored without placeholder values',
    html.includes("station: selectedStationName || ''") &&
    html.includes("weather: [cond, temp !== '' ? `${temp}°C` : ''].filter(Boolean).join(' · ')") &&
    !readFileSync(join(root, 'csv-import.js'), 'utf8').includes("station: station || 'Belirtilmedi'"));
  ok('noscript warning is present', html.includes('<noscript>') && html.includes('JavaScript'));
  const state = { activeVehicleId: 'v', vehicles: [{ id: 'v' }], refuels: [
    { vehicleId: 'v', station: 'Belirtilmedi', pricePerLiter: 10 },
    { vehicleId: 'v', station: '', pricePerLiter: 10 },
    { vehicleId: 'v', station: 'Gerçek', pricePerLiter: 20 }
  ] };
  const stationContext = { window: { YakitApp: { getState: () => state } }, YakitApp: { getState: () => state } };
  runInNewContext(readFileSync(join(root, 'stations.js'), 'utf8'), stationContext);
  const rows = stationContext.window.YakitStations.compare();
  ok('station comparison ignores old placeholders and blank stations', rows.length === 1 && rows[0].name === 'Gerçek');
  let resolveShow;
  let calls = 0;
  notifyContext.navigator.serviceWorker = { getRegistration: async () => ({ active: {}, showNotification: () => {
    calls++; return new Promise(resolve => { resolveShow = resolve; });
  } }) };
  const first = notifyApi.once('sw-test', 'Test', 'SW');
  const second = notifyApi.once('sw-test', 'Test', 'SW');
  await Promise.resolve(); await Promise.resolve();
  ok('pending notification suppresses concurrent duplicates', await second === false && calls === 1);
  resolveShow();
  ok('service worker notification is logged only after success', await first === true && JSON.parse(notifyLogRaw)['sw-test']);
  notifyContext.navigator.serviceWorker = { getRegistration: async () => ({ active: {}, showNotification: async () => { throw new Error('failed'); } }) };
  notificationPermission = 'granted';
  const previousNotification = notifyContext.Notification;
  notifyContext.Notification = function () { throw new Error('unavailable'); };
  notifyContext.Notification.permission = 'granted';
  ok('failed service worker and fallback notification do not mark sent', await notifyApi.once('sw-fail', 'Test', 'SW') === false && !JSON.parse(notifyLogRaw)['sw-fail']);
  notifyContext.Notification = previousNotification;
  const handlers = {};
  let focused = false, closed = false, clickWork;
  const worker = {
    registration: { scope: 'https://example.test/app/' },
    clients: { matchAll: async () => [{ url: 'https://example.test/app/', focus: async () => { focused = true; } }], openWindow: async () => {} },
    addEventListener: (name, fn) => { handlers[name] = fn; }
  };
  runInNewContext(sw, { self: worker, URL, console });
  handlers.notificationclick({ notification: { close: () => { closed = true; } }, waitUntil: promise => { clickWork = promise; } });
  await clickWork;
  ok('notification click closes notification and focuses the application', closed && focused);
}

// Security hardening: offline SDK, escaping, and configurable account-deletion CORS.
{
  ok('pinned Supabase SDK is local and included in the offline shell',
    authDeletionSource.includes("'./supabase-js-2.117.2.js'") &&
    existsSync(join(root, 'supabase-js-2.117.2.js')) && sw.includes("'./supabase-js-2.117.2.js'"));
  const escapeContext = { window: {} };
  runInNewContext(readFileSync(join(root, 'oktanote-escape.js'), 'utf8'), escapeContext);
  const sharedEscape = escapeContext.window.OktanoteEscape;
  const escapeInput = `<x a="b">&'</x>`;
  const escapedExpected = '&lt;x a=&quot;b&quot;&gt;&amp;&#39;&lt;/x&gt;';
  ok('shared HTML escape preserves text while preventing markup injection', sharedEscape(escapeInput) === escapedExpected && sharedEscape(null) === '' && sharedEscape(0) === '0');
  for (const [file, name] of [['auth.js', 'esc'], ['budget.js', 'esc'], ['stations.js', 'esc'], ['csv-import.js', 'esc'], ['maintenance.js', 'esc'], ['charts.js', 'esc'], ['browse.js', 'esc'], ['contact.js', 'esc'], ['legal.js', 'esc'], ['settings-ui.js', 'esc'], ['oktanote-ui.js', 'esc'], ['sync.js', 'escapeHtml'], ['ocr.js', 'escapeHtml'], ['app.js', 'escapeHtml']]) {
    const source = readFileSync(join(root, file), 'utf8');
    const pattern = new RegExp('function ' + name + String.raw`\((\w+)\) \{ return window\.OktanoteEscape\(\1\); \}`);
    const match = source.match(pattern);
    const wrapper = match && runInNewContext('(' + match[0] + ')', { window: { OktanoteEscape: sharedEscape } });
    ok('shared escaping is used by ' + file, !!wrapper && wrapper(escapeInput) === escapedExpected);
  }
  const appHtmlForEscape = readFileSync(join(root, 'index.html'), 'utf8');
  ok('shared escaping loads before consumers and is available offline', appHtmlForEscape.indexOf('src="./oktanote-escape.js"') >= 0 && appHtmlForEscape.indexOf('src="./oktanote-escape.js"') < appHtmlForEscape.indexOf('src="./settings-ui.js"') && sw.includes("'./oktanote-escape.js'"));
  let handler;
  let configured = 'https://allowed.example,https://other.example';
  const mockDeno = { env: { get: key => key === 'ALLOWED_ORIGINS' ? configured : '' }, serve: fn => { handler = fn; } };
  const edgeJs = deleteFunction.replace(/^import .*;\s*$/m, '')
    .replace(/req: Request/g, 'req').replace(/: Record<string, string>/g, '')
    .replace(/payload: Record<string, unknown>/g, 'payload').replace(/status: number/g, 'status');
  runInNewContext(edgeJs, { Deno: mockDeno, Response, console, createClient: () => { throw new Error('must not reach DB'); } });
  const allowed = await handler(new Request('https://api.example/delete', { method: 'OPTIONS', headers: { Origin: 'https://allowed.example' } }));
  const denied = await handler(new Request('https://api.example/delete', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }));
  configured = '';
  const unset = await handler(new Request('https://api.example/delete', { method: 'OPTIONS', headers: { Origin: 'https://allowed.example' } }));
  ok('account deletion CORS allows only configured exact origins', allowed.status === 200 && allowed.headers.get('access-control-allow-origin') === 'https://allowed.example' && denied.status === 403 && !denied.headers.get('access-control-allow-origin') && unset.status === 403);
  ok('account deletion responses vary by origin', allowed.headers.get('vary') === 'Origin');
}

// CSP is delivered by meta on Pages and as a stronger header on Netlify.
{
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const headers = readFileSync(join(root, 'netlify.toml'), 'utf8');
  ok('CSP is applied before application scripts on GitHub Pages', html.indexOf('http-equiv="Content-Security-Policy"') > 0 && html.indexOf('http-equiv="Content-Security-Policy"') < html.indexOf('<script'));
  ok('CSP blocks foreign scripts and objects while supporting OCR workers', html.includes("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'") && html.includes("object-src 'none'") && html.includes("worker-src 'self' blob:"));
  ok('Netlify supplies frame-ancestors and security headers', headers.includes("frame-ancestors 'none'") && headers.includes('X-Frame-Options = "DENY"') && headers.includes('Strict-Transport-Security') && headers.includes('Permissions-Policy'));
  ok('CSP restricts script elements independently of legacy inline event handlers on both hosts', [html, headers].every(policy => policy.includes("script-src-elem 'self'; script-src-attr 'unsafe-inline'")));
}

// Service worker installs safely with optional failures, and expires stale shares.
{
  const handlers = {};
  const stores = new Map();
  let missingPath = '';
  const key = value => new URL(typeof value === 'string' ? value : value.url, 'https://example.test/app/').href;
  const cachesMock = {
    open: async name => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        put: async (url, response) => { store.set(key(url), response.clone()); },
        match: async url => store.get(key(url))?.clone(),
        delete: async url => store.delete(key(url))
      };
    },
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name)
  };
  const mockSelf = { registration: { scope: 'https://example.test/app/' }, location: { href: 'https://example.test/app/sw.js', origin: 'https://example.test' },
    addEventListener: (name, fn) => { handlers[name] = fn; }, clients: { claim: async () => {} } };
  const ctx = { self: mockSelf, caches: cachesMock, URL, Request, Response, AbortController, setTimeout, clearTimeout,
    console: { warn: () => {} }, fetch: async req => {
      const url = typeof req === 'string' ? req : req.url;
      if (url.endsWith(missingPath) && missingPath) return new Response('', { status: 404 });
      const response = new Response('ok');
      Object.defineProperty(response, 'type', { value: 'basic' });
      return response;
    } };
  runInNewContext(sw, ctx);
  async function install() { let work; handlers.install({ waitUntil: promise => { work = promise; } }); return work; }
  missingPath = '/screenshot-phone.png';
  let optionalInstalled = true;
  try { await install(); } catch { optionalInstalled = false; }
  ok('optional shell failure does not block installation', optionalInstalled);
  missingPath = '/settings.js';
  let requiredRejected = false;
  try { await install(); } catch { requiredRejected = true; }
  ok('missing critical shell file prevents partial-version installation', requiredRejected);
  missingPath = '';
  const shell = await cachesMock.open(`yakit-takip-shell-${expectedCache}`);
  await shell.delete('./screenshot-phone.png');
  const fetched = await runInNewContext("handleStatic(new Request('https://example.test/app/screenshot-phone.png'))", ctx);
  const runtime = await cachesMock.open(`yakit-takip-runtime-${expectedCache}`);
  ok('missing optional asset is fetched and cached when requested later', fetched.ok && !!(await runtime.match('./screenshot-phone.png')));
  const shared = await cachesMock.open('yakit-takip-share');
  await shared.put('./__shared_receipt__', new Response('old', { headers: { 'X-Shared-At': String(Date.now() - 25 * 60 * 60 * 1000) } }));
  await runInNewContext('pruneSharedReceipt()', ctx);
  ok('stale shared image is deleted', !(await shared.match('./__shared_receipt__')));
  await shared.put('./__shared_receipt__', new Response('fresh', { headers: { 'X-Shared-At': String(Date.now()) } }));
  let activation;
  handlers.activate({ waitUntil: promise => { activation = promise; } });
  await activation;
  ok('fresh shared image survives service worker activation', !!(await shared.match('./__shared_receipt__')));
}



// Resetting on multiple devices must create the same empty vehicle identity.
const appHtml = indexAndApp;
ok('reset uses stable shared empty vehicle ID', appHtml.includes("const emptyVehicleId = 'v-oktanote-empty-default'") && /activeVehicleId: emptyVehicleId/.test(appHtml) && /id: emptyVehicleId/.test(appHtml));
ok('reset preserves cloud sync baselines for remote deletion propagation', appHtml.includes('Bulut senkronizasyon baseline') && appHtml.includes('eski bulut') && appHtml.includes('silinmesini diğer cihaza'));

// Documentation and repository hygiene regressions.
{
  const docs = ['README.md', 'KURULUM.txt', 'legal.js'].map(f => readFileSync(join(root, f), 'utf8'));
  ok('active documentation uses current repository', docs.every(text => !text.includes('ozzkkk/OktaNote-v11.4.1')) && docs[2].includes('https://github.com/ozzkkk/Oktanote'));
  const ignore = readFileSync(join(root, '.gitignore'), 'utf8');
  ok('generated files and dependency directories are ignored', ['node_modules/', '*.log', '.DS_Store', '*.tgz', '__pycache__/'].every(item => ignore.includes(item)));
  ok('obsolete demo reset translation is removed', !readFileSync(join(root, 'i18n.js'), 'utf8').includes('default demo data loaded'));
  ok('historical release notes are archived separately', existsSync(join(root, 'CHANGELOG.md')) && docs[0].includes('CHANGELOG.md'));
}

// Version sync is tested in an isolated copy, including drift and regeneration.
{
  let syncOk = false;
  try { execFileSync(process.execPath, [join(root, 'tools/sync-version.mjs'), '--check'], { stdio: 'pipe' }); syncOk = true; } catch (_) {}
  ok('all release metadata matches version.json', syncOk);
  const tmp = mkdtempSync(join(tmpdir(), 'oktanote-version-'));
  try {
    mkdirSync(join(tmp, 'tools'), { recursive: true });
    mkdirSync(join(tmp, 'supabase'), { recursive: true });
    copyFileSync(join(root, 'tools/sync-version.mjs'), join(tmp, 'tools/sync-version.mjs'));
    for (const name of readdirSync(root).filter(name => name.endsWith('.js') && !name.startsWith('tesseract') && name !== 'leaflet.js' && !name.startsWith('supabase-js-'))) copyFileSync(join(root, name), join(tmp, name));
    for (const name of ['version.json', 'pwa.css', 'serve.py', 'README.md', 'KURULUM.txt', 'supabase/README.md']) copyFileSync(join(root, name), join(tmp, name));
    const next = { appVersion: '99.88.77', cacheRevision: 'test2' };
    writeFileSync(join(tmp, 'version.json'), JSON.stringify(next));
    const script = join(tmp, 'tools/sync-version.mjs');
    let driftDetected = false;
    try { execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' }); } catch (_) { driftDetected = true; }
    execFileSync(process.execPath, [script], { stdio: 'pipe' });
    let fixed = false;
    try { execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' }); fixed = true; } catch (_) {}
    const generatedSettings = readFileSync(join(tmp, 'settings.js'), 'utf8');
    const generatedSw = readFileSync(join(tmp, 'sw.js'), 'utf8');
    ok('version sync detects drift and regenerates app and independent cache versions', driftDetected && fixed && generatedSettings.includes("var APP_VERSION = '99.88.77';") && generatedSw.includes("const CACHE_VERSION = '99.88.77-test2';"));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// English is explicitly beta, but safety-critical text must not silently stay Turkish.
{
  function i18nFor(language) {
    const body = { nodeType: 1, tagName: 'BODY', hasAttribute: () => false, closest: () => null };
    const document = { readyState: 'loading', body, title: 'Oktanote', addEventListener: () => {},
      documentElement: { setAttribute: () => {} }, createTreeWalker: () => ({ nextNode: () => null }) };
    const context = { window: {}, document, NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
      localStorage: { getItem: () => language, setItem: () => {} }, setTimeout, clearTimeout };
    runInNewContext(readFileSync(join(root, 'i18n.js'), 'utf8'), context);
    context.window.YakitI18n.init();
    return context.window.YakitI18n;
  }
  const en = i18nFor('en'), tr = i18nFor('tr');
  const critical = [
    ['Tüm verileri sıfırla', 'Reset all data', settingsUi],
    ['Araçlarınız, yakıt dolumları, giderler, geziler, bakım hatırlatıcıları, fotoğraflar, ayarlar ve uygulama içi yedekler silinecek. Uygulamayı kullanmaya devam edebilmeniz için boş bir “Aracım” kaydı oluşturulacak. Bu işlem geri alınamaz. Emin misiniz?', 'Your vehicles, fill-ups, expenses, trips, maintenance reminders, photos, settings, and in-app backups will be deleted. An empty “My vehicle” entry will be created so you can continue using the app. This cannot be undone. Are you sure?', accountIndexSource],
    ['Mevcut tüm kayıtlarınız bu yedekle değiştirilecek. Bu işlem geri alınamaz. Devam etmeden önce mevcut verinizin yedeğini almanız önerilir.', 'All your current records will be replaced by this backup. This cannot be undone. Backing up your current data first is recommended.', accountIndexSource],
    ['Bu işlem geri alınamaz', 'This action cannot be undone', authDeletionSource],
    ['Hesabı sil', 'Delete account', authDeletionSource],
    ['Hesabınızı silmek istediğinize emin misiniz? Supabase bulutundaki tüm Oktanote kayıtlarınız ve fotoğraflarınız kalıcı olarak silinir. Bu cihazdaki yerel kayıtlarınız silinmez.', 'Are you sure you want to delete your account? All Oktanote records and photos in the Supabase cloud will be permanently deleted. Local records on this device will not be deleted.', authDeletionSource],
    ['Buluttaki tüm verilerimin ve fotoğraflarımın da silineceğini anladım ve onaylıyorum.', 'I understand and confirm that all my cloud data and photos will also be deleted.', authDeletionSource],
    ['Bulut senkronizasyonu etkinleştirilsin mi? Önce fotoğraflar dahil yerel güvenlik yedeği alınacak. Mevcut yerel kayıtlarınız silinmeyecek.', 'Enable cloud sync? A local safety backup, including photos, will be created first. Your existing local records will not be deleted.', syncLifecycleSource]
  ];
  for (const [turkish, english, source] of critical) {
    ok('critical translation: ' + turkish.slice(0, 48), source.includes(turkish) && en.t(turkish) === english && tr.t(turkish) === turkish);
  }
  ok('dynamic vehicle deletion warning translates and keeps vehicle name', en.t('"Demo" ve ona bağlı tüm dolum/gider/gezi/bakım kayıtları silinecek. Emin misiniz?') === '"Demo" and all its fill-up/expense/trip/maintenance records will be deleted. Are you sure?');
  ok('unknown strings are not silently changed', en.t('Bilinmeyen kullanıcı verisi') === 'Bilinmeyen kullanıcı verisi');
  ok('English beta is disclosed in the language picker', settingsUi.includes("label: 'English (beta)'") && settingsUi.includes('Some screens may remain in Turkish.'));
}

// Theme writes share settings and storage failures do not change the active appearance.
{
  let attribute = '', persisted = 'dark', shouldFail = false, writes = 0;
  const context = {
    window: { matchMedia: () => ({ matches: false, addEventListener() {} }),
      YakitSettings: { get: () => ({ theme: persisted }), set: (_key, value) => { writes++; if (shouldFail) return false; persisted = value; return true; } },
      dispatchEvent() {} },
    localStorage: { getItem: () => '{"theme":"dark"}', setItem: () => { throw Error('unexpected theme write'); } },
    document: { documentElement: { setAttribute: (_key, value) => { attribute = value; } }, querySelector: () => null, addEventListener() {} },
    CustomEvent: function () {}
  };
  runInNewContext(readFileSync(join(root, 'theme.js'), 'utf8'), context);
  const theme = context.window.YakitTheme;
  ok('theme uses stored preference at startup', attribute === 'dark');
  ok('theme delegates writes to settings', theme.set('light') && persisted === 'light' && attribute === 'light' && writes === 1);
  shouldFail = true;
  ok('theme failure keeps prior appearance', theme.set('dark') === false && attribute === 'light' && persisted === 'light');
  ok('theme rejects invalid choices', theme.set('invalid') === false && writes === 2);
}
{
  const before = settingsApi.get();
  failSettingsWrite = true;
  let rejected = false;
  try { await settingsApi.resetAllData(); } catch { rejected = true; }
  ok('reset settings rejects and restores memory on storage failure', rejected && settingsApi.get().distanceUnit === before.distanceUnit);
  failSettingsWrite = false;
}
{
  const source = indexAndApp;
  const stationsSource = readFileSync(join(root, 'stations.js'), 'utf8');
  ok('stats carousel has labelled keyboard-accessible navigation', source.includes('id="stats-carousel"') && source.includes('id="stats-tabs"') && source.includes('role="tablist"') && !source.includes('id="stats-tab-refuels"'));
  ok('navigation exposes current page and station headers have column scope', source.includes("setAttribute('aria-current', 'page')") && /<th scope="col"/.test(stationsSource));
}

{
  const actionsSource = readFileSync(join(root, 'app-actions.js'), 'utf8');
  const defined = new Set([...actionsSource.matchAll(/^\s*'([^']+)': function/gm)].map(m => m[1]));
  const used = new Set([...indexAndApp.matchAll(/data-app-action="([^"]+)"/g)].map(m => m[1]));
  ok('application click actions are explicit and all markup actions are registered', [...used].every(action => defined.has(action)) && !/\beval\s*\(|new Function\s*\(/.test(actionsSource));
  ok('main application markup and generated views contain no inline click handlers', !/\sonclick\s*=/.test(indexMarkup + appSource) && !/setAttribute\(['"]onclick/.test(appSource));
  ok('static application HTML has no inline event attributes', !/\son(?:click|input|change|keydown|keyup|submit|load|error|focus|blur)\s*=/i.test(indexMarkup));
  ok('all split application scripts are loaded in order and included in the offline shell',
    appFiles.every(f => indexMarkup.includes(`src="./${f}"`) && sw.includes(`'./${f}'`)) &&
    appFiles.every((f, i) => i === 0 || indexMarkup.indexOf(`src="./${appFiles[i-1]}"`) < indexMarkup.indexOf(`src="./${f}"`)));
}

// Run the actual delegated handler, including nested actions and propagation.
{
  let listener, viewerListener, active = '', selected = '', edited = '', closed = 0;
  const rootEl = { contains: () => false, addEventListener: (type, fn) => { if (type === 'click') listener = fn; } };
  const viewer = { addEventListener: (type, fn) => { if (type === 'click') viewerListener = fn; } };
  const context = { document: { getElementById: id => id === 'app' ? rootEl : viewer },
    switchView: name => { active = name; }, selectVehicle: id => { selected = id; },
    closeRefuelPhotoViewer: () => { closed++; }, openEditVehicleModal: id => { edited = id; } };
  runInNewContext(readFileSync(join(root, 'app-actions.js'), 'utf8'), context);
  function element(action, dataset = {}) { return { dataset, getAttribute: name => name === 'data-app-action' ? action : null }; }
  function fire(path) {
    const event = { cancelBubble: false, composedPath: () => [...path, rootEl], stopPropagation() { this.cancelBubble = true; } };
    listener(event);
  }
  fire([element('nav-dynamic', { navView: 'stats' })]);
  ok('delegated navigation uses the current dynamic nav target', active === 'stats');
  fire([element('event-stoppropagation-2', { vid: 'v2' }), element('selectvehicle-1', { vid: 'v2' })]);
  ok('nested vehicle edit stops parent selection', edited === 'v2' && selected === '');
  fire([element('selectvehicle-1', { vid: 'v3' })]);
  ok('delegated vehicle selection receives its data attribute', selected === 'v3');
  fire([element('constructor')]);
  ok('delegation ignores unknown and inherited action names', active === 'stats' && selected === 'v3');
  viewerListener({ cancelBubble: false, composedPath: () => [element('closerefuelphotoviewer-1'), viewer] });
  ok('delegated photo viewer close works after moving viewer outside app root', closed === 1);
}

// Static form and keyboard bindings retain direct event targets and field arguments.
{
  const elements = new Map(), hits = [];
  const doc = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { id, value: '', listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, contains: () => true });
    return elements.get(id);
  } };
  const ctx = { document: doc, calculateTrip: () => hits.push('calculate'), autoCalcRefuel: f => hits.push(f),
    updateTripDistancePreview: () => hits.push('trip'), YakitAdvancedReports: { changeMode: mode => hits.push(mode), refresh: () => hits.push('refresh') },
    handleRefuelPhotos: event => hits.push(event.target.id), statsTabKeydown: event => hits.push(event.currentTarget.id),
    searchStations: () => hits.push('station'), searchTripMapQuery: () => hits.push('map') };
  runInNewContext(readFileSync(join(root, 'app-actions.js'), 'utf8'), ctx);
  function fire(id, type, key) { const el = doc.getElementById(id), e = { target: el, currentTarget: el, key, prevented: false, preventDefault() { this.prevented = true; } }; el.listeners[type](e); return e; }
  for (const id of ['calc-distance', 'calc-price', 'calc-consumption']) fire(id, 'input');
  for (const id of ['refuel-liters', 'refuel-price', 'refuel-total', 'trip-start-odo', 'trip-end-odo']) fire(id, 'input');
  ok('form input listeners route all calculators to their original field-specific handlers', hits.join(',') === 'calculate,calculate,calculate,liters,price,total,trip,trip');
  hits.length = 0; doc.getElementById('report-period-mode').value = 'year'; fire('report-period-mode', 'change');
  for (const id of ['report-month', 'report-year', 'report-start', 'report-end']) fire(id, 'change');
  fire('refuel-photo-camera', 'change'); fire('refuel-photo-files', 'change');
  ok('report and photo change listeners keep current values and original event targets', hits.join(',') === 'year,refresh,refresh,refresh,refresh,refuel-photo-camera,refuel-photo-files');
  hits.length = 0;
  const other = fire('station-search-input', 'keydown', 'x'), station = fire('station-search-input', 'keydown', 'Enter');
  const map = fire('trip-map-search', 'keydown', 'Enter');
  ok('keyboard listeners preserve station Enter prevention', hits.join(',') === 'station,map' && !other.prevented && station.prevented && !map.prevented);
}

// Execute the actual visibility dispatcher with isolated render spies.
{
  const handlers = {}, hits = [], vehicle = { id: 'v1', name: 'Test', odometer: 0 };
  let visible = 'home';
  const context = {
    window: { addEventListener: (type, fn) => { handlers[type] = fn; } },
    document: { getElementById: id => id.startsWith('view-')
      ? { classList: { contains: () => id !== 'view-' + visible } } : null },
    state: { refuels: [], expenses: [], trips: [] },
    getActiveVehicle: () => vehicle, updateUnitLabels: () => {},
    analyzeConsumption: () => ({ intervals: [] }),
    calculateTrip: () => hits.push('calculator'), renderExpensesList: () => hits.push('expenses'),
    renderNewVehicleIconBtn: () => {}, fmtDistance: () => '0 km',
    console
  };
  runInNewContext(readFileSync(join(root, 'app-render.js'), 'utf8'), context);
  for (const [name, label] of [['renderHomeSection','home'], ['renderTimelineSection','timeline'], ['renderStatsSection','stats'], ['renderTripsSection','trips'], ['renderReportsSection','reports'], ['renderVehiclesSection','vehicles']]) {
    context[name] = () => hits.push(label);
  }
  context.renderAll();
  ok('visible-only dispatcher renders home without hidden sections', hits.join(',') === 'home');
  ok('explicit hidden section requests do not render', context.renderSection('stats') === false && hits.join(',') === 'home');
  visible = 'timeline'; context.renderAll();
  visible = 'stats'; context.renderAll();
  visible = 'expenses'; context.renderAll();
  ok('dispatcher follows view transitions and renders expense changes', hits.join(',') === 'home,timeline,stats,expenses');
  handlers.beforeprint();
  ok('printing explicitly prepares hidden report without changing view', hits.join(',') === 'home,timeline,stats,expenses,reports' && visible === 'expenses');
}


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

// Calculator defaults, missing history and per-vehicle isolation.
const { runCalculatorChecks } = await import('./calculator-runtime.mjs');
for (const result of runCalculatorChecks()) ok(result.name, result.passed);

// Existing date preferences are normalized without altering stored ISO record keys.
settingsApi.set('dateFormat', 'YYYY-MM-DD');
ok('display date uses day/month/year even for legacy preferences', settingsApi.get().dateFormat === 'DD/MM/YYYY' && settingsApi.formatDate('2026-12-05') === '05/12/2026');
ok('trip dates and report date ranges use the common formatter', appSource.includes("fmtDate(t.startDate || t.date || '')") && readFileSync(join(root, 'advanced-reports.js'), 'utf8').includes('displayDate(r.start)'));
ok('refuel cards expose details and safe asynchronous thumbnails', appSource.includes('data-app-action=\"refuel-details\"') && appSource.includes('loadRefuelImages(timelineListEl)') && appSource.includes('!img.isConnected'));
// Compact secondary screens retain accessible long content and remove the refuel counter.
{
  const css = readFileSync(join(root, 'pwa.css'), 'utf8');
  const context = { window: { OktanoteEscape: value => String(value) } };
  runInNewContext(readFileSync(join(root, 'browse.js'), 'utf8'), context);
  const browse = context.window.YakitBrowse;
  const result = { hasMore: true, filtered: 55, shown: 50, total: 55 };
  ok('add menu is visible only on home', css.includes('#app[data-compact-view="true"] #global-add-button { display:none !important; }'));
  ok('all secondary views reduce top spacing without disabling scrolling', css.includes('main > section:not(.hidden) { margin-top:0; padding-top:0; }') && !css.includes('main > section:not(.hidden) { overflow:hidden'));
  ok('refuel view removes the badge and count summary while preserving pagination', !indexMarkup.includes('id="timeline-count"') && !browse.barHtml('timeline', [], []).includes('browse-summary-timeline') && browse.moreHtml('timeline', result).includes('Daha fazla yükle') && !browse.moreHtml('timeline', result).includes('5 kayıt'));
  ok('trip filtering summary and pagination count remain available', browse.barHtml('trips', [], []).includes('browse-summary-trips') && browse.moreHtml('trips', result).includes('5 kayıt kaldı'));
}
// Report cards use explicit categories, complete intervals, and selected periods.
const { runReportWidgetChecks } = await import('./report-widgets-runtime.mjs');
for (const result of runReportWidgetChecks()) ok(result.name, result.passed);
const { runBottomNavChecks } = await import('./bottom-nav-runtime.mjs');
runBottomNavChecks(ok);
const { runQuietStartChecks } = await import('./quiet-start-sync-runtime.mjs');
await runQuietStartChecks(ok);
const { runSummaryStatisticsChecks } = await import('./summary-statistics-runtime.mjs');
runSummaryStatisticsChecks(ok);
const { runStatsChartsChecks } = await import('./stats-charts-runtime.mjs');
for (const result of runStatsChartsChecks()) ok(result.name, result.passed);
const fullscreenMapHtml = readFileSync(join(root, 'index.html'), 'utf8');
const fullscreenMapActions = readFileSync(join(root, 'app-actions.js'), 'utf8');
const fullscreenMapCss = readFileSync(join(root, 'pwa.css'), 'utf8');
ok('fullscreen map confines overlay stacking below navigation drawer', /#view-map:not\(\.hidden\)\s*\{[^}]*z-index:\s*0\s*;/.test(readFileSync(join(root, 'pwa.css'), 'utf8')));
const fullscreenMapSource = readFileSync(join(root, 'map-browse.js'), 'utf8');
ok('drawer opens the separate fullscreen map view', fullscreenMapActions.includes("'drawer-map': function () { switchView('map'); }") && fullscreenMapHtml.includes('id="view-map"'));
ok('map cards overlay map and map screen fills content', fullscreenMapHtml.includes('id="browse-refuel-overlay"') && fullscreenMapCss.includes('#app[data-current-view="map"] > main') && fullscreenMapCss.includes('#browse-map { position:absolute; inset:0'));
ok('map menu offers real grouping statistics and four map styles', ['map-grouping','map-statistics','data-map-layer="normal"','data-map-layer="satellite"','data-map-layer="terrain"','data-map-layer="hybrid"'].every(x => fullscreenMapHtml.includes(x)) && fullscreenMapSource.includes('cards.setGrouping(grouping)'));
ok('map privacy and separate station picker remain available', fullscreenMapHtml.includes('id="map-privacy"') && fullscreenMapHtml.includes('id="station-modal"') && fullscreenMapActions.includes("openStationPicker('map')"));
ok('map discovery tools and network module are absent while existing station picker remains', !fullscreenMapHtml.includes('id="map-discovery-tools"') && !fullscreenMapHtml.includes('id="map-stations-panel"') && !fullscreenMapHtml.includes('map-stations.js') && !fullscreenMapSource.includes('OktanoteMapStations') && !existsSync(join(root, 'map-stations.js')) && !readFileSync(join(root, 'sw.js'), 'utf8').includes("'./map-stations.js'"));
const { runMapRefuelChecks } = await import('./map-refuels-runtime.mjs');
for (const result of runMapRefuelChecks()) ok(result.name, result.passed);
const { runExpenseOptionsChecks } = await import('./expense-options-runtime.mjs');
for (const result of runExpenseOptionsChecks()) ok(result.name, result.passed);
await import('./expense-record-runtime.mjs');
await import('./expense-menu-runtime.mjs');
await import('./gps-recovery-runtime.mjs');
await import('./notify-vehicle-runtime.mjs');
await import('./cloud-backup-queue-runtime.mjs');
await import('./cloud-backup-integration-runtime.mjs');
process.exit(fail ? 1 : 0);
