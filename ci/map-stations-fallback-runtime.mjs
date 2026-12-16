import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
let calls=[], responses=[], requestOptions=[];
const ctx={window:{},document:{},Number,Math,Array,Uint8Array,Set,Error,encodeURIComponent,AbortController,setTimeout,clearTimeout,URLSearchParams,localStorage:{getItem:()=>null},
  fetch:async (url,options)=>{calls.push(url);requestOptions.push(options);const r=responses.shift();if(typeof r==='function')return r(options);if(r instanceof Error)throw r;return r;}};
runInNewContext(readFileSync('map-stations.js','utf8'),ctx);
const api=ctx.window.OktanoteMapStations;
const signal=()=>new AbortController().signal;
const ok=()=>({ok:true,json:async()=>({elements:[{id:1}]})});
responses=[{ok:false,status:502},ok()];
assert.equal((await api.requestOverpass('query',signal())).length,1);
assert.equal(calls.length,2);assert.ok(calls[1].includes('overpass.kumi.systems'));assert.equal(requestOptions[0].referrerPolicy,'origin','provider receives only the site origin');
calls=[];responses=[{ok:false,status:406},ok()];assert.equal((await api.requestOverpass('query',signal())).length,1);assert.equal(calls.length,2,'a server-specific 406 uses the second provider');
calls=[];responses=[{ok:true,json:async()=>{throw new SyntaxError('Unexpected token <, XML');}},ok()];
assert.equal((await api.requestOverpass('query',signal())).length,1,'invalid JSON retries a different service');assert.equal(calls.length,2);
calls=[];responses=[opts=>new Promise((_resolve,reject)=>opts.signal.addEventListener('abort',()=>{let e=new Error('timeout');e.name='AbortError';reject(e)})),ok()];
assert.equal((await api.requestOverpass('query',signal(),10)).length,1,'per-service timeout leaves time for fallback');assert.equal(calls.length,2);
calls=[];responses=[{ok:false,status:400}];await assert.rejects(api.requestOverpass('query',signal()),/HTTP 400/);assert.equal(calls.length,1);
calls=[];const aborted=new AbortController();responses=[opts=>new Promise((_resolve,reject)=>opts.signal.addEventListener('abort',()=>{let e=new Error('cancel');e.name='AbortError';reject(e)})),ok()];
const pending=api.requestOverpass('query',aborted.signal,200);aborted.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(calls.length,1,'user cancellation does not contact another provider');
calls=[];responses=[{ok:true,json:async()=>{throw new SyntaxError('Unexpected token <, XML');}},{ok:true,json:async()=>{throw new SyntaxError('Unexpected token <, XML');}}];
await assert.rejects(api.requestOverpass('query',signal()),error=>!error.message.includes('Unexpected')&&error.message.includes('servislerine'));
calls=[];responses=[{ok:true,json:async()=>({features:[
 {geometry:{coordinates:[26.57,41.68]},properties:{osm_type:'N',osm_id:123,osm_key:'amenity',osm_value:'fuel',name:'Station'}},
 {geometry:{coordinates:[26.58,41.68]},properties:{osm_type:'W',osm_id:124,osm_key:'shop',osm_value:'fuel'}},
 {geometry:{coordinates:[26.57,41.68]},properties:{osm_type:'N',osm_id:123,osm_key:'amenity',osm_value:'fuel'}}]})}];
const approximate=await api.requestPhoton([{lat:41.68,lon:26.57}],signal(),()=>true);
assert.equal(approximate.length,1);assert.equal(approximate[0].id,'123');assert.ok(calls[0].includes('/reverse?')&&calls[0].includes('amenity%3Afuel'));
assert.equal(api.photonSamples([[26.5,41.6],[29,41]]).length,5);
assert.equal(api.nearRoute(41.6,26.5,[[26.5,41.6],[26.6,41.6]]),true);
assert.equal(api.nearRoute(42,26.5,[[26.5,41.6],[26.6,41.6]]),false);
console.log('PASS station fallback for timeout, malformed response, client errors and cancellation');
