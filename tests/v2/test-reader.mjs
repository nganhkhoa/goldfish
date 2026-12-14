import assert from 'node:assert/strict'; import {readFile} from 'node:fs/promises';
const {mountReader}=await import('data:text/javascript;base64,'+Buffer.from(await readFile('static/v2/reader.js','utf8')).toString('base64'));
class Node extends EventTarget { constructor(tag='',text=''){super(); this.tag=tag;this.textContent=text;this.children=[];this.dataset={};this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.parentNode=null;this.attributes={};} append(...items){for(const x of items){this.children.push(x);if(typeof x==='object')x.parentNode=this;}} replaceChildren(...items){this.children=[];this.append(...items)} setAttribute(k,v){this.attributes[k]=v} contains(x){return this===x||this.children.some(y=>y.contains?.(x))} remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.parentNode=null} focus(){} }
const document = new EventTarget(); document.createElement=t=>new Node(t); document.createTextNode=t=>new Node('#text',t); globalThis.document=document;
const window = new EventTarget(); globalThis.window=window;
let cancellations=0, spoken;
window.speechSynthesis = new EventTarget(); window.speechSynthesis.cancel=()=>cancellations++; window.speechSynthesis.getVoices=()=>[{localService:true,lang:'zh-CN',name:'local'}]; window.speechSynthesis.speak=utterance=>{spoken=utterance};
globalThis.SpeechSynthesisUtterance=class { constructor(text){this.text=text} };
const root=new Node('div'), unmount=await mountReader(root,{language:()=> 'cn',getEntries:async()=>[{id:'x',simplified:'你好',meaning:'hello'}],notify(){}});
function all(n){return [n,...n.children.flatMap(all)]}; const byText=s=>all(root).find(n=>n.textContent===s); const textarea=all(root).find(n=>n.tag==='textarea'); textarea.value='你好。'; byText('Analyze text').dispatchEvent(new Event('click')); await new Promise(r=>setTimeout(r,10));
assert.ok(!byText('Start microphone')); all(root).find(n=>n.className==='r-speak').dispatchEvent(new Event('click')); assert.equal(spoken.text,'你好。'); const before=cancellations; window.dispatchEvent(new Event('pagehide')); assert.ok(cancellations>before); unmount(); console.log('Reader: sentence audio, no microphone, and pagehide cleanup passed.');
const readerRoot=new Node('div'); const cleanupReader=await mountReader(readerRoot,{language:()=> 'cn',getEntries:async()=>[{id:'x',simplified:'你好',meaning:'hello'}],notify(){}});
const find=(predicate)=>all(readerRoot).find(predicate);
const field=find(n=>n.tag==='textarea'); field.value='你好。\n你好。'; find(n=>n.textContent==='Analyze text').dispatchEvent(new Event('click')); await new Promise(r=>setTimeout(r,20));
const pane=find(n=>n.className==='r-meaning'), passage=find(n=>n.className==='r-passage'); assert.ok(pane && passage); assert.equal(pane.hidden, true);
const token=find(n=>n.className==='r-token'); assert.ok(token); token.closest=()=>token; const click=new Event('click'); Object.defineProperty(click,'target',{value:token}); passage.dispatchEvent(click); assert.ok(find(n=>n.textContent==='hello')); assert.equal(token.attributes['aria-pressed'],'true'); assert.equal(pane.hidden,false); find(n=>n.textContent==='Close preview').dispatchEvent(new Event('click')); assert.equal(pane.hidden,true);
cleanupReader(); console.log('Reader: popup selection and closing passed.');
