import assert from 'node:assert/strict'; import {readFile} from 'node:fs/promises';
const {mountLearn}=await import('data:text/javascript;base64,'+Buffer.from(await readFile('static/v2/learn.js','utf8')).toString('base64'));
class Container extends EventTarget {constructor(){super();this.innerHTML='';this.textContent='';} contains(){return true;}}
globalThis.window=new EventTarget(); globalThis.FormData=class {constructor(form){this.form=form} get(k){return this.form[k]}};
const tick=()=>new Promise(r=>setTimeout(r,0));
let release, stored=5, mode='pending', expected=[], calls=0;
const api={ language:()=> 'cn', escape:s=>s, getEntries:async()=>[], loadLearningWithVersion:async()=>({state:{v2Learning:{version:1,profiles:{cn:{level:1}}}},generation:5}), loadLearning:()=>{throw Error('legacy load called')}, saveLearning:async(_state,g)=>{calls++; expected.push(g); if(mode==='pending') await new Promise(r=>release=r); if(mode==='failure') throw Error('storage unavailable'); if(g!==stored) throw Object.assign(new Error('stale'),{code:'LEARNING_CONFLICT'}); return ++stored;} };
const c=new Container(), cleanup=await mountLearn(c,api);
function submit(level) {const e=new Event('submit',{cancelable:true});Object.defineProperty(e,'target',{value:{dataset:{form:'level'},level:String(level)}}); c.dispatchEvent(e);assert.ok(e.defaultPrevented);}
function click(action){const e=new Event('click');Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action}})}});c.dispatchEvent(e)}
assert.equal(cleanup.canNavigate(),true);submit(2);await tick(); assert.equal(cleanup.canNavigate(),false);let e=new Event('beforeunload',{cancelable:true});Object.defineProperty(e,'returnValue',{writable:true,value:''});window.dispatchEvent(e);assert.equal(e.defaultPrevented,true);release();await tick();assert.equal(cleanup.canNavigate(),true);
mode='success';submit(3);await tick();assert.deepEqual(expected,[5,6]);assert.equal(cleanup.canNavigate(),true);
mode='failure';submit(4);await tick();assert.equal(cleanup.canNavigate(),false);assert.match(c.innerHTML,/Retry local save/);mode='success';click('retry');await tick();assert.deepEqual(expected,[5,6,7,7]);assert.equal(cleanup.canNavigate(),true);
stored++;submit(5);await tick();assert.equal(cleanup.canNavigate(),false);assert.match(c.innerHTML,/Export unsaved draft/);assert.doesNotMatch(c.innerHTML,/Retry local save/);assert.match(cleanup.navigationMessage(),/conflict/i);let before=calls;click('retry');await tick();assert.equal(calls,before);cleanup();e=new Event('beforeunload',{cancelable:true});Object.defineProperty(e,'returnValue',{writable:true,value:''});window.dispatchEvent(e);assert.equal(e.defaultPrevented,false);
const legacy=new Container(), unmount=await mountLearn(legacy,{...api,loadLearningWithVersion:undefined,loadLearning:async()=>({})});assert.match(legacy.innerHTML,/cannot detect concurrent/);unmount();
console.log('Learn CAS: generation tracking, pending/unload guard, failure retry, conflict lockout, cleanup, and legacy fallback passed.');
