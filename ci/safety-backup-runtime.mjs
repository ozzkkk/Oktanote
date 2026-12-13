// Runtime checks for safety-backup deduplication semantics.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error('Production helper not found: ' + signature);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unclosed production helper: ' + signature);
}

export function runSafetyBackupChecks() {
  const source = readFileSync(new URL('../settings.js', import.meta.url), 'utf8');
  const helper = extractFunction(source, 'function safetyBackupFingerprint(');
  const context = {};
  runInNewContext(helper + '\\nthis.fingerprint = safetyBackupFingerprint;', context, { timeout: 1000 });
  const fingerprint = context.fingerprint;
  const base = {
    format: 'oktanote-backup', version: 7, createdAt: '2026-12-13T10:00:00.000Z',
    appVersion: '12.9.29', settings: { lastBackupAt: '2026-12-13T09:00:00.000Z', theme: 'dark' },
    state: { refuels: [{ id: 'r1', liters: 30 }] }, photos: { p1: 'data:image/jpeg;base64,AA==' }, photoCount: 1
  };
  const later = JSON.parse(JSON.stringify(base));
  later.createdAt = '2026-12-13T10:05:00.000Z';
  later.settings.lastBackupAt = '2026-12-13T10:04:00.000Z';
  const changedRecord = JSON.parse(JSON.stringify(later));
  changedRecord.state.refuels[0].liters = 31;
  const changedPhoto = JSON.parse(JSON.stringify(later));
  changedPhoto.photos.p1 = 'data:image/jpeg;base64,BBBB';
  return [
    { name: 'same data reuses safety fingerprint despite new backup timestamps', passed: fingerprint(base) === fingerprint(later) },
    { name: 'changed app records produce a different safety fingerprint', passed: fingerprint(base) !== fingerprint(changedRecord) },
    { name: 'changed photo payload produces a different safety fingerprint', passed: fingerprint(base) !== fingerprint(changedPhoto) },
    { name: 'safety snapshot lookup reuses a matching prior safety record', passed: /item\\.kind !== 'safety'/.test(source) && /item\\.safetyFingerprint \\|\\| safetyBackupFingerprint\\(item\\.payload\\)/.test(source) },
    { name: 'restore entry point rejects concurrent restore attempts and releases its lock', passed: /if \\(restoreInProgress\\) throw new Error/.test(source) && /finally \\{ restoreInProgress = false; \\}/.test(source) }
  ];
}
