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
assert.match(container.innerHTML,/Next card/); assert.doesNotMatch(container.innerHTML,/Save dictionary entry|Check understanding/);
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

// Source conflicts must be corrected for already-installed dictionaries too,
// without rewriting their records or deleting schedules from another level.
{
  const overridesSource = await readFile('static/v2/jlpt-overrides.js', 'utf8');
  const levelCorrections = await import('data:text/javascript;base64,' + Buffer.from(overridesSource).toString('base64'));
  assert.equal(levelCorrections.japaneseLevelReadingOverrides['バス']['ばす'], 5);
  const entries = [
    { id:'bus', word:'バス', furigana:'バス', meaning:'bus', jlpt:1 },
    { id:'bath', word:'バス', furigana:'バス', meaning:'bath', jlpt:1 },
    { id:'advanced', word:'現像', furigana:'げんぞう', meaning:'developing', jlpt:1 },
    { id:'basic', word:'猫', furigana:'ねこ', meaning:'cat', jlpt:5 }
  ];
  const original = structuredClone(entries);
  let state = {v2Learning:{version:1,profiles:{jp:{level:1,schedules:{old:{id:'basic',kind:'word',prompt:'meaning',due:0}}}}}};
  const target = new Container();
  const a = { language:()=> 'jp', escape:s=>s, levelCorrections,
    getEntries:async()=>entries, loadLearning:async()=>structuredClone(state), saveLearning:async s=>{state=structuredClone(s)} };
  let cleanup = await mountLearn(target,a);
  const act = async action => {const e=new Event('click');Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action}})}});target.dispatchEvent(e);await tick();};
  await act('start-words'); assert.match(target.innerHTML,/現像/); assert.doesNotMatch(target.innerHTML,/バス|猫/);
  await act('home'); await act('start-reviews'); assert.match(target.innerHTML,/猫/, 'existing reviews remain available');
  cleanup(); state.v2Learning.profiles.jp.level = 5;
  cleanup = await mountLearn(target,a); await act('start-words'); assert.match(target.innerHTML,/バス/);
  assert.deepEqual(entries, original, 'dictionary entries are not rewritten');
  assert.ok(state.v2Learning.profiles.jp.schedules.old, 'existing progress survives');
  cleanup();
}

// Installed dictionaries retain their original records. Level selection uses
// generated corrections in memory, including explicit removals and stable IDs.
{
  const loadModule = async name => import('data:text/javascript;base64,' + Buffer.from(await readFile(`static/v2/${name}.js`, 'utf8')).toString('base64'));
  const levelCorrections = {...await loadModule('jlpt-overrides'), ...await loadModule('other-level-overrides')};
  async function check(lang, level, entries, expected, absent) {
    const target = new Container();
    const state = {v2Learning:{version:1,profiles:{[lang]:{level}}}};
    const original = structuredClone(entries);
    const cleanup = await mountLearn(target, {language:()=>lang,escape:s=>s,levelCorrections,
      getEntries:async()=>entries,loadLearning:async()=>structuredClone(state),saveLearning:async()=>{}});
    const e = new Event('click'); Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action:'start-words'}})}});
    target.dispatchEvent(e); await tick();
    assert.match(target.innerHTML, expected); assert.doesNotMatch(target.innerHTML, absent);
    assert.deepEqual(entries, original); cleanup();
  }
  await check('jp',1,[
    {id:'jmdict:1584920',word:'予言',furigana:'よげん',meaning:levelCorrections.japaneseEntryReadingOverrides['jmdict:1584920'][4],jlpt:1},
    {id:'jmdict:2826481',word:'予言',furigana:'かねごと',meaning:levelCorrections.japaneseEntryReadingOverrides['jmdict:2826481'][4],jlpt:1},
    {id:'legacy',word:'予言',furigana:'かねごと',meaning:'promise',jlpt:1},
    {id:'other',word:'別語',furigana:'よげん',meaning:'other',jlpt:0}
  ], /よげん/, /かねごと/);
  await check('jp',1,[{id:'jmdict:2863107',word:'玩具',furigana:'がんぐ',meaning:levelCorrections.japaneseEntryReadingOverrides['jmdict:2863107'][4],jlpt:1}],/がんぐ/,/Session complete/);
  await check('jp',4,[{id:'jmdict:1217070',word:'玩具',furigana:'おもちゃ',
    meaning:levelCorrections.japaneseEntryReadingOverrides['jmdict:1217070'][4],jlpt:1}], /おもちゃ/, /Session complete/);
  await check('jp',5,[{id:'jmdict:1527110',word:'未だ',furigana:'まだ',
    meaning:levelCorrections.japaneseEntryReadingOverrides['jmdict:1527110'][4],jlpt:1}], /まだ/, /Session complete/);
  await check('jp',4,[{id:'jmdict:1154860',word:'案内',furigana:'あんない',
    meaning:levelCorrections.japaneseEntryReadingOverrides['jmdict:1154860'][4],jlpt:0}], /案内/, /Session complete/);
  await check('jp',5,[{id:'legacy-megane',word:'眼鏡',furigana:'メガネ',meaning:'spectacles',jlpt:1}], /眼鏡/, /Session complete/);
  await check('cn',1,[{id:'old-good',simplified:'好',pinyin:'hao3',meaning:'good',hsk:6},
    {id:'other',simplified:'假',pinyin:'jia3',meaning:'fake',hsk:6}],/好/,/假/);
  await check('ko',1,[{id:'legacy',word:'거리02',meaning:'street',topik:2},
    {id:'other',word:'unknown',meaning:'other',topik:2}],/거리02/,/unknown/);
  // Explicit zero corrections are meaningful and must exclude an old tag.
  const target = new Container();
  const cleanup = await mountLearn(target,{language:()=> 'cn',escape:s=>s,
    levelCorrections:{chineseLevelWordOverrides:{'假':0}},
    getEntries:async()=>[{id:'x',simplified:'假',meaning:'fake',hsk:1}],
    loadLearning:async()=>({v2Learning:{version:1,profiles:{cn:{level:1}}}}),saveLearning:async()=>{}});
  const e = new Event('click');Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action:'start-words'}})}});target.dispatchEvent(e);await tick();
  assert.match(target.innerHTML,/No new tagged entries/);cleanup();
}
