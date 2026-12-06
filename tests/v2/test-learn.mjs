import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = await readFile('static/v2/learn.js', 'utf8');
const { mountLearn } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
class Container extends EventTarget { constructor(){super();this.innerHTML='';this.textContent='';} contains(){return true;} }
const tick = () => new Promise(r => setTimeout(r, 0));
let resolveSave, id;
const api = { language:()=> 'cn', escape:s=>s, getEntries:async()=>[{id:42,simplified:'人',pinyin:'ren2',meaning:'person',hsk:1}], loadLearning:async()=>({v2Learning:{version:1,profiles:{cn:{level:1}}}}), save:(_lang, i)=>{id=i;return new Promise(r=>{resolveSave=r})}, saveLearning:async()=>{} };
const container = new Container(); const unmount = await mountLearn(container,api);
function click(action) { const e = new Event('click'); Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{action}})}}); container.dispatchEvent(e); }
click('start-words'); await tick(); assert.match(container.innerHTML,/Word lesson/);
click('save-entry'); await tick(); assert.equal(id,42);
const formEvent = new Event('submit',{cancelable:true}); Object.defineProperty(formEvent,'target',{value:{dataset:{form:'answer'}}}); container.dispatchEvent(formEvent); assert.equal(formEvent.defaultPrevented,true,'busy form must not navigate');
resolveSave(); await tick(); unmount(); const old=container.innerHTML; click('start-words'); await tick(); assert.equal(container.innerHTML,old,'unmount removes listeners');
const invalid=new Container(); await mountLearn(invalid,{...api,loadLearning:async()=>({v2Learning:{version:1,profiles:{cn:{level:1,schedules:[]}}}})}); assert.match(invalid.textContent,/unsupported format/);
console.log('Learn: numeric notebook key, busy submit, cleanup and invalid profile checks passed.');
