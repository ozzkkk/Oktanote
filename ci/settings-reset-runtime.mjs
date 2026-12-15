import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error('Missing production function: ' + signature);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unclosed function: ' + signature);
}

function createSettingsResetHarness(options = {}) {
  const SETTINGS_KEY = 'oktanoteSettings';
  const AUTO_STATUS_KEY = 'oktanoteAutoBackupStatus';
  const previousSettings = { language: 'en', autoLocalBackup: true, localBackupKeep: 30, theme: 'dark' };
  const DEFAULTS = { language: 'tr', autoLocalBackup: false, localBackupKeep: 7, theme: 'light' };
  const storage = new Map([
    [SETTINGS_KEY, JSON.stringify(previousSettings)],
    [AUTO_STATUS_KEY, JSON.stringify({ lastError: 'old' })]
  ]);
  const events = { backupClears: 0 };
  const context = {
    Object, JSON, Error, Promise,
    SETTINGS_KEY, AUTO_STATUS_KEY, DEFAULTS,
    settings: { ...previousSettings },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    validate() {},
    save() {
      if (options.failSave) {
        // Simulate a storage adapter that changed bytes before reporting failure.
        storage.set(SETTINGS_KEY, JSON.stringify(context.settings));
        return false;
      }
      storage.set(SETTINGS_KEY, JSON.stringify(context.settings));
      return true;
    },
    restoreSettingsSnapshot(snapshot) { context.settings = { ...snapshot }; },
    async clearLocalBackups() {
      events.backupClears++;
      if (options.failBackupClear) throw new Error('IndexedDB unavailable');
      return true;
    }
  };
  const source = readFileSync(new URL('../settings.js', import.meta.url), 'utf8');
  runInNewContext(extractFunction(source, 'async function resetAllData()'), context, { timeout: 3000 });
  return { context, events, previousSettings, raw: () => storage.get(SETTINGS_KEY), hasStatus: () => storage.has(AUTO_STATUS_KEY) };
}

export async function runSettingsResetChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const success = createSettingsResetHarness();
  await success.context.resetAllData();
  check('settings reset persists defaults before clearing local backups',
    JSON.parse(success.raw()).language === 'tr' &&
    JSON.parse(success.raw()).autoLocalBackup === false &&
    success.events.backupClears === 1 &&
    !success.hasStatus());

  const failed = createSettingsResetHarness({ failSave: true });
  const before = failed.raw();
  let rejected = false;
  try { await failed.context.resetAllData(); } catch (error) {
    rejected = /mevcut ayarlar ve uygulama içi yedekler korundu/i.test(error.message);
  }
  check('failed settings reset restores previous memory and storage and never clears backups',
    rejected &&
    JSON.stringify(failed.context.settings) === JSON.stringify(failed.previousSettings) &&
    failed.raw() === before &&
    failed.events.backupClears === 0 &&
    failed.hasStatus());

  const backupFailure = createSettingsResetHarness({ failBackupClear: true });
  let backupClearRejected = false;
  try { await backupFailure.context.resetAllData(); } catch (_) { backupClearRejected = true; }
  check('backup deletion failure is surfaced after settings reset instead of silently reported as success',
    backupClearRejected &&
    JSON.parse(backupFailure.raw()).language === 'tr' &&
    backupFailure.events.backupClears === 1);

  return checks;
}
