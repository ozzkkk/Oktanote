// Sync first-party release metadata from version.json; no runtime JSON fetch.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.slice(2).includes('--check');
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--check')) throw new Error('Usage: node tools/sync-version.mjs [--check]');
const { appVersion, cacheRevision } = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
if (typeof appVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(appVersion)) throw new Error('Invalid appVersion in version.json');
if (typeof cacheRevision !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(cacheRevision)) throw new Error('Invalid cacheRevision in version.json');
const cacheVersion = `${appVersion}-${cacheRevision}`;
const headers = [
  'a11y.js', 'advanced-reports.js', 'app.js', 'app-actions.js', 'app-refuel.js', 'app-render.js', 'app-vehicles.js', 'auth.js', 'browse.js', 'budget.js', 'charts.js',
  'contact.js', 'csv-import.js', 'data-safety.js', 'gps.js', 'guards.js', 'i18n.js',
  'legal.js', 'maintenance.js', 'map-loader.js', 'notify.js', 'ocr.js', 'oktanote-date.js', 'oktanote-escape.js', 'oktanote-ui.js',
  'pwa.js', 'settings-ui.js', 'settings.js', 'stations.js', 'sw.js', 'sync-plan.js', 'sync.js', 'theme.js',
  'weather.js', 'pwa.css'
];
const edits = new Map();
function update(file, regex, replacement) {
  const previous = edits.has(file) ? edits.get(file) : readFileSync(join(root, file), 'utf8');
  const matches = [...previous.matchAll(new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g'))];
  if (matches.length !== 1) throw new Error(`${file}: expected one version marker, found ${matches.length}`);
  edits.set(file, previous.replace(regex, replacement));
}
for (const file of headers) {
  update(file, /^(\/\* Oktanote v)\d+\.\d+(?:\.\d+)?(?=\s*—)/, `$1${appVersion}`);
}
update('settings.js', /var APP_VERSION = '[^']+';/, `var APP_VERSION = '${appVersion}';`);
update('sw.js', /const CACHE_VERSION = '[^']+';/, `const CACHE_VERSION = '${cacheVersion}';`);
update('legal.js', /(window\.YakitSettings\.APP_VERSION\) \|\| ')[^']+(')/, `$1${appVersion}$2`);
update('serve.py', /^(# Oktanote v)\d+\.\d+\.\d+/m, `$1${appVersion}`);
update('README.md', /(Güncel uygulama sürümü: \*\*)\d+\.\d+\.\d+(\*\*)/, `$1${appVersion}$2`);
update('KURULUM.txt', /(Güncel uygulama sürümü: )\d+\.\d+\.\d+/, `$1${appVersion}`);
update('supabase/README.md', /(## App sync behavior \(v)\d+\.\d+\.\d+(\))/, `$1${appVersion}$2`);
let changed = false;
for (const [file, content] of edits) {
  if (content === readFileSync(join(root, file), 'utf8')) continue;
  changed = true;
  if (check) console.error(`Version out of sync: ${file}`);
  else { writeFileSync(join(root, file), content); console.log(`Updated ${file}`); }
}
if (check && changed) process.exitCode = 1;
if (!changed) console.log('Version metadata is synchronized.');
