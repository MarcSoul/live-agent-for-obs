import {ui} from './i18n.mjs';
import {inflateRawSync} from 'node:zlib';
import {Script} from 'node:vm';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname,join} from 'node:path';

const origin = 'http://127.0.0.1:47831';
const styles = ['black-note', 'editorial', 'minimal'];
const assetPath = /^\/graphic-assets\/([a-f0-9]{64})\.(png|jpg|webp)$/;
const mime = {png:'image/png',jpg:'image/jpeg',webp:'image/webp'};
const assetDirectory = process.platform === 'darwin'
  ? join(homedir(),'Library','Application Support','Live Agent','graphic-assets')
  : join(process.env.LOCALAPPDATA || homedir(),'LiveAgent','graphic-assets');

const designDirectory = join(dirname(assetDirectory),'graphic-designs');

export async function storePoster(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8*1024*1024) throw new Error(ui('El cartel supera 8 MB.','Poster exceeds 8 MB.'));
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks);
  const ext = data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) ? 'png' :
    data.subarray(0,3).equals(Buffer.from('ffd8ff','hex')) ? 'jpg' :
    data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP' ? 'webp' : undefined;
  if (!ext || req.headers['content-type'] !== mime[ext]) throw new Error(ui('Selecciona un cartel PNG, JPEG o WebP válido.','Select a valid PNG, JPEG or WebP poster.'));
  const key = createHash('sha256').update(data).digest('hex')+'.'+ext;
  await mkdir(assetDirectory,{recursive:true});
  try { await writeFile(join(assetDirectory,key),data,{flag:'wx'}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return origin+'/graphic-assets/'+key;
}

export function posterFile(path) {
  const match = assetPath.exec(path);
  return match ? join(assetDirectory,match[1]+'.'+match[2]) : null;
}

export function attachedPosterFile(url) {
  if (typeof url !== 'string' || !url.startsWith(origin+'/graphic-assets/')) return null;
  return posterFile(url.slice(origin.length));
}

export async function loadPoster(path) {
  const match = assetPath.exec(path);
  if (!match) return null;
  try { return {data:await readFile(posterFile(path)),type:mime[match[2]]}; }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export const posterDataUrl = ({data,type}) => 'data:'+type+';base64,'+data.toString('base64');

export async function embedPosters(spec) {
  const fields = ['html','css','js'];
  const links = new Set(fields.flatMap(field => spec[field].match(
    /http:\/\/127\.0\.0\.1:47831\/graphic-assets\/[a-f0-9]{64}\.(?:png|jpg|webp)\b/g) ?? []));
  const embedded = {...spec};
  let embeddedBytes = 0;
  for (const url of links) {
    const asset = await loadPoster(url.slice(origin.length));
    if (!asset) throw new Error(ui('No se encuentra un cartel usado por este grafismo.','A poster used by this graphic is missing.'));
    const dataUrl = posterDataUrl(asset);
    for (const field of fields) {
      const parts = embedded[field].split(url);
      embeddedBytes += (parts.length - 1) * dataUrl.length;
      if (embeddedBytes > 24 * 1024 * 1024) throw new Error(ui('El grafismo supera el límite de imágenes incrustadas.','This graphic exceeds the embedded image limit.'));
      embedded[field] = parts.join(dataUrl);
    }
  }
  return embedded;
}

const types = ['countdown', 'waiting', 'lower-third', 'custom'];
const number = (value, fallback, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max,value)) : fallback;
const color = (value, fallback) => typeof value === 'string' && /^(#[0-9a-f]{6}([0-9a-f]{2})?|transparent)$/i.test(value) ? value : fallback;

function layers(input) {
  if (!Array.isArray(input) || !input.length || input.length > 32) throw new Error(ui('El diseño libre admite entre 1 y 32 capas.','Freeform designs support 1 to 32 layers.'));
  return input.map(layer => {
    if (!layer || !['text','timer','image','rect','circle','line'].includes(layer.kind)) throw new Error(ui('Tipo de capa no admitido.','Unsupported layer type.'));
    return {
      kind:layer.kind,x:number(layer.x,50,0,100),y:number(layer.y,50,0,100),
      width:number(layer.width,40,.5,100),height:number(layer.height,15,.5,100),
      size:number(layer.size,7,1,35),radius:number(layer.radius,0,0,50),
      rotate:number(layer.rotate,0,-360,360),opacity:number(layer.opacity,1,0,1),
      fill:color(layer.fill,'#ffffff'),stroke:color(layer.stroke,'transparent'),
      motion:['fade','rise','pulse','spin'].includes(layer.motion) ? layer.motion : '',
      text:typeof layer.text === 'string' ? layer.text.slice(0,400) : '',
      align:['left','right'].includes(layer.align) ? layer.align : 'center'
    };
  });
}

export function graphicSpec(raw) {
  const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (input?.type === 'generated') {
    const {html,css='',js=''} = input;
    if (typeof html !== 'string' || !html.trim() || typeof css !== 'string' || typeof js !== 'string' ||
        Buffer.byteLength(html+css+js) > 24000) throw new Error(ui('El recurso generado está vacío o supera 24 KB.','Generated asset is empty or exceeds 24 KB.'));
    try { new Script(js); } catch { throw new Error(ui('El JavaScript generado tiene un error de sintaxis; pide que lo regenere.','Generated JavaScript has a syntax error. Request a new design.')); }
    return {type:'generated',html,css,js};
  }
  if (!input || !types.includes(input.type) || !styles.includes(input.style)) throw new Error(ui('Tipo o estilo de grafismo inválido.','Invalid graphic type or style.'));
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const subtitle = typeof input.subtitle === 'string' ? input.subtitle.trim() : '';
  if ((!['countdown','custom'].includes(input.type) && !title) || title.length > 120 || subtitle.length > 160) throw new Error(ui('El grafismo necesita un título de hasta 120 caracteres y un subtítulo de hasta 160.','Use up to 120 characters for the title and 160 for the subtitle.'));
  const seconds = ['countdown','custom'].includes(input.type) ? input.seconds ?? 120 : 0;
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600) throw new Error(ui('La cuenta atrás admite entre 0 y 3600 segundos.','Countdown must be between 0 and 3600 seconds.'));
  let poster = '';
  if (input.poster) {
    const url = new URL(input.poster);
    if ((url.protocol !== 'https:' && !(url.origin === origin && assetPath.test(url.pathname) && !url.search && !url.hash)) || url.username || url.password || url.href.length > 1500)
      throw new Error(ui('Adjunta el cartel o usa una URL HTTPS pública de imagen.','Attach a poster or use a public HTTPS image URL.'));
    poster = url.href;
  }
  return {type:input.type,style:input.style,title,subtitle,seconds,poster,
    ...(input.type === 'custom' ? {layers:layers(input.layers),background:color(input.background,'transparent')} : {}),
    clock:input.type === 'countdown' && input.clock === true,
    transparent:input.transparent === true, fadeOut:input.fadeOut === true,
    emphasis:input.emphasis === 'timer' ? 'timer' : 'balanced',
    side:input.side === 'right' ? 'right' : 'left'};
}

function storeDesign(spec) {
  const design = JSON.stringify(spec);
  const id = createHash('sha256').update(design).digest('hex');
  const path = join(designDirectory,id+'.json');
  const temporary = path+'.'+randomUUID();
  mkdirSync(designDirectory,{recursive:true});
  try {
    writeFileSync(temporary,design,{flag:'wx',mode:0o600});
    renameSync(temporary,path);
  } finally { rmSync(temporary,{force:true}); }
  return 'id.'+id;
}

const decode = data => {
  if (typeof data !== 'string' || data.length > 40000) throw new Error(ui('Recurso inválido.','Invalid asset.'));
  if (/^id\.[a-f0-9]{64}$/.test(data))
    return graphicSpec(JSON.parse(readFileSync(join(designDirectory,data.slice(3)+'.json'),'utf8')));
  const bytes = data.startsWith('z.')
    ? inflateRawSync(Buffer.from(data.slice(2),'base64url'),{maxOutputLength:160000})
    : Buffer.from(data,'base64url');
  return graphicSpec(JSON.parse(bytes.toString('utf8')));
};
export function readGraphic(value) {
  try {
    const url = new URL(value);
    if (url.origin !== origin || url.pathname !== '/graphic') return null;
    const spec = decode(url.searchParams.get('g'));
    let previous = null;
    if (url.searchParams.has('p')) {
      try { previous = decode(url.searchParams.get('p')); } catch {}
    }
    return {spec,previous};
  } catch { return null; }
}

export function graphicUrl(spec, previous) {
  const url = new URL('/graphic', origin);
  url.searchParams.set('g',storeDesign(spec));
  if (previous) url.searchParams.set('p',storeDesign(previous));
  return url.href;
}
