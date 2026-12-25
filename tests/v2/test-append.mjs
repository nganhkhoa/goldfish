import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source=await readFile(new URL('../../static/v2/storage.js', import.meta.url),'utf8');
const {createStorage}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
globalThis.localStorage={setItem(){},getItem(){return null}}; globalThis.location={href:'https://example.test/'};
let account='one'; globalThis.google={accounts:{oauth2:{initTokenClient(x){return {requestAccessToken(){x.callback({access_token:account,expires_in:3600})}}}}}};
const dbs=new Map([['one',[]],['two',[]]]); let number=0, onPost=null, postFail=false, hidden=false;
const clean=f=>{let {body,...metadata}=f; return metadata;};
globalThis.fetch=async(input,init={})=>{
 const url=new URL(input), path=url.pathname, token=init.headers?.Authorization?.slice(7), files=dbs.get(token);
 if(path==='/drive/v3/about') return Response.json({user:{permissionId:token}});
 if(path==='/drive/v3/files') return Response.json({files:files.filter(f=>!f.hidden).map(clean)});
 if(path==='/upload/drive/v3/files'){
   assert.equal(url.searchParams.get('uploadType'),'multipart');
   assert.equal(init.method,'POST');
   const match=/^multipart\/related;\s*boundary=(.+)$/i.exec(init.body.type);
   assert.ok(match, 'Drive upload must use multipart/related');
   const boundary=match[1], text=await init.body.text();
   const parts=text.split(`--${boundary}`);
   assert.equal(parts.length,4); assert.equal(parts[0],''); assert.equal(parts[3],'--\r\n');
   const parsePart=part=>{ const m=/^\r\nContent-Type: application\/json; charset=UTF-8\r\n\r\n([\s\S]*)\r\n$/i.exec(part); assert.ok(m); return JSON.parse(m[1]); };
   const meta=parsePart(parts[1]), body=parsePart(parts[2]);
   assert.deepEqual(meta.parents,['appDataFolder']);
   const f={id:'file'+(++number),name:meta.name,version:'1',createdTime:new Date(1700000000000+number*1000).toISOString(),modifiedTime:'2026-01-01T00:00:00Z',trashed:false,body,hidden}; files.push(f);
   if(onPost) await onPost();
   if(postFail) throw new Error('lost response');
   return Response.json(clean(f));
 }
 if(path.startsWith('/drive/v3/files/')){
   const f=files.find(x=>x.id===path.split('/').pop());
   if(!f)return new Response('',{status:404});
   return Response.json(url.searchParams.get('alt')==='media'?f.body:clean(f));
 }
 throw new Error('unexpected '+input);
};
const a=createStorage(); await a.saveLearning({value:1}); await a.signIn();
onPost=async()=>a.saveLearning({value:2}); const first=await a.backupLearning(); onPost=null;
assert.equal(first.status,'backed-up-local-changed'); assert.equal(dbs.get('one').length,1);
const second=await a.backupLearning(); assert.equal(second.status,'backed-up'); assert.notEqual(first.fileId,second.fileId); assert.equal(dbs.get('one').length,2);
assert.equal((await a.backupLearning()).status,'up-to-date');
let listing=await a.listLearningBackups(); assert.equal(listing.snapshots.length,2); assert.equal(listing.suggestedFileId,second.fileId);
await assert.rejects(a.previewLearningRestore(),e=>e.code==='SELECT_SNAPSHOT');
const preview=await a.previewLearningRestore(first.fileId); assert.deepEqual(preview.state,{value:1});
await a.saveLearning({value:3}); await assert.rejects(a.restoreLearning(preview.previewId,{confirm:true}),e=>e.code==='LOCAL_CHANGED');
const p2=await a.previewLearningRestore(first.fileId); await assert.rejects(a.restoreLearning(p2.previewId),e=>e.code==='CONFIRM_REQUIRED');
await a.restoreLearning(p2.previewId,{confirm:true}); assert.deepEqual(await a.loadLearning(),{value:1});
// Concurrent distinct devices create independent snapshots and preserve each branch.
const original=indexedDB; globalThis.indexedDB=new IDBFactory(); const b=createStorage(); await b.saveLearning({other:1}); await b.signIn();
await a.saveLearning({value:4});
const [ra,rb]=await Promise.all([a.backupLearning(),b.backupLearning()]); assert.notEqual(ra.fileId,rb.fileId); assert.equal(dbs.get('one').length,4);
// Unknown POST outcome recovers same operation instead of creating another.
await b.saveLearning({other:2}); postFail=true; await assert.rejects(b.backupLearning(),e=>e.code==='NETWORK_ERROR'); postFail=false;
const n=dbs.get('one').length, recovered=await b.backupLearning(); assert.equal(recovered.status,'backed-up'); assert.equal(dbs.get('one').length,n);
// Unseen pending upload blocks blind retries; user can explicitly abandon locally.
await b.saveLearning({other:3}); postFail=true; hidden=true; await assert.rejects(b.backupLearning(),e=>e.code==='NETWORK_ERROR'); postFail=false; hidden=false;
await assert.rejects(b.backupLearning(),e=>e.code==='BACKUP_UNCERTAIN'); await assert.rejects(b.abandonPendingLearningBackup(),e=>e.code==='CONFIRM_REQUIRED');
await b.abandonPendingLearningBackup({confirm:true}); const next=await b.backupLearning(); assert.equal(next.status,'backed-up');
// Duplicate operation flagged and selectable, never silently selected.
const arr=dbs.get('one'), dup={...arr[0],id:'dup'}; arr.push(dup);
listing=await a.listLearningBackups(); assert.equal(listing.snapshots.filter(f=>f.duplicateOperation).length,2);
assert.equal((await a.previewLearningRestore('dup')).file.duplicateOperation,true);
// Different accounts cannot see each other's snapshots and create own backup.
account='two'; await b.signIn(); assert.equal((await b.listLearningBackups()).snapshots.length,0);
await b.saveLearning({other:9}); const other=await b.backupLearning(); assert.equal(dbs.get('two').length,1); assert.equal(other.status,'backed-up');
// Legacy singleton is discoverable and restorable.
const legacy={id:'legacy',name:'goldfish_learning_v1.json',version:'1',createdTime:'2020-01-01T00:00:00Z',trashed:false,body:{schemaVersion:1,snapshotId:'0123456789abcdef',createdAt:'2020-01-01T00:00:00Z',state:{legacy:true}}}; dbs.get('two').push(legacy);
const lp=await b.previewLearningRestore('legacy'); assert.deepEqual(lp.state,{legacy:true}); assert.equal(lp.file.legacy,true);
await b.restoreLearning(lp.previewId,{confirm:true}); assert.deepEqual(await b.loadLearning(),{legacy:true});
a.close();b.close();globalThis.indexedDB=original;console.log('Append-only Drive mock tests passed');
