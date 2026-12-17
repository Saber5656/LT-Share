import {test,expect,type Page,type Route} from '@playwright/test';
const photo='tests/fixtures/lt-photo.jpg';
const pick=(p:Page)=>p.getByTestId('pick-library').setInputFiles(photo);
const body=(p:Page)=>p.getByRole('textbox',{name:'投稿文',exact:true});
const click=(p:Page,name:string)=>p.getByRole('button',{name,exact:true}).click();
const ok=(r:Route,text:string)=>r.fulfill({json:{text,budgetApplied:true}});
const shot=async(p:Page,n:string)=>{if(process.env.LT_TEST_SHOTS)await p.screenshot({path:process.env.LT_TEST_SHOTS+'/'+n+'.png',scale:'css',animations:'disabled'})};
async function start(p:Page){
 await p.addInitScript(()=>{
  localStorage.setItem("lt-share:welcome-seen","1");
  Object.defineProperty(navigator,"canShare",{value:()=>true});
  Object.defineProperty(navigator,"share",{value:async()=>{}});
 });
 await p.route("**/api/ai/status",r=>r.fulfill({json:{available:true,provider:"cloudflare"}}));
 await p.goto("/");
 await expect(body(p)).toBeVisible();
}
test('no draft DB, session storage, persistent content or refill after reload',async({page:p})=>{
 await start(p);await p.route('**/api/summary',r=>ok(r,'会場のメモ'));
 await p.getByLabel("ハッシュタグを追加").fill("eventABC");await p.getByLabel("ハッシュタグを追加").press("Enter");
 await pick(p);await expect(body(p)).toHaveValue('会場のメモ');
 await click(p,'次の投稿へ');await expect(p.locator('.tag-chip')).toHaveText(['#eventABC']);
 await expect(p.getByText(/保存しました/)).toHaveCount(0);
 expect(await p.evaluate(async()=>[await indexedDB.databases(),JSON.stringify(localStorage)+JSON.stringify(sessionStorage)+JSON.stringify(history.state)])).toEqual([[],expect.not.stringMatching(/会場のメモ|eventABC|lt-photo/)]);
 await p.reload(); await expect(body(p)).toHaveValue('');await expect(p.locator('.tag-chip')).toHaveCount(0);
 await expect(p.getByRole('button',{name:/下書き 0/})).toBeVisible();
});
test('replacement + unreadable cannot pair B with A',async({page:p})=>{
 await start(p);let calls=0;await p.route('**/api/summary',r=>++calls===1?ok(r,'Rustの感想'):r.fulfill({status:422,json:{code:'unreadable'}}));
 await pick(p);await expect(body(p)).toHaveValue('Rustの感想');await pick(p);
 await expect(p.getByRole('alert')).toContainText('内容を読み取れませんでした');
 await expect(body(p)).toHaveValue('');await expect(p.getByRole('button',{name:'ポスト確認'})).toBeDisabled();
 await shot(p,'failed');
 await body(p).fill('手書きの感想');
 await p.route('**/api/summary',r=>ok(r,'新候補'));await click(p,'再試行');
 await expect(p.getByText('新候補')).toBeVisible();await expect(body(p)).toHaveValue('手書きの感想');
 await click(p,'この案を使う');await expect(body(p)).toHaveValue('新候補');await click(p,'元に戻す');
 await expect(body(p)).toHaveValue('手書きの感想');
});
test('next captures wait in order and completed drafts can be edited and removed',async({page:p})=>{
 await start(p);const requests:Route[]=[];await p.route('**/api/summary',r=>{requests.push(r)});
 await pick(p);await expect.poll(()=>requests.length).toBe(1);await click(p,'次の投稿へ');await pick(p);
 await expect(p.getByText(/順番待ち/).first()).toBeVisible();expect(requests.length).toBe(1);
 await ok(requests[0]!,'1本目の内容');await expect.poll(()=>requests.length).toBe(2);await ok(requests[1]!,'2本目の内容');
 await expect(body(p)).toHaveValue('2本目の内容');await click(p,'下書き 1');
 await expect(p.getByTestId('draft-row')).toContainText('1本目の内容');
 await expect(p.getByText(/添付合計/)).toContainText('KB');
 await p.getByTestId('draft-row').click();await body(p).fill('1本目の追記');await click(p,'戻る');
 await expect(p.getByTestId('draft-row')).toContainText('1本目の追記');await p.getByTestId('draft-row').click();
 await click(p,'下書きを削除');await click(p,'削除する');await expect(p.getByTestId('draft-row')).toHaveCount(0);
 await click(p,'戻る');await expect(body(p)).toHaveValue('2本目の内容');
});
test('private completion after handing off requires user action and retains event settings only',async({page:p})=>{
 await start(p);await p.route('**/api/summary',r=>ok(r,'発表の感想'));
 await p.getByRole('switch').click();await p.getByLabel('ハッシュタグを追加').fill('LT');await p.getByLabel('ハッシュタグを追加').press('Enter');
 await pick(p);await expect(body(p)).toHaveValue('発表の感想');await p.evaluate(()=>window.scrollTo(0,0));
 await shot(p,'composer');expect((await body(p).boundingBox())!.y+64).toBeLessThan(775);
 await click(p,'ポスト確認');await click(p,'本文を編集');await p.getByLabel('確認画面の投稿文').fill('追記');await click(p,'編集を終える');
 await expect(p.getByLabel('Xに渡す本文')).toHaveText('追記\n\n開発者：\n\n#LT');await shot(p,'share');
 await click(p,'写真と本文をXへ');await expect(p.getByLabel('Xに渡す本文')).toContainText('追記');
 await click(p,'完了して次へ');await expect(p.getByText('2本目の投稿案')).toBeVisible();
 await expect(body(p)).toHaveValue('');await expect(p.locator('.tag-chip')).toHaveText(['#LT']);
 await expect(p.getByRole('switch')).toHaveAttribute('aria-checked','true');await expect(p.getByRole('button',{name:'下書き 0'})).toBeVisible();
 await expect(p.locator('.media-frame')).toHaveCount(0);
});
test('429 prevents queued automatic uploads and allows manual input',async({page:p})=>{
 await start(p);let req:Route|undefined;let count=0;
 await p.route('**/api/summary',r=>{req=r;count++});
 await pick(p);await expect.poll(()=>count).toBe(1);await click(p,'次の投稿へ');await pick(p);
 await req!.fulfill({status:429,json:{code:'quota'}});await expect(p.getByText(/無料枠/).first()).toBeVisible();
 await body(p).fill('自分の感想');await expect(p.getByRole('button',{name:'ポスト確認'})).toBeEnabled();
 expect(count).toBe(1);
});

