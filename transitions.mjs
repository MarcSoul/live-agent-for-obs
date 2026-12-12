import {ui} from './i18n.mjs';
import {graphicSpec,graphicUrl,readGraphic,embedPosters} from './graphics.mjs';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';

const bridge = await readFile(new URL('./public/transition-bridge.js',import.meta.url),'utf8');
const clock = await readFile(new URL('./public/transition-clock.js',import.meta.url),'utf8');
const assets = join(process.env.LOCALAPPDATA || homedir(),'LiveAgent','browser-transitions');
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'";
const attribute = value => value.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');

export async function materializeTransition(url) {
  const match = /^http:\/\/127\.0\.0\.1:47831\/graphic\?g=id\.([a-f0-9]{64})$/.exec(url);
  const design = match && readGraphic(url)?.spec;
  if (design?.type !== 'generated') throw new Error(ui('Diseño de transición inválido.','Invalid transition design.'));
  const safe = JSON.stringify(await embedPosters(design)).replaceAll('<','\\u003c');
  const content = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}; frame-src 'none'">
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}#resource{position:fixed;inset:0;visibility:hidden;--la-duration:1200ms}</style>
<main id="resource"></main><script type="application/json" id="design">${safe}</script>
<script>(()=>{const design=JSON.parse(document.getElementById("design").textContent);
const style=document.createElement("style");style.textContent=design.css;document.head.append(style);
document.getElementById("resource").innerHTML=design.html;
const program=document.createElement("script");program.textContent=design.js;document.body.append(program);})();</script>
<script>${clock}</script>`;
  const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}; frame-src about:">
<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;background:transparent;display:block;overflow:hidden}</style>
<iframe title="${ui("Transición","Transition")}" sandbox="allow-scripts" srcdoc="${attribute(content)}"></iframe><script>${bridge}</script>`;
  await mkdir(assets,{recursive:true});
  const file = join(assets,match[1]+'.html');
  const temporary = file+'.'+randomUUID();
  try {
    await writeFile(temporary,page,{flag:'wx',mode:0o600});
    await rename(temporary,file);
  } finally { await rm(temporary,{force:true}); }
  return file;
}

const kind = 'live_agent_browser_transition';
const vendorName = 'marcsoul-live-agent';

function parameters(requestType,requestData = {}) {
  return {vendorName,requestType,requestData};
}

async function list(obs) {
  const {responseData} = await obs.request('CallVendorRequest',parameters('ListBrowserTransitions'));
  if (!Array.isArray(responseData?.slots)) throw new Error(ui('OBS no devolvió las transiciones de Live Agent.','OBS did not return Live Agent transitions.'));
  return responseData.slots;
}

export async function transitionState(obs, requests) {
  if (!requests.includes('GetTransitionKindList') || !requests.includes('CallVendorRequest')) return null;
  const {transitionKinds} = await obs.request('GetTransitionKindList');
  if (!transitionKinds.includes(kind)) return null;
  return list(obs).then(slots=>({slots}),()=>null);
}

export function compileTransition(action,state) {
  if (!state.browserTransitions) throw new Error(ui('Comprueba que Live Agent 2.0 está instalado y que OBS ha cargado la transición de navegador.','Verify that Live Agent 2.0 is installed and OBS loaded the browser transition.'));
  if (!state.inputKinds.includes('browser_source')) throw new Error(ui('OBS necesita Fuente de navegador.','OBS requires Browser Source.'));
  const slots = state.browserTransitions.slots;
  if (!slots.length) throw new Error(ui('En OBS, añade una transición de tipo «Live Agent · Browser» con el botón + y vuelve a enviar tu petición.','In OBS, click + to add a Live Agent · Browser transition and try again.'));
  const name = action.source || (slots.length === 1 ? slots[0].name : state.control.transition);
  if (slots.filter(slot=>slot.name === name).length !== 1)
    throw new Error(ui('Indica el nombre de una transición Live Agent existente o selecciónala en OBS.','Enter an existing Live Agent transition name or select it in OBS.'));

  const input = JSON.parse(action.value);
  if (input?.type !== 'generated') throw new Error(ui('La transición necesita un diseño generado.','This transition requires a generated design.'));
  const durationMs = input.durationMs ?? 1200;
  const cutPercent = input.cutPercent ?? 50;
  if (!Number.isInteger(durationMs) || durationMs < 350 || durationMs > 10000 ||
      !Number.isInteger(cutPercent) || cutPercent < 10 || cutPercent > 90)
    throw new Error(ui('Usa entre 350 y 10000 ms y un punto de corte entre el 10 y el 90 %.','Use 350 to 10000 ms and a cut point between 10 and 90%.'));

  const spec = graphicSpec(input);
  const url = graphicUrl(spec);
  return ['CallVendorRequest',parameters('SetBrowserTransition',{name,url,durationMs,cutPercent,collection:state.collection})];
}

export async function verifyTransition(obs,args) {
  const expected = args.requestData;
  return (await list(obs)).some(slot => ['name','url','durationMs','cutPercent'].every(key => slot[key] === expected[key]));
}

export function transitionPrompt(state, editing) {
  return {
    ...state,
    browserTransitions:state.browserTransitions && {slots:state.browserTransitions.slots.map(({url,...slot})=>({
      ...slot,...(editing && url ? {design:readGraphic(url)?.spec} : {})
    }))}
  };
}

export const transitionHelp =
  'Para una transición REAL entre escenas (no un overlay), usa kind browser-transition. ' +
  'Solo está disponible cuando state.browserTransitions contiene slots. Si está vacío indica: en Transiciones de escena pulsa + y añade «Live Agent · Browser». ' +
  'source es el nombre exacto de un slot, o null si hay uno solo o si está seleccionado. scene es cadena vacía. ' +
  'value es JSON serializado {type:"generated",html,css,js,durationMs,cutPercent}. ' +
  'Genera un diseño nuevo con CSS/SVG adaptable al lienzo. Usa animaciones CSS con duración var(--la-duration); Live Agent fija su tiempo por fotograma. ' +
  'Empieza y acaba con el grafismo transparente o fuera de cuadro. Oculta por completo el lienzo alrededor del punto de corte: al 50% mantén el lienzo cubierto aproximadamente del 40% al 60%. ' +
  'Si piden reutilizar una cortinilla, adapta su diseño a este reloj de transición, incluidos los estados inicial, de corte y final. ' +
  'Puedes usar JS para montar el DOM sincronamente. Maneja liveAgentTransitionFrame con event.detail.progress (0 a 1) y event.detail.cut si necesitas movimiento procedural. ' +
  'No uses temporizadores, bucles de animación propios ni animaciones infinitas. Usa 1200 ms y corte al 50% si el usuario no indica otros. ' +
  'Crear el diseño modifica el slot, no ejecuta la transición ni la selecciona automáticamente. Una cortinilla pedida como grafismo sigue siendo kind graphic. ';
