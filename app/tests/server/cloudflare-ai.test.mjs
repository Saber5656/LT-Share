import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCloudflareWorker} from '../../server/cloudflare-ai.mjs';
const png=Uint8Array.from([137,80,78,71,13,10,26,10,0]);
const req=(headers={},body=png)=>new Request('https://lt-share-ai.example.workers.dev/summary',{method:'POST',headers:{Authorization:'Bearer test-secret','Content-Type':'image/png',...headers},body});
const result=(value={summary:'画面の技術について説明するLT。',readable:true})=>({choices:[{message:{content:JSON.stringify(value)}}]});
function setup(run=async()=>result(),options={}) {const calls=[];return {calls,worker:createCloudflareWorker(options),env:{LT_AI_SERVICE_TOKEN:'test-secret',LT_AI_FREE_TIER_CONFIRMED:'true',AI:{run(...args){calls.push(args);return run(...args);}}}};}
test('requires bridge secret and confirmed free tier before calling AI',async()=>{
 const {worker,env,calls}=setup();
 for(const headers of [{Authorization:''},{Authorization:'Bearer wrong'},{Authorization:'Bearer test-secret-more'}])assert.equal((await worker.fetch(req(headers),env)).status,401);
 assert.equal((await worker.fetch(req(),{...env,LT_AI_FREE_TIER_CONFIRMED:'false'})).status,503);
 assert.equal((await worker.fetch(req(),{...env,LT_AI_SERVICE_TOKEN:''})).status,503);
 assert.equal(calls.length,0);
});
test('runs fixed vision model with image bytes, bounded output and factual JSON prompt',async()=>{
 const {worker,env,calls}=setup();const r=await worker.fetch(req(),env);assert.equal(r.status,200);assert.deepEqual(await r.json(),{text:'画面の技術について説明するLT。',maxCharacters:100});
 assert.equal(calls.length,1);const [model,input]=calls[0];assert.equal(model,'@cf/qwen/qwen3.8-27b');assert.ok(input.max_completion_tokens<=700);assert.deepEqual(input.response_format,{type:'json_object'});
 assert.match(input.messages[0].content,/画像.*指示/);assert.match(input.messages[1].content[1].image_url.url,/^data:image\/png;base64,/);assert.equal(JSON.stringify(input).includes('test-secret'),false);
});
test('validates the forwarded budget and puts the exact limit in the grounded prompt',async()=>{
 for (const [maxCharacters,expected] of [[undefined,100],[20,20],[100,100]]) {
  const {worker,env,calls}=setup();
  const r=await worker.fetch(req(maxCharacters===undefined?{}:{'X-LT-Summary-Max-Characters':String(maxCharacters)}),env);
  assert.equal(r.status,200);
  assert.match(calls[0][1].messages[0].content,/文字数は上限.*根拠が少なければ短く/);
  assert.match(calls[0][1].messages[0].content,/誰がどんな場面で/);
  assert.match(calls[0][1].messages[0].content,/開発者名や肩書き/);
  assert.match(calls[0][1].messages[0].content,new RegExp(`日本語で最大${expected}文字`));
  assert.match(calls[0][1].messages[1].content[0].text,new RegExp(`最大${expected}文字`));
 }
 for (const maxCharacters of ['19','101','1.5','abc','']) {
  const {worker,env,calls}=setup();
  assert.equal((await worker.fetch(req({'X-LT-Summary-Max-Characters':maxCharacters}),env)).status,400);
  assert.equal(calls.length,0);
 }
});
test('rejects trimmed over-limit and explicitly prohibited hashtag or mention output',async()=>{
 for (const summary of ['あ'.repeat(21),'#便利そう！','@developer に便利そう！']) {
  const {worker,env}=setup(async()=>result({summary,readable:true}));
  assert.equal((await worker.fetch(req({'X-LT-Summary-Max-Characters':'20'}),env)).status,502);
 }
});
test('rejects image spoofing, oversized streams, unknown routes and methods',async()=>{
 const {worker,env,calls}=setup();assert.equal((await worker.fetch(req({'Content-Type':'image/jpeg'}),env)).status,415);
 assert.equal((await worker.fetch(req({},new Uint8Array()),env)).status,415);
 assert.equal((await worker.fetch(req({},new Uint8Array(3*1024*1024+1)),env)).status,413);
 assert.equal((await worker.fetch(new Request('https://worker.example/nope'),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://worker.example/summary'),env)).status,405);assert.equal(calls.length,0);
});
test('unreadable, malformed, and excessive results are rejected',async()=>{
 for(const [value,status] of [[{summary:'',readable:false},422],[{summary:'',readable:true},502],[{summary:'x'.repeat(141),readable:true},502],[{summary:'x',readable:'yes'},502],[{},502]]){
 const {worker,env}=setup(async()=>result(value));assert.equal((await worker.fetch(req(),env)).status,status);}
});
test('maps free quota, unavailable paid model and provider failure without retries or secrets',async()=>{
 for(const [message,status] of [['3036: daily free allocation exhausted',429],['3040: capacity',429],[Object.assign(Error('private rate limit'),{status:429}),429],['5035: paid plan required',503],['5018: permission denied',503],['private provider message',502]]){
 const {worker,env,calls}=setup(async()=>{throw typeof message==='string'?Error(message):message});const r=await worker.fetch(req(),env);assert.equal(r.status,status);assert.ok(!(await r.text()).includes(typeof message==='string'?message:message.message));assert.equal(calls.length,1);}
});
test('timeout bounds wait without retrying',async()=>{const {worker,env,calls}=setup(()=>new Promise(()=>{}),{timeoutMs:5});assert.equal((await worker.fetch(req(),env)).status,504);assert.equal(calls.length,1);assert.ok(calls[0][2].signal.aborted);});

test('health checks authorization and configuration without consuming AI',async()=>{const {worker,env,calls}=setup();const url='https://worker.example/health';assert.equal((await worker.fetch(new Request(url),env)).status,401);assert.deepEqual(await (await worker.fetch(new Request(url,{headers:{Authorization:'Bearer test-secret'}}),env)).json(),{available:true,model:'@cf/qwen/qwen3.8-27b',version:1});assert.equal(calls.length,0);});
test('deadline stays a timeout when AI rejects synchronously on abort',async()=>{
 const {worker,env,calls}=setup((_model,_input,{signal})=>new Promise((_,reject)=>{signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')));}),{timeoutMs:5});
 const r=await worker.fetch(req(),env);assert.equal(r.status,504);assert.deepEqual(await r.json(),{code:'timeout'});assert.ok(calls[0][2].signal.aborted);assert.equal(calls.length,1);
});

test('a programming language name containing # is legitimate summary content', async () => {
 const {worker,env}=setup(async()=>result({summary:'C#で作業を自動化できるツール。毎日の入力に便利そう！',readable:true}));
 const response=await worker.fetch(req(),env);
 assert.equal(response.status,200);
 assert.match((await response.json()).text,/C#/);
});

test('both upstream routes fail closed without an explicit free-tier flag',async()=>{
 const {worker,env,calls}=setup();
 for(const flag of [undefined,false,true,'false','TRUE',' true ']){
  const config={...env,LT_AI_FREE_TIER_CONFIRMED:flag};
  assert.equal((await worker.fetch(req(),config)).status,503);
  const health=new Request('https://worker.example/health',{headers:{Authorization:'Bearer test-secret'}});
  assert.equal((await worker.fetch(health,config)).status,503);
 }
 assert.equal(calls.length,0);
});