test('legacy cleanup is explicit, scoped and keeps the current page',async({page:p})=>{
 await start(p);
 await p.evaluate(async()=>{
  for (const name of ['lt-share','unrelated']) await new Promise<void>((resolve,reject)=>{
   const request=indexedDB.open(name);
   request.onupgradeneeded=()=>request.result.createObjectStore('drafts').put('legacy only',1);
   request.onerror=()=>reject(request.error);
   request.onsuccess=()=>{request.result.close();resolve()};
  });
 });
 await p.reload();
 const databases=()=>p.evaluate(async()=> (await indexedDB.databases()).map(db=>db.name).sort());
 await expect(body(p)).toHaveValue('');
 await p.getByLabel('写真・動画から自動で投稿文をつくる').uncheck();
 await body(p).fill('作成中');await click(p,'下書き 0');
 await p.locator('summary').click();await click(p,'旧版のデータを削除');await click(p,'キャンセル');
 expect(await databases()).toEqual(['lt-share','unrelated']);
 await click(p,'旧版のデータを削除');await click(p,'旧版のデータだけ削除する');
 await expect(p.getByRole('status')).toContainText('旧版のデータを削除しました');
 expect(await databases()).toEqual(['unrelated']);
 await click(p,'戻る');await expect(body(p)).toHaveValue('作成中');
 await expect(p.getByLabel('写真・動画から自動で投稿文をつくる')).not.toBeChecked();
});
test('failed manual probe after a 429 keeps automatic uploads paused until success',async({page:p})=>{
 await start(p);const calls:Route[]=[];
 await p.route('**/api/summary',r=>{calls.push(r)});
 await pick(p);await expect.poll(()=>calls.length).toBe(1);
 await calls[0]!.fulfill({status:429,json:{code:'quota'}});await click(p,'再試行');
 await expect.poll(()=>calls.length).toBe(2);await click(p,'次の投稿へ');await pick(p);
 await calls[1]!.fulfill({status:504,json:{code:'timeout'}});
 await expect(p.getByRole('alert')).toContainText('無料枠');
 expect(calls).toHaveLength(2);
 await click(p,'再試行');await expect.poll(()=>calls.length).toBe(3);
 await ok(calls[2]!,'再開');await expect(body(p)).toHaveValue('再開');
 await click(p,'次の投稿へ');await pick(p);await expect.poll(()=>calls.length).toBe(4);
 await ok(calls[3]!,'自動');await expect(body(p)).toHaveValue('自動');
});
test('clear history drops queued work and keeps the composer',async({page:p})=>{
 await start(p);const requests:Route[]=[];
 await p.route('**/api/summary',r=>{requests.push(r)});
 await pick(p);await expect.poll(()=>requests.length).toBe(1);
 await click(p,'次の投稿へ');await pick(p);await click(p,'次の投稿へ');
 await body(p).fill('残す本文');await click(p,'下書き 2');
 await click(p,'下書きをすべて削除');await click(p,'すべて削除する');
 await expect(p.getByTestId('draft-row')).toHaveCount(0);
 await ok(requests[0]!,'消去済み').catch(()=>{});await click(p,'戻る');
 await expect(body(p)).toHaveValue('残す本文');expect(requests.length).toBe(1);
});

