import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {localized,template} from '../i18n.mjs';
const html=await readFile(new URL('../public/mobile.html',import.meta.url));
const browser=await chromium.launch({executablePath:process.env.LIVE_AGENT_TEST_CHROMIUM||undefined,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
try {
 for(const [lang,rate] of [['es',48000],['en',44100]]){
 const page=await browser.newPage({hasTouch:true,isMobile:true,viewport:{width:375,height:720}});
 page.setDefaultTimeout(5000);
 const sent=[],errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.route('https://localhost/**',route=>{
  if(route.request().method()==='POST'){
   sent.push(route.request().postDataBuffer());
   return route.fulfill({body:'test\nOK'});
  }
  return route.fulfill({contentType:'text/html',body:localized(lang,()=>template(html))});
 });
 await page.addInitScript(rate=>{
  const Context=window.AudioContext;
  window.AudioContext=class extends Context{constructor(){super({sampleRate:rate})}};
  const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia=async constraints=>{
   window.requests=(window.requests||0)+1;
   if(window.requests===1)throw new DOMException('Denied','NotAllowedError');
   await new Promise(resolve=>setTimeout(resolve,250));
   return window.stream=await get(constraints);
  };
 },rate);
 await page.goto('https://localhost/#test');
 const voice=page.locator('#voice');
 await voice.tap();
 await page.waitForFunction(()=>/Permite|Allow/.test(document.querySelector('#status').textContent));
 await voice.tap();
 await page.waitForFunction(()=>/Listo|Ready/.test(document.querySelector('#status').textContent));
 assert.equal(sent.length,0);
 assert.equal(await page.evaluate(()=>stream.getAudioTracks()[0].enabled),false);
 const session=await page.context().newCDPSession(page);
 const box=await voice.boundingBox();
 const touch=type=>session.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchStart'?[{x:box.x+20,y:box.y+10}]:[]});
 await touch('touchStart');await page.waitForTimeout(300);await touch('touchCancel');
 assert.equal(sent.length,0);
 for(let i=1;i<=2;i++){
  await touch('touchStart');await page.waitForTimeout(1300);await touch('touchEnd');
  await page.waitForFunction(i=>document.querySelectorAll('.reply').length===i,i);
  assert.equal(sent.length,i);
  assert.ok(sent.at(-1).length>24000&&sent.at(-1).length<60000);
 }
 assert.equal(await page.evaluate(()=>window.requests),2);
 await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
 assert.equal(await page.evaluate(()=>stream.getAudioTracks()[0].readyState),'ended');
 assert.deepEqual(errors,[]);
 console.log(lang,rate,sent.map(b=>b.length));
 await page.close();
 }
} finally {await browser.close();}
