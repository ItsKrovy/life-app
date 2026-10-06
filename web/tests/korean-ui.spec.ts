import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { toCrossJSON, fromJSON } from 'seroval';
import { DEFAULT_SETTINGS, type Activity, type Dashboard, type Operation } from '../src/modules/korean/lib/types';
import { CATALOG, planActivity } from '../src/modules/korean/server/catalog';

const words=CATALOG.slice(0,3);
const plan=planActivity('daily',words.map(w=>w.id),['concept:hangul','concept:copula']);
const baseActivity:Activity={id:'11111111-1111-4111-8111-111111111111',kind:'daily',periodKey:'2026-10-04',timezone:'Asia/Ulaanbaatar',opensAt:'2026-10-03T16:00:00Z',expiresAt:'2099-10-04T16:00:00Z',status:'ready',model:'openrouter/free',revision:0,words,concepts:plan.content.concepts,questions:plan.content.questions,scope:plan.scope,note:'UI fixture — exactly three reviewed words.',draft:{answers:{},revision:0},feedback:[],revealed:{},completedAt:null,sealedAt:null,points:null,maximumPoints:null,percentage:null,grade:null,strengths:'',mistakes:'',reviewPlan:'',readOnly:false,job:null};
const dashboard:Dashboard={ownerId:'22222222-2222-4222-8222-222222222222',generation:0,settings:DEFAULT_SETTINGS,catalog:CATALOG.map(w=>({id:w.id,hangul:w.hangul,meaning:w.meaning})),dateKey:'2026-10-04',weekKey:'2026-09-28',daily:null,weekly:null,weeklyAvailable:true,weeklyOpensAt:'2026-10-03T16:00:00Z',introducedCount:0,completedLessons:0,usage:0,budget:60000,nextDailyReminder:'2099-10-04T11:00:00Z',nextWeeklyReminder:'2099-10-04T11:00:00Z',serverTime:'2026-10-04T04:00:00Z'};

test.beforeEach(async({context})=>{
  await context.addCookies([{name:'life_session',value:createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),url:'http://127.0.0.1:3102',httpOnly:true}]);
});

test('missing setup shows recoverable state with navigation, without demo fallback',async({page})=>{
  await page.goto('/korean/daily');
  await expect(page.getByRole('alert')).toContainText('Learning backend unavailable');
  await expect(page.getByRole('link',{name:'Playground',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Start lesson',exact:true})).toHaveCount(0);
});

for(const size of [{name:'desktop',width:1280,height:1000},{name:'phone',width:390,height:844}]) {
  test(`Daily draft resume, solution assistance and settings on ${size.name}`,async({page})=>{
    await page.setViewportSize(size);
    let a=structuredClone(baseActivity);let d=structuredClone(dashboard);let dashboardCalls=0;
    await page.route('**/_serverFn/**',async route=>{
      const encoded=new URL(route.request().url()).pathname.split('/').pop()!;
      let decoded='';try{decoded=Buffer.from(encoded,'base64url').toString();}catch{/* unrelated */}
      if(!decoded.includes('/modules/korean/lib/functions')){await route.continue();return;}
      const request=fromJSON(JSON.parse(route.request().postData()!)) as {data:Operation};const op=request.data;
      let result:unknown;
      if(op.action==='dashboard'){dashboardCalls++;result={ok:true,dashboard:d};}
      else if(op.action==='start'){d.daily=a;result={ok:true,activity:a};}
      else if(op.action==='activity')result={ok:true,activity:a};
      else if(op.action==='draft'){a={...a,revision:a.revision+1,draft:{answers:op.answers!,revision:a.revision+1}};d.daily=a;result={ok:true,activity:a};}
      else if(op.action==='reveal'){a={...a,revision:a.revision+1,revealed:{...a.revealed,[op.questionId!]:words[0].hangul}};d.daily=a;result={ok:true,activity:a};}
      else if(op.action==='history')result={ok:true,history:d.daily?[a]:[]};
      else result={ok:false,error:'Unsupported UI fixture operation',code:'fixture',status:400};
      await route.fulfill({status:200,headers:{'content-type':'application/json','x-tss-serialized':'true','cache-control':'private, no-store'},body:JSON.stringify(toCrossJSON({result,error:undefined,context:{}}))});
    });
    await page.goto('/korean/daily');
    await page.getByRole('button',{name:'Start lesson',exact:true}).click();
    await expect(page.getByLabel('Your response',{exact:true})).toHaveCount(3);
    expect(dashboardCalls).toBe(1);
    await expect(page.getByText('Solution:',{exact:false})).toHaveCount(0);
    await page.locator('#q1').fill('물');
    await page.getByRole('button',{name:'Save draft to server'}).click();
    await expect(page.getByRole('status').filter({hasText:'Draft saved on server'})).toBeVisible();
    await page.reload();await expect(page.locator('#q1')).toHaveValue('물');
    await page.getByRole('button',{name:'Reveal solution (assisted)'}).first().click();
    await expect(page.getByText('Solution:',{exact:false})).toContainText('물');
    await page.getByRole('link',{name:'Settings',exact:true}).last().click();
    await expect(page.getByRole('heading',{name:'Learning settings',exact:true})).toBeVisible();
    await expect(page.getByLabel('Future model',{exact:true})).toHaveValue('openrouter/free');
    await expect(page.getByRole('button',{name:'Delete learning data'})).toBeVisible();
    await page.getByRole('button',{name:'Delete learning data'}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
    expect(overflow).toBe(false);
  });
}

test('pending Korean jobs stay idle until manual refresh or a quarter-hour', async ({page}) => {
  const activity:Activity={...structuredClone(baseActivity),status:'generating',questions:[],
    job:{id:'pending-job',status:'running',error:null,retryAt:null,model:'openrouter/free',attempts:1}};
  let requests=0;
  await page.route('**/_serverFn/**',async route=>{
    const name=Buffer.from(new URL(route.request().url()).pathname.split('/').pop()!,'base64url').toString();
    if(!name.includes('/modules/korean/lib/functions')){await route.continue();return;}
    requests++;
    const request=fromJSON(JSON.parse(route.request().postData()!)) as {data:Operation};
    const result=request.data.action==='dashboard'?{ok:true,dashboard:{...dashboard,daily:activity}}:{ok:true,activity};
    await route.fulfill({status:200,headers:{'content-type':'application/json','x-tss-serialized':'true'},
      body:JSON.stringify(toCrossJSON({result,error:undefined,context:{}}))});
  });
  await page.clock.install({time:new Date('2026-10-05T00:09:00Z')});
  await page.goto('/korean/daily');
  await expect(page.getByText('Tutor is working.',{exact:false})).toBeVisible();
  await expect.poll(()=>requests).toBe(2);
  const opened=requests;
  await page.clock.runFor(45_000);
  expect(requests).toBe(opened);
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await expect.poll(()=>requests).toBe(opened+2);
  const refreshed=requests;
  await page.clock.runFor(30_000);
  expect(requests).toBe(refreshed);
  const untilQuarter=await page.evaluate(()=>15*60_000-Date.now()%(15*60_000));
  await page.clock.fastForward(untilQuarter);
  await expect.poll(()=>requests).toBeGreaterThan(refreshed);
});
