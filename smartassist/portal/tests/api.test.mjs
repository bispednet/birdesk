import test from 'node:test';
import assert from 'node:assert/strict';
import { request, setApiLang, setCsrf, ApiError } from '../src/api.ts';
import { createSubmissionKeys } from '../src/utils.mjs';

test('manual support retry keeps the same idempotency key and edited input gets a new one', () => {
 let sequence=0; const keys=createSubmissionKeys(()=>`test-key-${++sequence}`);
 const first=keys.forPayload({name:'Test',description:'Original',options:{a:1,b:2}});
 assert.equal(keys.forPayload({options:{b:2,a:1},description:'Original',name:'Test'}),first);
 assert.notEqual(keys.forPayload({name:'Test',description:'Edited',options:{a:1,b:2}}),first);
 assert.notEqual(keys.forPayload({name:'Test',description:'Edited',options:{a:2,b:2}}),first);
});
test('tracking credentials are sent in JSON and never in the request URL',async t=>{
 let captured;
 t.mock.method(globalThis,'fetch',async(url,options)=>{captured={url,options};return new Response('{"id":"test-ticket"}',{headers:{'Content-Type':'application/json'}});});
 const token='test-private-tracking-token';
 await request('/track','POST',{token});
 assert.equal(captured.url,'/birdesk/v1/track');
 assert.ok(!captured.url.includes(token));
 assert.equal(JSON.parse(captured.options.body).token,token);
 assert.equal(captured.options.redirect,'error');
 assert.equal(captured.options.referrerPolicy,'no-referrer');
});
test('support writes include exact idempotency and in-memory CSRF headers',async t=>{
 let captured;
 t.mock.method(globalThis,'fetch',async(url,options)=>{captured=options;return new Response('{"number":"T-1","tracking_token":"test-token"}');});
 setCsrf('csrf-test-only');
 await request('/support-request','post',{subject:'Test'},undefined,'5d0c0a08-97b8-411e-a43f-68dfc4a8f3c7');
 assert.equal(captured.method,'POST');
 assert.equal(captured.headers['Idempotency-Key'],'5d0c0a08-97b8-411e-a43f-68dfc4a8f3c7');
 assert.equal(captured.headers['X-CSRF-Token'],'csrf-test-only');
 setCsrf(null);
});
test('a lost mutation response is reported as unconfirmed, never definitely unsaved',async t=>{
 setApiLang('en');
 t.mock.method(globalThis,'fetch',async()=>{throw new TypeError('network');});
 await assert.rejects(request('/support-request','POST',{}),error=>error instanceof ApiError&&error.message.includes('may have been recorded'));
 await assert.rejects(request('/track','POST',{token:'test'}),error=>error.message.includes('Unable to reach'));
 setApiLang('it');
});
test('HTML or malformed successful JSON is rejected rather than rendered as a valid empty response',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response('<html>proxy failure</html>',{status:200}));
 await assert.rejects(request('/config'),error=>error instanceof ApiError&&error.status===200);
});
test('unsafe API paths fail before performing a request',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return new Response('{}');});
 for(const path of ['https://outside.test','//outside.test','/\\outside.test','/../auth','/config#fragment','/file\nname'])await assert.rejects(request(path));
 assert.equal(calls,0);
});
