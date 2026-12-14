import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../../static/v2/sentence-speech.js', import.meta.url), 'utf8');
const { createSentenceSpeech } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

class Recognition {
  static instances = [];
  constructor() { Recognition.instances.push(this); this.aborted = 0; this.stopped = 0; }
  start() { this.started = true; }
  stop() { this.stopped++; }
  abort() { this.aborted++; }
  result(transcript, isFinal = true) { this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal })] }); }
  end() { this.onend?.(); }
}
function setup(extra = {}) {
  const statuses = [], page = new EventTarget();
  const speech = createSentenceSpeech({ onStatus: value => statuses.push(value), SpeechRecognition: Recognition, page, ...extra });
  return { speech, statuses, page, latest: () => Recognition.instances.at(-1) };
}

test('requires explicit consent, and discloses possible remote transmission', async () => {
  const { speech, statuses } = setup();
  const count = Recognition.instances.length;
  assert.equal(await speech.start('Hello', 'en-US'), false);
  assert.equal(Recognition.instances.length, count);
  assert.match(speech.privacyNotice, /remote service/);
  assert.match(statuses[0].notice, /voice/);
  assert.equal(statuses.at(-1).state, 'cancelled');
  speech.dispose();
});

test('compares only final normalized transcript, not pronunciation', async () => {
  let notice;
  const { speech, statuses, latest } = setup({ requestConsent: args => { notice = args.notice; return true; } });
  assert.equal(await speech.start('Ｈｅｌｌｏ， 世界！', 'zh-CN'), true);
  assert.match(notice, /remote service/);
  const r = latest(); assert.equal(r.lang, 'zh-CN'); assert.equal(r.continuous, false);
  r.onstart(); r.result('ignored', false); r.result('hello 世界'); r.end();
  const result = statuses.at(-1);
  assert.equal(result.state, 'result'); assert.equal(result.match, true);
  assert.equal(result.transcript, 'hello 世界'); assert.match(result.limitation, /not pronunciation/);
  assert.equal(await speech.start('cat', 'en-US', { consent: true }), true);
  latest().result('dog'); latest().end(); assert.equal(statuses.at(-1).match, false);
  speech.dispose();
});

test('stale consent, cancelled events and superseded recognition cannot affect new attempts', async () => {
  let resolveConsent;
  const { speech, statuses, latest } = setup({ requestConsent: () => new Promise(resolve => { resolveConsent = resolve; }) });
  const pending = speech.start('old', 'en-US');
  speech.cancel(); resolveConsent(true); assert.equal(await pending, false);
  await speech.start('one', 'en-US', { consent: true });
  const old = latest(), oldResult = old.onresult, oldEnd = old.onend;
  await speech.start('two', 'en-US', { consent: true });
  assert.equal(old.aborted, 1);
  oldResult({results: [Object.assign([{transcript: 'one'}], {isFinal: true})]}); oldEnd();
  latest().result('two'); latest().end();
  assert.equal(statuses.at(-1).expected, 'two');
  speech.dispose();
});

test('stop collects final result; pagehide and dispose abort and suppress late events', async () => {
  const { speech, statuses, latest, page } = setup();
  await speech.start('안녕', 'ko-KR', { consent: true });
  let r = latest(); speech.stop(); assert.equal(r.stopped, 1);
  r.result('안녕'); r.end(); assert.equal(statuses.at(-1).match, true);
  await speech.start('hello', 'en-US', { consent: true });
  r = latest(); const late = r.onend; page.dispatchEvent(new Event('pagehide'));
  assert.equal(r.aborted, 1); assert.equal(statuses.at(-1).state, 'cancelled');
  late(); assert.equal(statuses.at(-1).state, 'cancelled');
  await speech.start('hello', 'en-US', { consent: true }); r = latest();
  speech.dispose(); assert.equal(r.aborted, 1);
  assert.equal(await speech.start('hello', 'en-US', { consent: true }), false);
});

test('unavailable, errors, missing results and throwing consent fail gracefully', async () => {
  const unavailable = setup({ SpeechRecognition: null });
  assert.equal(await unavailable.speech.start('hello', 'en-US', {consent: true}), false);
  assert.equal(unavailable.statuses.at(-1).state, 'unavailable');
  const denied = setup({ requestConsent: () => { throw Error('dismissed'); } });
  assert.equal(await denied.speech.start('hello', 'en-US'), false);
  assert.equal(denied.statuses.at(-1).state, 'cancelled');
  const { speech, statuses, latest } = setup();
  assert.equal(await speech.start('。 ', 'ja-JP', {consent: true}), false);
  await speech.start('hello', 'en-US', {consent: true}); latest().end();
  assert.equal(statuses.at(-1).state, 'no-result');
  await speech.start('hello', 'en-US', {consent: true});
  const r = latest(); r.onerror({error: 'not-allowed'});
  assert.equal(statuses.at(-1).state, 'error'); assert.equal(statuses.at(-1).code, 'not-allowed'); assert.equal(r.aborted, 1);
  unavailable.speech.dispose(); denied.speech.dispose(); speech.dispose();
});