test('regenerating an AI draft also lets the reader compare before changing it',async({page:p})=>{
 await start(p);let count=0;
 await p.route('**/api/summary',r=>ok(r,++count===1?'最初の案':'もう一つの案'));
 await pick(p);await expect(body(p)).toHaveValue('最初の案');
 await click(p,'投稿文を作り直す');await expect(p.getByText('もう一つの案')).toBeVisible();
 await expect(body(p)).toHaveValue('最初の案');await click(p,'この案を使う');
 await expect(body(p)).toHaveValue('もう一つの案');await click(p,'元に戻す');
 await expect(body(p)).toHaveValue('最初の案');await expect(p.getByText('AIで生成',{exact:true})).toBeVisible();
});

test('a photo-only draft remains editable without automatic uploads',async({page:p})=>{
 await start(p);let requests=0;
 await p.route('**/api/summary',r=>{requests++;return ok(r,'自分で生成')});
 await p.getByLabel('写真・動画から自動で投稿文をつくる').uncheck();
 await pick(p);await click(p,'次の投稿へ');await body(p).fill('作成中');
 await click(p,'下書き 1');await p.getByTestId('draft-row').click();
 await expect(body(p)).toHaveValue('');expect(requests).toBe(0);
 await click(p,'投稿文をつくる');await expect(body(p)).toHaveValue('自分で生成');
 await body(p).fill('下書きから追記');await click(p,'もう一度ポスト確認');
 await expect(p.getByLabel('Xに渡す本文')).toHaveText('下書きから追記');
 await click(p,'閉じる');await expect(p.getByRole('dialog')).toHaveCount(0);
 await click(p,'戻る');await expect(p.getByTestId('draft-row')).toContainText('下書きから追記');
 await click(p,'戻る');await expect(body(p)).toHaveValue('作成中');expect(requests).toBe(1);
});
