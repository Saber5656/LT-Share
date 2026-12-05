import test from 'node:test';
import assert from 'node:assert/strict';
import {summaryCharacterBudget, composePost, xWeightedLength, type DraftAction} from '../../src/lib/draft.ts';
import {createHttpAiProvider, AiRequestError} from '../../src/lib/ai.ts';
import {runGeneration} from '../../src/lib/generation.ts';

test('summary reserves hashtags and the optional developer label within X limits', () => {
  for (const tags of [[], ['#LT'], ['#' + '技術'.repeat(40)]]) {
    const max = summaryCharacterBudget(tags);
    assert.ok(max > 0 && max <= 100);
    assert.ok(xWeightedLength(composePost({body:'あ'.repeat(max),tags,includeDeveloper:true})) <= 280);
  }
  assert.equal(summaryCharacterBudget(['#' + '長'.repeat(140)]), 0);
});

test('budget is sent before inference; a too-small budget never uploads', async () => {
  let calls=0;
  const p=createHttpAiProvider(async (_url, init) => {
    calls++; assert.equal((init!.body as FormData).get('maxCharacters'),'60');
    return Response.json({text:'機能を試してみたい！'});
  });
  await p.generate({image:new Blob(),tags:[],maxCharacters:60});
  await assert.rejects(p.generate({image:new Blob(),tags:[],maxCharacters:19}), {code:'budget'});
  assert.equal(calls,1);
});

for (const [status, code] of [[401,'authentication'],[422,'unreadable'],[504,'timeout'],[503,'unavailable']] as const) {
  test(`HTTP ${status} produces actionable ${code} failure`, async () => {
    const p=createHttpAiProvider(async()=>Response.json({}, {status}));
    await assert.rejects(p.generate({image:new Blob(),tags:[]}), {code});
  });
}

test('generated text cannot exceed the requested budget', async () => {
  const p=createHttpAiProvider(async()=>Response.json({text:'あ'.repeat(61)}));
  await assert.rejects(p.generate({image:new Blob(),tags:[],maxCharacters:60}), {code:'invalid_result'});
});

test('generation preserves failure reason and computed budget', async () => {
  const actions:DraftAction[]=[];
  await runGeneration({draftId:'d',tags:['#'+'技'.repeat(60)],image:new Blob(),dispatch:a=>actions.push(a),provider:{async generate(input){
    assert.equal(input.maxCharacters,summaryCharacterBudget(input.tags));
    throw new AiRequestError('unreadable');
  }}});
  assert.deepEqual(actions.at(-1),{type:'generateFailed',draftId:'d',reason:'failed',errorCode:'unreadable'});
});

test('an explicit legacy response remains usable during a staged server rollout', async () => {
 const p=createHttpAiProvider(async()=>Response.json({text:'あ'.repeat(110),budgetApplied:false}));
 assert.equal((await p.generate({image:new Blob(),tags:[],maxCharacters:60})).length,110);
});
