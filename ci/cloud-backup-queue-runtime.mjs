// Tests the queue without network or live user data.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
const context = {window:{},setTimeout,clearTimeout};
runInNewContext(readFileSync(new URL('../cloud-backup-queue.js',import.meta.url),'utf8'),context);
const storageMap = new Map();
const storage = { getItem:k=>storageMap.get(k)||null, setItem:(k,v)=>storageMap.set(k,v), removeItem:k=>storageMap.delete(k) };
let owner='A', token=0, saved=[], ready=true, photoWarning=null, buildGate=null, saveGate=null;
const queue=context.window.OktanoteCloudBackupQueue.create({storage, randomToken:()=>String(++token),getOwner:async()=>owner,isReady:()=>ready,
  buildBackup:async()=>{ if(buildGate) await buildGate; return {photoWarning}; }, validateBackup:()=>null,
  saveBackup:async(_payload,kind,expected)=>{ if(saveGate) await saveGate; saved.push({kind,expected}); return {id:String(saved.length)}; }});
queue.enqueue('A');
owner='B';
await assert.rejects(queue.attempt('A','auto'),/farklı/);
assert.ok(queue.pending('A'),'a different account must not consume the pending marker');
owner='A'; ready=false;
await assert.rejects(queue.attempt('A','auto'),/tamamlanana/);
ready=true; photoWarning='photo unavailable';
await assert.rejects(queue.attempt('A','auto'),/photo unavailable/);
assert.ok(queue.pending('A')); photoWarning=null;
let release;
buildGate=new Promise(r=>release=r);
const changing=queue.attempt('A','auto');
await new Promise(r=>setTimeout(r,0)); queue.enqueue('A'); release(); buildGate=null;
await assert.rejects(changing,/değişti/);
assert.equal(saved.length,0,'changed snapshot must not be uploaded');
let finish;
saveGate=new Promise(r=>finish=r);
const upload=queue.attempt('A','auto');
await new Promise(r=>setTimeout(r,0)); queue.enqueue('A'); finish(); saveGate=null;
await upload;
assert.ok(queue.pending('A'),'newer pending change must survive in-flight completion');
await queue.attempt('A','auto');
assert.equal(queue.pending('A'),null);
queue.enqueue('A');
const restoredQueue=context.window.OktanoteCloudBackupQueue.create({storage, randomToken:()=>String(++token), getOwner:async()=>owner,isReady:()=>true,
  buildBackup:async()=>({}), validateBackup:()=>null, saveBackup:async(_backup,kind,expected)=>{ saved.push({kind,expected}); return {id:'restart'}; }});
assert.ok(restoredQueue.pending('A'), 'pending marker survives queue recreation');
await restoredQueue.attempt('A','auto');
assert.equal(queue.pending('A'),null);
await queue.attempt('A','manual');
assert.equal(saved.at(-1).kind,'manual');
console.log('PASS cloud backup queue: identity, offline retention, photo errors and in-flight changes');
