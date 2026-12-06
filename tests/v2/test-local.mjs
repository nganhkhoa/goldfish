import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../../static/v2/storage.js', import.meta.url),'utf8');
const { createStorage } = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
globalThis.localStorage = { data:{}, setItem(k,v){this.data[k]=String(v)}, getItem(k){return this.data[k]??null} };
globalThis.location = {href:'https://example.test/app/'};
globalThis.google = {accounts:{oauth2:{initTokenClient(x){return {requestAccessToken(){x.callback({access_token:'token',expires_in:3600})}}}}}};
let files = [], onPost = null, broken = false;
globalThis.fetch = async (input, init={}) => {
 const url=new URL(input); const path=url.pathname;
 if (path.endsWith('.json.gz')) {
   const lang=path.match(/(cn|jp|ko)\.json.gz/)[1];
   const bytes = gzipSync(Buffer.from(broken && lang==='jp' ? '[{"id":"bad"},' : JSON.stringify([{id:lang+'1',word:'水'}, {id:lang+'2',meaning:'escaped \\" { }'}])));
   return new Response(new ReadableStream({start(c){ for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.subarray(i,i+7)); c.close(); }}));
 }
 if (path.endsWith('/about')) return Response.json({user:{permissionId:'account1'}});
 if (url.hostname==='www.googleapis.com' && path==='/drive/v3/files') return Response.json({files});
 if (path==='/upload/drive/v3/files') {
   const blob=init.body.get('file'); const envelope=JSON.parse(await blob.text());
   const file={id:'file1',name:'goldfish_learning_v1.json',version:'1',modifiedTime:'2026-01-01T00:00:00Z',trashed:false};
   files.push(file); globalThis.remoteEnvelope=envelope;
   if(onPost) await onPost();
   return Response.json(file);
 }
 if (path==='/drive/v3/files/file1') return url.searchParams.get('alt')==='media' ? Response.json(globalThis.remoteEnvelope) : Response.json(files[0]);
 throw new Error('Unexpected URL '+input);
};
const a=createStorage();
assert.deepEqual(await a.dictionaryStatus(),{ready:false,counts:{cn:0,jp:0,ko:0}});
broken=true;
await assert.rejects(a.installDictionaries(), e=>e.code==='INVALID_DICTIONARY');
assert.deepEqual((await a.dictionaryStatus()).counts,{cn:2,jp:0,ko:0});
broken=false;
await a.installDictionaries();
assert.equal((await a.dictionaryStatus()).ready,true);
assert.equal((await a.getEntries('ja')).length,2);
const id=await a.save('ja','jp1');
assert.equal(await a.save('jp','jp1'),id); assert.equal(await a.isSaved('ja','jp1'),true);
assert.ok(localStorage.getItem('local_modified')); assert.equal((await a.getNotebook()).length,1);
assert.equal(await a.unsave('ja','jp1'),true); assert.equal(await a.isSaved('jp','jp1'),false);
await a.saveLearning({progress:{a:1}}); assert.deepEqual(await a.loadLearning(),{progress:{a:1}});
await assert.rejects(a.saveLearning({n:NaN}),e=>e.code==='INVALID_LEARNING');
await assert.rejects(a.syncLearning({action:'inspect'}),e=>e.code==='SIGN_IN_REQUIRED');
a.close(); console.log('Dictionary and local learning tests passed');
