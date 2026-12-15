// Runtime checks for the production photo-store and URL-resolution functions.
// These checks execute the actual implementations from index.html against a
// deterministic in-memory IndexedDB test double; no browser or user data is used.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error('Production function not found: ' + signature);
  const signatureEnd = source.indexOf(') {', start);
  if (signatureEnd < 0) throw new Error('Function body not found: ' + signature);
  const open = signatureEnd + 2;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unclosed production function: ' + signature);
}

function extractMethod(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error('Production method not found: ' + signature);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) {
      return 'async function replaceAllPhotos(records) {' + source.slice(open + 1, i) + '}';
    }
  }
  throw new Error('Unclosed production method: ' + signature);
}

export async function runPhotoRestoreRuntimeChecks() {
  const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../app-refuel.js', import.meta.url), 'utf8');
  const rows = new Map();
  const revoked = [];
  const created = [];
  const transactionModes = [];
  let failNextPut = false;
  const fakeDb = {
    transaction(_storeName, mode) {
      transactionModes.push(mode);
      const snapshot = new Map(rows);
      const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
      let aborted = false;
      let completionScheduled = false;
      const scheduleComplete = () => {
        if (completionScheduled) return;
        completionScheduled = true;
        setTimeout(() => { if (!aborted) tx.oncomplete?.(); }, 0);
      };
      const store = {
        put(record) {
          if (aborted) return;
          if (failNextPut) {
            failNextPut = false;
            aborted = true;
            rows.clear();
            snapshot.forEach((value, key) => rows.set(key, value));
            tx.error = new Error('simulated IndexedDB write failure');
            setTimeout(() => tx.onabort?.(), 0);
            return;
          }
          rows.set(String(record.id), record);
          scheduleComplete();
        },
        get(id) {
          const req = { result: undefined, onsuccess: null, onerror: null };
          setTimeout(() => { req.result = rows.get(String(id)) || null; req.onsuccess?.(); }, 0);
          return req;
        },
        clear() {
          if (aborted) return;
          rows.clear();
          scheduleComplete();
        }
      };
      tx.objectStore = () => store;
      return tx;
    }
  };

  const context = {
    PHOTO_STORE: 'photos',
    photoDb: fakeDb,
    photoDbFailed: false,
    photoUrlCache: new Map(),
    openPhotoDb: async () => fakeDb,
    isIdbRef: ref => typeof ref === 'string' && ref.startsWith('idb:'),
    refToId: ref => ref.slice(4),
    URL: {
      createObjectURL(blob) {
        const url = 'blob:okt-runtime-' + (created.length + 1);
        created.push({ url, blob });
        return url;
      },
      revokeObjectURL(url) { revoked.push(url); }
    },
    Blob,
    Map,
    Promise,
    Error,
    String,
    Date,
    console,
    setTimeout,
    currentRefuelPhotos: ['idb:pmxlu50rncwc94b'],
    showToast: message => { context.toast = message; },
    document: {
      body: { appendChild(element) { element.parentElement = this; } },
      getElementById(id) { return id === 'refuel-photo-viewer' ? context.viewer : id === 'refuel-photo-viewer-image' ? context.viewerImage : null; }
    },
    viewer: {
      id: 'refuel-photo-viewer',
      parentElement: { id: 'app-root' },
      style: {},
      attributes: {},
      classes: new Set(['hidden']),
      classList: {
        remove(name) { context.viewer.classes.delete(name); },
        add(name) { context.viewer.classes.add(name); }
      },
      setAttribute(name, value) { context.viewer.attributes[name] = value; }
    },
    viewerImage: {
      src: '',
      removeAttribute(name) { if (name === 'src') this.src = ''; }
    }
  };

  const functions = [
    extractFunction(source, 'async function idbPutPhoto('),
    extractFunction(source, 'async function idbGetPhoto('),
    extractFunction(source, 'async function idbClearPhotos('),
    extractFunction(source, 'async function idbReplaceAllPhotos('),
    extractFunction(source, 'async function resolvePhotoUrl('),
    extractFunction(source, 'async function openRefuelPhoto('),
    extractFunction(source, 'async function showRefuelPhotoReference('),
    extractFunction(source, 'function closeRefuelPhotoViewer('),
    extractMethod(source, 'replaceAllPhotos: async (records) => {')
  ];
  runInNewContext(functions.join('\n') + '\nthis.photoApi = { idbPutPhoto, idbGetPhoto, idbClearPhotos, idbReplaceAllPhotos, resolvePhotoUrl, openRefuelPhoto, closeRefuelPhotoViewer, replaceAllPhotos };', context, { timeout: 3000 });
  const api = context.photoApi;
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const original = new Blob(['sample-jpeg-payload'], { type: 'image/jpeg' });
  await api.replaceAllPhotos([{ id: 'pmxlu50rncwc94b', blob: original }]);
  const stored = await api.idbGetPhoto('pmxlu50rncwc94b');
  check('photo-store replacement uses one read-write transaction',
    transactionModes.filter(mode => mode === 'readwrite').length === 1);
  check('photo restore writes the exact referenced ID to IndexedDB', !!stored && stored.id === 'pmxlu50rncwc94b');
  check('photo restore preserves non-empty JPEG blob data', !!stored && stored.blob.type === 'image/jpeg' && stored.blob.size === original.size);

  const url = await api.resolvePhotoUrl('idb:pmxlu50rncwc94b');
  check('photo reference resolves to a blob URL after restore', typeof url === 'string' && url.startsWith('blob:'));
  check('resolved URL is created from the restored JPEG blob',
    created.length === 1 && created[0].blob.type === 'image/jpeg' && created[0].blob.size === original.size);

  await api.openRefuelPhoto(0);
  check('restored photo thumbnail click opens the full-screen viewer',
    context.viewerImage.src === url && !context.viewer.classes.has('hidden') &&
    context.viewer.attributes['aria-hidden'] === 'false');
  check('photo viewer is moved above app modal stacking contexts',
    context.viewer.parentElement === context.document.body &&
    context.viewer.style.position === 'fixed' && context.viewer.style.zIndex === '2147483647');
  api.closeRefuelPhotoViewer({ target: context.viewer });
  check('photo viewer close clears the image and hides the viewer',
    context.viewerImage.src === '' && context.viewer.classes.has('hidden') &&
    context.viewer.attributes['aria-hidden'] === 'true');

  const cachedUrl = await api.resolvePhotoUrl('idb:pmxlu50rncwc94b');
  check('repeated photo resolution reuses the cached object URL', cachedUrl === url && created.length === 1);

  const idsBeforeInvalidReplacement = [...rows.keys()].sort().join(',');
  const transactionsBeforeInvalidReplacement = transactionModes.length;
  let invalidReplacementRejected = false;
  try {
    await api.replaceAllPhotos([
      { id: 'valid-staged-photo', blob: new Blob(['valid'], { type: 'image/jpeg' }) },
      { id: 'invalid-staged-photo', blob: new Blob([], { type: 'image/jpeg' }) }
    ]);
  } catch (_) { invalidReplacementRejected = true; }
  check('invalid photo replacement is rejected before existing photos are cleared',
    invalidReplacementRejected &&
    [...rows.keys()].sort().join(',') === idsBeforeInvalidReplacement &&
    transactionModes.length === transactionsBeforeInvalidReplacement);

  const beforeFailedTransaction = [...rows.keys()].sort().join(',');
  failNextPut = true;
  let transactionFailureRejected = false;
  try {
    await api.replaceAllPhotos([{ id: 'failed-photo', blob: new Blob(['failure'], { type: 'image/jpeg' }) }]);
  } catch (_) { transactionFailureRejected = true; }
  check('aborted IndexedDB replacement restores the complete previous photo set',
    transactionFailureRejected && [...rows.keys()].sort().join(',') === beforeFailedTransaction);

  const replacement = new Blob(['replacement-jpeg-payload'], { type: 'image/jpeg' });
  const readWriteCountBeforeReplacement = transactionModes.filter(mode => mode === 'readwrite').length;
  await api.replaceAllPhotos([{ id: 'pmxlu50rncwc94b', blob: replacement }]);
  check('successful photo replacement is committed in exactly one IndexedDB transaction',
    transactionModes.filter(mode => mode === 'readwrite').length === readWriteCountBeforeReplacement + 1);
  check('replacing restored photos revokes old object URLs', revoked.includes(url));
  const replacementUrl = await api.resolvePhotoUrl('idb:pmxlu50rncwc94b');
  check('photo reference resolves again after photo-store replacement',
    typeof replacementUrl === 'string' && replacementUrl !== url && created.length === 2);

  const missing = await api.resolvePhotoUrl('idb:not-in-store');
  check('missing IndexedDB photo reference returns no image URL', missing === null);
  return checks;
}
