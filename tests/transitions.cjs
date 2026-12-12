const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

(async () => {
  const local = await fs.mkdtemp(path.join(os.tmpdir(),'live-agent-transition-'));
  process.env.LOCALAPPDATA = local;
  let browser;
  try {
    const {review,compile,verifyChange} = await import('../actions.mjs');
    const {materializeTransition,transitionState} = await import('../transitions.mjs');
    const action = {kind:'browser-transition',scene:'',source:null,value:JSON.stringify({
      type:'generated',
      html:'<div id="wipe"></div>',
      css:'#wipe{position:fixed;inset:0;background:#f90;animation:wipe var(--la-duration) linear both}@keyframes wipe{0%,100%{opacity:0}40%,60%{opacity:1}}',
      js:'try { parent.document.body.dataset.leak="1"; } catch { document.body.dataset.sandboxed="1"; }',
      durationMs:1500,cutPercent:50
    })};
    const slot = {name:'Cortinilla',url:'',durationMs:1200,cutPercent:50};
    const state = {inputKinds:['browser_source'],browserTransitions:{slots:[slot]},collection:'Prueba'};
    const [request,args] = compile(review([action],state)[0],state);
    assert.equal(request,'CallVendorRequest');
    assert.equal(args.requestData.name,slot.name);
    assert.equal(args.requestData.durationMs,1500);
    assert.equal(args.requestData.collection,'Prueba');
    assert.throws(()=>compile(action,{...state,browserTransitions:{slots:[]}}),/botón/);
    const fake = {request:async (request,args) => request === 'GetTransitionKindList'
      ? {transitionKinds:['live_agent_browser_transition']}
      : {responseData:{slots:[slot]}}};
    assert.deepEqual(await transitionState(fake,['GetTransitionKindList','CallVendorRequest']),state.browserTransitions);
    assert.equal(await verifyChange(fake,request,args),false);
    Object.assign(slot,args.requestData);
    assert.equal(await verifyChange(fake,request,args),true);
    const html = await materializeTransition(slot.url);
    browser = await chromium.launch({executablePath:process.env.LIVE_AGENT_TEST_CHROMIUM || undefined});
    const page = await browser.newPage({viewport:{width:1600,height:900}});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(pathToFileURL(html).href);
    const frame = page.frameLocator('iframe');
    assert.equal(await frame.locator('body').getAttribute('data-sandboxed'),'1');
    const wipe = frame.locator('#wipe');
    assert.equal(await wipe.isVisible(),false);
    const start = () => window.dispatchEvent(new CustomEvent('liveAgentTransitionStart',{
      detail:{startedAt:Date.now()-715,duration:1500,cut:0.5}
    }));
    for (const [width,height] of [[1600,900],[1080,1920],[3840,2160]]) {
      await page.setViewportSize({width,height});
      await page.evaluate(start);
      await wipe.waitFor({state:'visible'});
      assert.equal(await wipe.evaluate(el=>getComputedStyle(el).opacity),'1');
      assert.deepEqual(await wipe.boundingBox(),{x:0,y:0,width,height});
      await wipe.waitFor({state:'hidden',timeout:2000});
    }
    assert.deepEqual(errors,[]);
    console.log('Transiciones: slot validado, reproducción local, aislamiento, repetición y cobertura en horizontal, vertical y 4K.');
  } finally {
    await browser?.close();
    await fs.rm(local,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
