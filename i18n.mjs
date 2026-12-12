import {AsyncLocalStorage} from 'node:async_hooks';

const language = new AsyncLocalStorage();
const defaultLanguage = process.argv.includes('--lang=en') ? 'en' : 'es';
export const ui = (es,en) => (language.getStore() ?? defaultLanguage) === 'en' ? en : es;
export const localized = (lang,fn) => language.run(lang,fn);

const aliases = new Map(Object.entries({
  tasks:'agenda', schedule:'programar', memory:'memoria', help:'ayuda',
  modelo:'model', razonamiento:'reasoning', agenda:'agenda', programar:'programar',
  memoria:'memoria', ayuda:'ayuda', model:'model', reasoning:'reasoning'
}));
const levels = new Map(Object.entries({predeterminado:'default',ninguno:'none',mínimo:'minimal',minimo:'minimal',bajo:'low',medio:'medium',alto:'high',máximo:'xhigh',maximo:'xhigh'}));

export function commandInfo(text) {
  const match = /^\/(\S+)([\s\S]*)$/.exec(text.trim());
  if (!match) return {text};
  const key = match[1].toLowerCase();
  const name = aliases.get(key);
  if (!name) return {text};
  let args = match[2].replace(/^\s+/,' ');
  const lang = ['tasks','schedule','memory','help'].includes(key) ? 'en' :
    ['model','reasoning'].includes(key) ? undefined : 'es';
  if(name==='agenda') args=args.replace(/^ (delete|remove|borrar)\s+/i,' borrar ');
  if(name==='memoria') args=args.replace(/^ user\b/i,' usuario').replace(/^ (collection|colección)\b/i,' coleccion');
  if(name==='programar') args=args.replace(/^ daily\b/i,' diario');
  if(name==='reasoning') args=args.replace(/^ (\S+)$/,(_,v)=>' '+(levels.get(v.toLowerCase())??v));
  return {text:'/'+name+args,lang};
}
export const showTime = when => when.replace(/^diario /,ui('diario ','daily '));
export function showStatus(status) {
  if(status==='Pendiente') return ui(status,'Pending');
  if(status==='Iniciada') return ui(status,'Started');
  return status.replace(/^Incidencia: /,ui('Incidencia: ','Issue: '))
    .replace(/^(\d+) (pasos aceptados por OBS|steps accepted by OBS)\.$/,ui('$1 pasos aceptados por OBS.','$1 steps accepted by OBS.'));
}

// Translate only bundled templates, before any user data is inserted.
const labels = [
  ['lang="es"','lang="en"'],
  ['Live Agent · Grafismo','Live Agent · Graphic'],
  ['aria-label="Orden"','aria-label="Command"'],
  ['Escribe una orden…','Enter a command…'],
  ['>Enviar<','>Send<'],
  ['Mantener para hablar','Hold to talk'],
  ['Abre el enlace de la configuración de Live Agent en OBS.','Open the link from Live Agent settings in OBS.'],
  ['Procesando…','Processing…'],
  ['Grabación cancelada.','Recording cancelled.'],
  ['Escuchando… suelta para enviar.','Listening… release to send.'],
  ['Micrófono:','Microphone:'],
  ['Contraseña WebSocket de OBS','OBS WebSocket password'],
  ['Leer escenas','Read scenes'],
  ['Orden o consulta','Command or question'],
  ['Pon la escena Entrevista en previo','Show the Interview scene in Preview'],
  ['Cartel opcional','Optional poster'],
  ['Consultar','Ask'],
  ['Revisar previo con imagen','Review preview screenshot'],
  ['Visión automática del previo','Automatic preview vision'],
  ['Si la activas, se envían capturas del previo a ChatGPT al consultar y después de aplicar cambios. Requiere Modo Estudio y un modelo con visión.','Sends preview screenshots to ChatGPT when you ask and after changes. Requires Studio Mode and a vision model.'],
  ['Aplicar propuesta','Apply proposal'],
  ['Vista previa del grafismo','Graphic preview'],
  ['Consultando…','Working…'],
  ['El cartel supera 8 MB.','Poster exceeds 8 MB.'],
  ['Revisando el resultado en previo…','Checking the result in Preview…'],
  ['Revisa el resultado de los cambios que acabo de aplicar. Señala problemas visibles y propón correcciones solo si hacen falta.','Check the changes I just applied. Point out visible problems and suggest fixes only if needed.'],
  ['Revisión del previo:','Preview review:'],
  ['Revisión visual:','Visual review:'],
  ['Tú:','You:'],
  ['Captura revisada:','Screenshot reviewed:'],
  ['Escenas leídas.','Scenes loaded.'],
  ['Revisa el grafismo del previo. Señala solapes, recortes y problemas de lectura y propón correcciones posibles.','Review the graphic in Preview. Identify overlaps, clipping and readability issues and suggest fixes.']
];
export function template(source) {
  let html=source.toString();
  if(ui(false,true)) for(const [es,en] of labels) html=html.replaceAll(es,en);
  return html;
}
