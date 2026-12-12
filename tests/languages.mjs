import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {commandInfo, localized, template, ui} from '../i18n.mjs';
import {command} from '../chatgpt.mjs';
for(const [input,expected] of [
  ['/TASKS delete deadbeef','/agenda borrar deadbeef'],
  ['/schedule daily 20:30 | Intro daily','/programar diario 20:30 | Intro daily'],
  ['/memory collection =Texto /memory','/memoria coleccion =Texto /memory'],
  ['/modelo gpt-x','/model gpt-x'],
  ['/razonamiento alto','/reasoning high'],
  ['Crea /memory','Crea /memory']
]) assert.equal(commandInfo(input).text,expected);
await Promise.all(['es','en'].map(lang=>localized(lang,async()=>{
  const page=template(await readFile(new URL('../public/mobile.html',import.meta.url)));
  assert.ok(page.includes('lang="'+lang+'"'));
  assert.ok(page.includes(lang==='en'?'Hold to talk':'Mantener para hablar'));
  assert.ok((await command('/reasoning')).startsWith(lang==='en'?'Reasoning:':'Razonamiento:'));
  assert.equal(ui('es','en'),lang);
})));
