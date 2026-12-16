/* Synthetic UI checks. No system credentials, real data or external apps. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async function accessBrowser({ context, base, check }) {
  const isolated = await context.browser().newContext({
    locale: 'it-IT', viewport: { width: 1298, height: 794 }, colorScheme: 'dark'
  });
  const errors = [];
  const page = await isolated.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  const field = id => page.locator('#' + id);
  const screenshot = async name => {
    if (!process.env.SMARTASSIST_PREVIEWS) return;
    await page.mouse.move(1,1);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished));
    });
    await page.screenshot({path: path.join(process.env.SMARTASSIST_PREVIEWS, name + '.png'), fullPage:true});
  };
  const entry = base + '/smartassist/';
  const account = {user:{id:'U1',name:'Tecnico demo',is_admin:true},csrf_token:'TEST-ONLY',
    capabilities:{vps_auth_required:false,store_mode:'standalone'}};
  let screen = 'login', setups = 0, remembered, metaWrites = 0;
  const reply = (route, body, status = 200) => route.fulfill({status, json:body});
  await page.route('**/birdesk/v1/auth/me', route => screen === 'signed'
    ? reply(route, account) : reply(route, {setup_required:screen==='setup'},401));
  await page.route('**/birdesk/v1/auth/setup', route => {
    setups++;
    remembered = route.request().postDataJSON().remember;
    return reply(route, account);
  });
  await page.route('**/smartassist/api/meta', route => {
    if (route.request().method()==='POST') {
      metaWrites++;
      return reply(route,{error:'fixture_write_failed'},500);
    }
    return route.continue();
  });
  const sizeCheck = async (inputId, buttonId, reference) => {
    const metrics = await page.evaluate(([inputId, buttonId, reference]) => {
      const byId = id => document.getElementById(id);
      const input = byId(inputId), button = byId(buttonId);
      const style = getComputedStyle(input);
      const usable = input.getBoundingClientRect().width - ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth']
        .reduce((n,key)=>n+parseFloat(style[key]),0);
      return { w: input.offsetWidth, usable,
        ref: byId(reference).offsetWidth, toggle:button.offsetWidth, overflow:document.documentElement.scrollWidth - innerWidth };
    }, [inputId,buttonId,reference]);
    assert.ok(metrics.toggle>=36 && metrics.toggle<=48 && metrics.usable>=190 && metrics.w>=metrics.ref-1 && metrics.overflow<=1,
      inputId + ' ' + JSON.stringify(metrics));
  };
  const flip = async (id, btn) => {
    assert.equal(await field(id).getAttribute('type'),'password');
    await field(btn).focus();
    await page.keyboard.press('Space');
    assert.equal(await field(id).getAttribute('type'),'text');
    assert.equal(await field(btn).getAttribute('aria-pressed'),'true');
    assert.equal(await field(btn).getAttribute('aria-controls'),id);
    await field(btn).click();
    assert.equal(await field(id).getAttribute('type'),'password');
  };
  try {
    await check('browser login has a full-width field, keyboard toggle and opt-in remember choice', async()=>{
      await page.goto(entry);
      await field('password').waitFor();
      assert.equal(await page.locator('#authScreen h1').innerText(),'SmartAssist');
      assert.equal(await field('loginSubmit').innerText(),'Accedi');
      assert.ok(await page.locator('#authScreen h1 img').evaluate(img=>img.complete && img.naturalWidth>0));
      assert.equal(await field('loginRemember').isChecked(),false);
      await flip('password','loginTogglePw');
      for(const width of [320,390,768,851,1024,1298,1622]){
        await page.setViewportSize({width,height:794});
        await sizeCheck('password','loginTogglePw','username');
      }
      await page.setViewportSize({width:1298,height:794});
      await field('username').focus();
      await screenshot('Accesso');
      await page.locator('[data-lang-toggle]:visible').click();
      assert.equal(await field('loginSubmit').innerText(),'Sign in');
      assert.match(await field('loginTogglePw').getAttribute('aria-label'),/^Show/);
      await page.locator('[data-lang-toggle]:visible').click();
    });
    await check('verification keeps its action and typed code when the language changes',async()=>{
      const loginRoute = '**/birdesk/v1/auth/login';
      await page.route(loginRoute, route=>reply(route,{mfa_required:true,challenge:'TEST-ONLY'}));
      try {
        await field('username').fill('Tecnico demo');
        await field('password').fill('Synthetic test only');
        await field('loginSubmit').click();
        await field('loginCode').fill('123456');
        assert.equal(await field('loginSubmit').innerText(),'Verifica e accedi');
        await page.locator('[data-lang-toggle]:visible').click();
        assert.match(await field('loginSubmit').innerText(),/^Verify/);
        assert.equal(await field('loginCode').inputValue(),'123456');
        await page.locator('[data-lang-toggle]:visible').click();
        await field('loginReset').click();
        assert.equal(await field('loginSubmit').innerText(),'Accedi');
      } finally { await page.unroute(loginRoute); }
    });
    await check('setup confirms separately, counts Unicode, translates the draft and reports unsaved shop data',async()=>{
      screen = 'setup';
      await page.goto(entry); await field('setupPasswordConfirm').waitFor();
      await page.evaluate(()=>BirdeskTheme.set('light'));
      for(const width of [320,390,768,851,1024,1298]){
        await page.setViewportSize({width,height:880});
        await sizeCheck('setupPassword','setupTogglePw','setupUser');
        await sizeCheck('setupPasswordConfirm','setupToggleConfirm','setupUser');
      }
      await field('setupShopName').fill('Laboratorio demo');
      await screenshot('Prima-configurazione');
      await page.locator('summary').first().click();
      await field('setupShopEmail').fill('esempio@example.test');
      await page.locator('[data-lang-toggle]:visible').click();
      assert.equal(await field('setupShopName').inputValue(),'Laboratorio demo');
      assert.match(await page.locator('label[for="setupShopEmail"]').textContent(),/Shop email/);
      await page.locator('[data-lang-toggle]:visible').click();
      await flip('setupPassword','setupTogglePw');await flip('setupPasswordConfirm','setupToggleConfirm');
      await field('setupPassword').fill('😊'.repeat(5));
      assert.equal(await field('setupPwCounter').textContent(),'5 / 10');
      await field('setupPassword').fill('Esempio-test-1234');
      await field('setupPasswordConfirm').fill('Test-differente');
      await field('setupSubmit').click();
      assert.equal(setups,0);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'setupPasswordConfirm');
      await field('setupGenPw').click();
      assert.equal(await field('setupPassword').getAttribute('type'),'password');
      assert.equal(await field('setupPasswordConfirm').getAttribute('type'),'password');
      assert.ok(await page.evaluate(()=>document.getElementById('setupPassword').value.length===16 &&
        document.getElementById('setupPassword').value===document.getElementById('setupPasswordConfirm').value));
      await field('setupPassword').fill('Esempio-test-1234');
      await field('setupPasswordConfirm').fill('Esempio-test-1234');
      await field('setupSubmit').click();
      await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Account creato'));
      await page.locator('#toast button').click();
      assert.ok(await field('toast').isHidden());
      assert.equal(setups,1);assert.equal(remembered,false);assert.equal(metaWrites,1);
    });
    await check('account fields are independently readable and remask on tab change',async()=>{
      screen = 'signed';
      await page.goto(entry+'?fixture=account#security');
      await page.locator('[data-opt-tab="account"]').click();
      await field('confirmPassword').waitFor();
      for (const width of [320,390,960,1298]) {
        await page.setViewportSize({width,height:880});
        await sizeCheck('confirmPassword','confirmPasswordToggle','newPassword');
      }
      for(const id of ['currentPassword','newPassword','confirmPassword']){
        await flip(id,id+'Toggle');
        await sizeCheck(id,id+'Toggle','currentPassword');
      }
      await field('confirmPasswordToggle').click();
      await page.locator('[data-opt-tab="general"]').click();
      assert.equal(await field('confirmPassword').getAttribute('type'),'password');
      await page.locator('[data-opt-tab="account"]').click();
      await page.setViewportSize({width:1298,height:1140});
      await page.evaluate(()=>window.scrollTo(0,0));
      await screenshot('Account');
      assert.deepEqual(errors,[]);
    });
  } finally { await isolated.close(); }
};
