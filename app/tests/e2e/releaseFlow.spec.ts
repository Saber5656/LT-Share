import {test,expect,type Page,type Route} from '@playwright/test';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
const photo='tests/fixtures/lt-photo.jpg';
const post='写真から感想をつくれる「LT Share」。LTを聞きながら共有するのに便利そう！';
async function shot(page:Page,name:string){
 const dir=process.env.LT_RELEASE_SCREENSHOTS;
 if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:join(dir,name+'.png'),fullPage:true,animations:'disabled'});}
}

test('release journey retains hashtags and developer choice without layout overflow',async({page})=>{
 await page.route('**/api/ai/status',r=>r.fulfill({json:{available:true,provider:'cloudflare'}}));
 await page.route('**/api/summary',r=>r.fulfill({json:{text:post,budgetApplied:true}}));
 await page.goto('/');await expect(page.getByRole('button',{name:'はじめる',exact:true})).toBeVisible();
 await shot(page,'01-welcome');await page.getByRole('button',{name:'はじめる',exact:true}).click();
 await page.getByLabel('ハッシュタグを追加').fill('aimeetup');await page.getByLabel('ハッシュタグを追加').press('Enter');
 await page.getByRole('switch',{name:'開発者をポストに含める'}).click();
 await page.getByTestId('pick-library').setInputFiles(photo);
 await expect(page.getByRole('textbox',{name:'投稿文',exact:true})).toHaveValue(post);
 await shot(page,'02-composer');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await page.getByRole('button',{name:'ポスト確認',exact:true}).click();
 await expect(page.getByLabel('Xに渡す本文')).toHaveText(`${post}\n\n開発者：\n\n#aimeetup`);
 await shot(page,'03-post-check');
 await page.getByRole('dialog').getByRole('button',{name:'閉じる',exact:true}).click();
 await page.getByRole('button',{name:'次の投稿へ'}).click();
 await expect(page.getByRole('textbox',{name:'投稿文',exact:true})).toHaveValue('');
 await expect(page.getByRole('switch',{name:'開発者をポストに含める'})).toHaveAttribute('aria-checked','true');
 await page.getByRole('button',{name:/下書き 1/}).click();
 await expect(page.getByTestId('draft-row')).toContainText(post);
 await shot(page,'04-history');
});

test('cancelled generation remains neutral in history and can be retried',async({page})=>{
 let pending:Route|undefined;
 await page.addInitScript(()=>localStorage.setItem('lt-share:welcome-seen','1'));
 await page.route('**/api/ai/status',r=>r.fulfill({json:{available:true,provider:'cloudflare'}}));
 await page.route('**/api/summary',r=>{pending=r;});
 await page.goto('/');await page.getByTestId('pick-library').setInputFiles(photo);
 await expect.poll(()=>!!pending).toBe(true);
 await page.getByRole('button',{name:'生成を中止'}).click();
 await pending!.abort().catch(()=>{});
 await page.getByRole('button',{name:'次の投稿へ'}).click();
 await page.getByRole('button',{name:/下書き 1/}).click();
 await expect(page.getByTestId('draft-row')).toContainText('生成を中止しました');
 await page.getByTestId('draft-row').click();
 await expect(page.getByRole('alert')).toHaveCount(0);
 await expect(page.getByRole('img',{name:'記録した写真'})).toBeVisible();
 await page.unroute('**/api/summary');
 await page.route('**/api/summary',r=>r.fulfill({json:{text:post,budgetApplied:true}}));
 await page.getByRole('button',{name:'投稿文をつくる',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'投稿文',exact:true})).toHaveValue(post);
 await expect(page.getByRole('button',{name:'もう一度ポスト確認'})).toBeEnabled();
});
