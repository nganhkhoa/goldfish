import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = await readFile('static/v2/learn.js', 'utf8');
const { mountLearn } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
class Container extends EventTarget { constructor(){super();this.innerHTML='';this.textContent='';} contains(){return true;} }
const tick = () => new Promise(r => setTimeout(r, 0));
let resolveSave, id;
const api = { language:()=> 'cn', escape:s=>s, getEntries:async()=>[{id:42,simplified:'人',pinyin:'ren2',meaning:'person',hsk:1}], loadLearning:async()=>({v2Learning:{version:1,profiles:{cn:{level:1}}}}), save:()=>{throw new Error("Notebook must not be used")}, saveLearning:()=>new Promise(r=>{resolveSave=r}) };
const container = new Container(); const unmount = await mountLearn(container,api);
function click(action) { const e = new Event('click'); Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action}})}}); container.dispatchEvent(e); }
click('start-words'); await tick(); assert.match(container.innerHTML,/Word lesson/);
assert.match(container.innerHTML,/Learn &amp; continue/); assert.doesNotMatch(container.innerHTML,/Save dictionary entry|Check understanding/);
click('learn-next'); await tick(); assert.equal(typeof resolveSave,'function');
const formEvent = new Event('submit',{cancelable:true}); Object.defineProperty(formEvent,'target',{value:{dataset:{form:'answer'}}}); container.dispatchEvent(formEvent); assert.equal(formEvent.defaultPrevented,true,'busy form must not navigate');
resolveSave(); await tick(); unmount(); const old=container.innerHTML; click('start-words'); await tick(); assert.equal(container.innerHTML,old,'unmount removes listeners');
const invalid=new Container(); await mountLearn(invalid,{...api,loadLearning:async()=>({v2Learning:{version:1,profiles:{cn:{level:1,schedules:[]}}}})}); assert.match(invalid.textContent,/unsupported format/);
console.log('Learn: learning save, busy submit, cleanup and invalid profile checks passed.');

// Skips durably remove items from fresh lessons without adding them to the
// learning list. Existing partial/legacy schedules are not fresh lessons.
{
  const entries = Array.from({length: 8}, (_, i) => ({id: i + 1, simplified: `词${i + 1}`, pinyin: `ci${i + 1}`, meaning: `meaning${i + 1}`, hsk: 1}));
  const key = (kind, id, prompt) => JSON.stringify([kind, String(id), prompt]);
  let state = {v2Learning:{version:1,profiles:{cn:{level:1,schedules:{
    [key('word', 1, 'meaning')]: {id:'1',kind:'word',prompt:'meaning',due:0},
    legacy: {id:2,kind:'word',prompt:'reading',due:0}
  }}}}};
  const originalSchedules = structuredClone(state.v2Learning.profiles.cn.schedules);
  let saves = 0;
  const rotationApi = {language:()=> 'cn',escape:s=>s,getEntries:async()=>entries,
    loadLearning:async()=>structuredClone(state), saveLearning:async s=>{state=structuredClone(s); saves++;}};
  const target = new Container();
  let cleanup = await mountLearn(target, rotationApi);
  const act = async action => { const e = new Event('click'); Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action}})}}); target.dispatchEvent(e); await tick(); };
  const showing = n => assert.match(target.innerHTML, new RegExp(`<ruby>词${n}<rt>`));
  await act('start-words'); showing(3);
  await act('next'); showing(4);
  assert.equal(saves,1,'skipping persists the exclusion');
  assert.deepEqual(state.v2Learning.profiles.cn.skippedLessons.word,['3']);
  assert.deepEqual(state.v2Learning.profiles.cn.schedules,originalSchedules,'skip never changes schedules');
  cleanup(); cleanup = await mountLearn(target, rotationApi);
  await act('study-notebook'); assert.match(target.innerHTML,/词1/); assert.match(target.innerHTML,/词2/); assert.doesNotMatch(target.innerHTML,/词3/);
  await act('home'); await act('start-words'); showing(4);
  await act('home'); await act('start-words'); showing(4); // merely ending a session does not skip the item
  await act('learn-next'); showing(5);
  assert.ok(state.v2Learning.profiles.cn.schedules[key('word',4,'meaning')]);
  assert.ok(state.v2Learning.profiles.cn.schedules[key('word',4,'reading')]);
  await act('next'); showing(6);
  await act('next'); showing(7);
  await act('next'); showing(8);
  await act('next'); assert.match(target.innerHTML,/Session complete/);
  cleanup(); cleanup = await mountLearn(target, rotationApi);
  await act('start-words'); assert.match(target.innerHTML,/No new tagged entries/);
  assert.deepEqual(state.v2Learning.profiles.cn.skippedLessons.word,['3','5','6','7','8']);
  cleanup();
}

// Word and character tracks have independent skip records and schedules.
{
  const entries = ['人','山','水'].map((simplified,i)=>({id:i+10,simplified,pinyin:'ren2',meaning:`m${i}`,hsk:1}));
  const key = (kind,id,prompt) => JSON.stringify([kind,String(id),prompt]);
  let state = {v2Learning:{version:1,profiles:{cn:{level:1,schedules:{[key('character',10,'meaning')]:{id:'10',kind:'character',prompt:'meaning',due:0}}}}}};
  const target = new Container();
  const a = {language:()=> 'cn',escape:s=>s,getEntries:async()=>entries,loadLearning:async()=>structuredClone(state),saveLearning:async s=>{state=structuredClone(s)}};
  const cleanup = await mountLearn(target,a);
  const act = async action => {const e=new Event('click');Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action}})}});target.dispatchEvent(e);await tick();};
  await act('start-characters'); assert.match(target.innerHTML,/<ruby>山<rt>/);
  await act('next'); assert.match(target.innerHTML,/<ruby>水<rt>/);
  await act('home'); await act('start-words'); assert.match(target.innerHTML,/<ruby>人<rt>/);
  await act('next'); await act('home'); await act('start-characters'); assert.match(target.innerHTML,/<ruby>水<rt>/);
  cleanup();
}
console.log('Learn: fresh lesson selection, persistent skips and existing schedule checks passed.');

// A whole skipped batch never cycles back, even when there are more than five.
{
  const entries = Array.from({length:7},(_,i)=>({id:i+1,simplified:`词${i+1}`,meaning:`m${i+1}`,hsk:1}));
  let state = {v2Learning:{version:1,profiles:{cn:{level:1}}}};
  const target = new Container();
  const a = {language:()=> 'cn',escape:s=>s,getEntries:async()=>entries,loadLearning:async()=>structuredClone(state),saveLearning:async s=>{state=structuredClone(s)}};
  let cleanup = await mountLearn(target,a);
  const act = async action => {const e=new Event('click');Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action}})}});target.dispatchEvent(e);await tick();};
  await act('start-words');
  for (let i=1;i<=5;i++) { assert.match(target.innerHTML,new RegExp(`<strong style="font-size:2em">词${i}</strong>`)); await act('next'); }
  assert.match(target.innerHTML,/Session complete/);
  cleanup(); cleanup=await mountLearn(target,a);
  await act('start-words'); assert.match(target.innerHTML,/>词6<\/strong>/);
  await act('next'); assert.match(target.innerHTML,/>词7<\/strong>/);
  assert.deepEqual(state.v2Learning.profiles.cn.skippedLessons.word,['1','2','3','4','5','6']);
  assert.deepEqual(state.v2Learning.profiles.cn.schedules,{});
  cleanup();
}
