'use strict';
const assert = require('node:assert/strict');

module.exports = async function labInsightsBrowser({context,base,check}) {
  const demo = await context.browser().newContext({locale:'it-IT',viewport:{width:1366,height:840}});
  const page = await demo.newPage(), el = selector => page.locator(selector);
  page.setDefaultTimeout(6000);
  const panel = el('.lab-insights');
  const values = key => panel.locator('[data-lab-insight="'+key+'"] td').allTextContents();
  const errors = [];
  function series(period,other=false) {
    const summary={opened:12,delivered:10,value_cents:80000,average_cents:8000,stay_seconds:414000,measured:7};
    const insights={work_seconds:other?0:5400,parts_seconds:183600,external_seconds:null,pickup_seconds:45,
      paid_average_cents:other?null:10000,accepted:other?0:3,orders:other?0:4,unrepaired:1,outcomes:8,
      warranty:3,free_warranty:2,returns:1};
    return {period,summary,insights,through:period+'-12-31',by_category:{},timeline:Array(12).fill(summary)};
  }
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==base||request.method()!=='GET') { errors.push('Unexpected request');return route.abort(); }
    const send=json=>route.fulfill({json});
    if(url.pathname==='/birdesk/v1/auth/me')return send({user:{name:'Demo',id:'T1'},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}});
    if(url.pathname==='/smartassist/api/meta')return send({shop:{name:'Demo'},states:[],suggestions:{}});
    if(url.pathname==='/smartassist/api/repairs')return send([]);
    if(url.pathname==='/smartassist/api/stats')return send({alerts:{}});
    if(url.pathname==='/birdesk/v2/reports/lab'){
      const period=url.searchParams.get('period'),compare=url.searchParams.get('compare');
      return send({...series(period),outstanding_cents:12550,comparison:compare?series(compare,true):null});
    }
    return route.fallback();
  });
  try {
    await page.goto(base+'/smartassist/');
    await el('[data-view="reports"]').click();
    await check('workshop insights separate the current balance from measured stays and delivered jobs',async()=>{
      await panel.waitFor();
      assert.equal(await panel.evaluate(n=>n.open),false);
      assert.match(await panel.locator('.lab-live').textContent(),/Da incassare ora.*125,50/s);
      await panel.locator('summary').click();
      assert.deepEqual(await values('work_seconds'),['1 h 30 min']);
      assert.deepEqual(await values('parts_seconds'),['2 g 3 h']);
      assert.deepEqual(await values('external_seconds'),['—']);
      assert.deepEqual(await values('pickup_seconds'),['< 1 min']);
      assert.match((await values('paid_average_cents'))[0],/100,00/);
      assert.deepEqual(await values('accepted'),['3 / 4 · 75%']);
      assert.deepEqual(await values('unrepaired'),['1 / 8 · 12,5%']);
      assert.deepEqual(await values('warranty'),['3']);
      assert.deepEqual(await values('free_warranty'),['2']);
      assert.deepEqual(await values('returns'),['1']);
    });
    await check('insights compare years side by side, keep zero distinct from missing data and fit narrow screens',async()=>{
      await el('[data-lab-level="compare"]').click();
      await panel.locator('table').first().waitFor();
      assert.deepEqual(await values('work_seconds'),['1 h 30 min','0 min']);
      assert.deepEqual(await values('accepted'),['3 / 4 · 75%','—']);
      assert.equal((await values('paid_average_cents'))[1],'—');
      assert.equal(await el('.lab-live').count(),1);
      if(process.env.BIRDESK_INSIGHTS_PREVIEW)await page.screenshot({path:process.env.BIRDESK_INSIGHTS_PREVIEW,animations:'disabled'});
      await page.evaluate(()=>BirdeskI18n.set('en',false));
      await panel.locator('summary').filter({hasText:'Times and outcomes'}).waitFor();
      assert.deepEqual(await values('parts_seconds'),['2 d 3 h','2 d 3 h']);
      for (const width of [390,320]) {
        await page.setViewportSize({width,height:760});
        assert.ok(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      }
      assert.deepEqual(errors,[]);
    });
  } finally {await demo.close();}
};
