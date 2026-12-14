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
  const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const rows = new Map();
  const revoked = [];
  const created = [];
  const fakeDb = {
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null };
      const store = {
        put(record) {
          rows.set(String(record.id), record);
          setTimeout(() => tx.oncomplete?.(), 0);
        },
        get(id) {
          const req = { result: undefined, onsuccess: null, onerror: null };
          setTimeout(() => { req.result = rows.get(String(id)) || null; req.onsuccess?.(); }, 0);
          return req;
        },
        clear() {
          rows.clear();
          setTimeout(() => tx.oncomplete?.(), 0);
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
    extractFunction(source, 'async function resolvePhotoUrl('),
    extractFunction(source, 'async function openRefuelPhoto('),
    extractFunction(source, 'function closeRefuelPhotoViewer('),
    extractMethod(source, 'replaceAllPhotos: async (records) => {')
  ];
  runInNewContext(functions.join('\n') + '\nthis.photoApi = { idbPutPhoto, idbGetPhoto, idbClearPhotos, resolvePhotoUrl, openRefuelPhoto, closeRefuelPhotoViewer, replaceAllPhotos };', context, { timeout: 3000 });
  const api = context.photoApi;
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const original = new Blob(['sample-jpeg-payload'], { type: 'image/jpeg' });
  await api.replaceAllPhotos([{ id: 'pmxlu50rncwc94b', blob: original }]);
  const stored = await api.idbGetPhoto('pmxlu50rncwc94b');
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

  const replacement = new Blob(['replacement-jpeg-payload'], { type: 'image/jpeg' });
  await api.replaceAllPhotos([{ id: 'pmxlu50rncwc94b', blob: replacement }]);
  check('replacing restored photos revokes old object URLs', revoked.includes(url));
  const replacementUrl = await api.resolvePhotoUrl('idb:pmxlu50rncwc94b');
  check('photo reference resolves again after photo-store replacement',
    typeof replacementUrl === 'string' && replacementUrl !== url && created.length === 2);

  const missing = await api.resolvePhotoUrl('idb:not-in-store');
  check('missing IndexedDB photo reference returns no image URL', missing === null);
  return checks;
}
