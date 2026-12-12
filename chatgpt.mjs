import {ui} from './i18n.mjs';
import { createHash, randomBytes, randomUUID, createPublicKey, verify } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const origin = 'http://127.0.0.1:47831';
const redirect = origin + '/oauth/callback';
const permission = 'chatgpt.tokens.use.direct';
const random = () => randomBytes(32).toString('base64url');
let attempt, session, refreshing, loginError, model;
let reasoning = 'default';
const levels = ['default','none','minimal','low','medium','high','xhigh'];

const macOS = process.platform === 'darwin';
const sessionDir = macOS ? join(homedir(), 'Library', 'Application Support', 'Live Agent') : process.platform === 'win32' && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA,'LiveAgent') : null;
const sessionPath = sessionDir && join(sessionDir,'session.dpapi');

function dpapi(value, decrypt = false) {
  const method = decrypt ? 'Unprotect' : 'Protect';
  const script = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::"+method+"($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))";
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    let output='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>output+=chunk);
    child.on('error',reject);
    child.stdin.on('error',reject);
    child.on('close',code=>code===0 && output ? resolve(output) : reject(new Error(ui('Windows no pudo proteger o recuperar la sesión.','Windows could not protect or retrieve the session.'))));
    child.stdin.end(value);
  });
}

function keychain(operation, value) {
  return new Promise((resolve,reject)=>{
    const helper = join(dirname(process.execPath), 'live-agent-keychain');
    const child = spawn(helper,[operation],{stdio:[value ? 'pipe' : 'ignore','pipe','ignore']});
    let output='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>output+=chunk);
    child.once('error',reject);
    child.once('close',code=>{
      if (code === 0) resolve(output);
      else if (code === 2 && operation === 'read') resolve('');
      else reject(new Error(ui('El llavero de macOS no está disponible.','macOS Keychain is unavailable.')));
    });
    if (value) {
      child.stdin.on('error',reject);
      child.stdin.end(value);
    }
  });
}

let writes=Promise.resolve();
function persist(active) {
  if (!sessionPath) return Promise.resolve();
  const value=active && Buffer.from(JSON.stringify(active)).toString('base64');
  const task=writes.then(async()=>{
    if (macOS) return keychain(value ? 'write' : 'delete',value);
    if (!value) return rm(sessionPath,{force:true});
    const encrypted=await dpapi(value);
    await mkdir(sessionDir,{recursive:true});
    const temp=sessionPath+'.'+randomUUID();
    try { await writeFile(temp,encrypted); await rename(temp,sessionPath); }
    finally { await rm(temp,{force:true}); }
  });
  writes=task.catch(()=>{});
  return task;
}

if (sessionPath) {
  try {
    const encoded = macOS ? await keychain('read') : await dpapi(await readFile(sessionPath,'utf8'),true);
    const saved = encoded && JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));
    if (saved?.token?.refresh_token && saved.client) session=saved;
  } catch (error) {
    if (error.code !== 'ENOENT') loginError=ui('No se pudo recuperar la sesión guardada. Conecta ChatGPT de nuevo.','Could not retrieve the saved session. Reconnect ChatGPT.');
  }
}

async function hostId() {
  if (!sessionDir) throw new Error(ui('No se encuentra la carpeta de configuración de Live Agent.','Live Agent settings folder not found.'));
  const folder = sessionDir;
  await mkdir(folder, {recursive:true});
  const path = join(folder,'host-id');
  try { return await readFile(path,'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const id = 'urn:uuid:' + randomUUID();
    try { await writeFile(path,id,{flag:'wx'}); return id; }
    catch (writeError) { if (writeError.code !== 'EEXIST') throw writeError; return readFile(path,'utf8'); }
  }
}

export function memoryIdentity() {
  const part=session?.token?.id_token?.split('.')[1];
  if(part) { const claims=JSON.parse(Buffer.from(part,'base64url')); if(claims.sub) return claims.sub; }
  return session?.account && !['Cuenta ChatGPT','ChatGPT account'].includes(session.account) ? session.account : null;
}

export function status() {
  return {connected: Boolean(session), account:session?.account, pending:Boolean(attempt && attempt.expires > Date.now()), error:loginError};
}

export async function begin() {
  if (session) throw new Error(ui('Desconecta primero la cuenta actual.','Disconnect the current account first.'));
  const host = await hostId();
  const state = random(), nonce = random(), verifier = random();
  attempt = {state,nonce,verifier,expires:Date.now()+300000};
  loginError = undefined;
  const url = new URL(issuer+'/api/accounts/authorize');
  url.search = new URLSearchParams({client_id:'dynamic_agent_client',agent_name_hint:'Live Agent',
    ext_agent_host_id:host,redirect_uri:redirect,response_type:'code',scope:'openid profile email offline_access resource.invoke '+permission,
    resource,state,nonce,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  await new Promise((resolve,reject) => {
    const child = macOS
      ? spawn('/usr/bin/open',[url.href],{stdio:'ignore'})
      : spawn('rundll32.exe',['url.dll,FileProtocolHandler',url.href],{windowsHide:true,stdio:'ignore'});
    child.once('error',reject);
    child.once('exit',code => code === 0 ? resolve() : reject(new Error(ui('No se pudo abrir el navegador predeterminado.','Could not open your default browser.'))));
  });
  return status();
}

async function request(url, options = {}) {
  const signal = options.signal ?? AbortSignal.timeout(30000);
  let response;
  try { response = await fetch(url,{...options,signal,redirect:'error'}); }
  catch (error) { if (signal.aborted) throw signal.reason; throw error; }
  if (!response.ok) throw new Error(ui('ChatGPT devolvió HTTP ','ChatGPT returned HTTP ')+response.status+ui('. Comprueba la sesión y la disponibilidad del modelo o nivel de razonamiento.','. Check your session and model or reasoning level availability.'));
  return response;
}

async function grant(fields) {
  return (await request(issuer+'/api/accounts/oauth/token',{method:'POST',body:new URLSearchParams({...fields,resource})})).json();
}

async function identity(token, client, nonce) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error(ui('Token de identidad inválido.','Invalid identity token.'));
  const [header, claims, signature] = parts;
  const h = JSON.parse(Buffer.from(header,'base64url'));
  const p = JSON.parse(Buffer.from(claims,'base64url'));
  const metadata = await (await request(issuer+'/.well-known/openid-configuration')).json();
  const jwks = new URL(metadata.jwks_uri);
  if (jwks.origin !== issuer || h.alg !== 'RS256') throw new Error(ui('Firma de identidad no admitida.','Unsupported identity signature.'));
  const {keys} = await (await request(jwks)).json();
  const jwk = keys.find(key => key.kid === h.kid && key.kty === 'RSA');
  const audiences = Array.isArray(p.aud) ? p.aud : [p.aud];
  if (!jwk || !verify('RSA-SHA256',Buffer.from(header+'.'+claims),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(signature,'base64url')) ||
      p.iss !== issuer || !audiences.includes(client) || (audiences.length > 1 && p.azp !== client) ||
      !(p.exp > Date.now()/1000) || p.nonce !== nonce || !p.sub) throw new Error(ui('No se pudo verificar la identidad de ChatGPT.','Could not verify ChatGPT identity.'));
  return p.email ?? ui('Cuenta ChatGPT','ChatGPT account');
}

export async function callback(query) {
  const pending = attempt;
  if (!pending || pending.expires < Date.now() || query.get('state') !== pending.state) return false;
  try {
    const client = query.get('client_id'), code = query.get('code');
    if (query.has('error') || !client || client === 'dynamic_agent_client' || !code) throw new Error(ui('Autorización cancelada o incompleta.','Authorization cancelled or incomplete.'));
    // Consume state before doing network I/O.
    pending.state = undefined;
    const token = await grant({grant_type:'authorization_code',client_id:client,code,code_verifier:pending.verifier,redirect_uri:redirect});
    if (!token.scope?.split(/\s+/).includes(permission) || !token.access_token) throw new Error(ui('La cuenta no autorizó el uso de su plan.','Your account did not authorize plan access.'));
    const account = await identity(token.id_token,client,pending.nonce);
    if (attempt !== pending) return false;
    session = {client,account,token,expires:Date.now()+1000*token.expires_in};
    await persist(session).catch(()=>{loginError=ui('Cuenta conectada, pero no se pudo guardar la sesión.','Account connected, but the session could not be saved.');});
    return true;
  } catch (error) { if (attempt === pending) loginError = error.message; return false; }
  finally { if (attempt === pending) attempt = undefined; }
}

export async function disconnect() {
  const previous = session;
  session = attempt = undefined;
  await persist(null);
  model = undefined;
  reasoning = 'default';
  if (!previous?.token.refresh_token) return;
  const metadata = await (await request(issuer+'/.well-known/openid-configuration')).json();
  const endpoint = new URL(metadata.revocation_endpoint);
  if (endpoint.origin !== issuer) throw new Error(ui('Sesión local cerrada. Revisa el acceso en la configuración de ChatGPT.','Signed out locally. Review access in ChatGPT settings.'));
  await request(endpoint,{method:'POST',body:new URLSearchParams({token:previous.token.refresh_token,token_type_hint:'refresh_token',client_id:previous.client})});
}

async function access() {
  const active = session;
  if (!active) throw new Error(ui('Conecta tu cuenta de ChatGPT desde el panel.','Connect your ChatGPT account in the panel.'));
  if (active.expires > Date.now()+30000) return active.token.access_token;
  if (!refreshing) refreshing = grant({grant_type:'refresh_token',client_id:active.client,refresh_token:active.token.refresh_token})
    .then(async token => {
      if (session !== active || !token.access_token || (token.scope && !token.scope.split(/\s+/).includes(permission))) throw new Error(ui('Vuelve a conectar ChatGPT.','Reconnect ChatGPT.'));
      active.token = {...active.token,...token};
      active.expires = Date.now()+1000*token.expires_in;
      await persist(active).catch(()=>{loginError=ui('No se pudo guardar la sesión renovada.','Could not save the renewed session.');});
      return token.access_token;
    }).finally(() => { refreshing = undefined; });
  return refreshing;
}

async function models() {
  const result = await (await request(resource+'/models',{headers:{Authorization:'Bearer '+await access()}})).json();
  return (result.models ?? []).filter(item => item.visibility === 'list' && item.slug);
}

export async function preferences(changes = {}) {
  let catalog = [];
  let catalogError;
  if (changes.reasoning !== undefined && !levels.includes(changes.reasoning))
    throw new Error(ui('Nivel de razonamiento inválido.','Invalid reasoning level.'));
  try {
    catalog = await models();
    if (!catalog.length) catalogError = ui('La cuenta no devolvió modelos disponibles.','Your account returned no available models.');
  } catch (error) {
    catalogError = error.message;
  }
  if (changes.model !== undefined) {
    if (!catalog.some(item => item.slug === changes.model))
      return {model,reasoning,levels,models:catalog.map(modelInfo),
        catalogError:catalogError || ui('El modelo elegido no está disponible.','Selected model unavailable.')};
    model = changes.model;
  }
  if (catalog.length && !catalog.some(item => item.slug === model)) model = catalog[0].slug;
  if (changes.reasoning !== undefined) reasoning = changes.reasoning;
  return {model,reasoning,levels,models:catalog.map(modelInfo),catalogError};
}

const modelInfo = ({slug,display_name}) => ({slug,label:display_name || slug});

export async function command(text) {
  const [name, value, extra] = text.trim().split(/\s+/);
  if (extra) throw new Error(ui('Usa un solo argumento para el comando.','Use only one command argument.'));
  if (name === '/model') {
    const catalog = await models();
    if (!catalog.length) throw new Error(ui('La cuenta no devolvió modelos disponibles.','Your account returned no available models.'));
    if (value && !catalog.some(item => item.slug === value)) throw new Error(ui('Modelo no disponible. Escribe /model para ver los identificadores.','Model unavailable. Type /model to see model IDs.'));
    if (value) model = value;
    model ??= catalog[0].slug;
    return value ? ui('Modelo activo: ','Active model: ')+model : ui('Modelo activo: ','Active model: ')+model+'\n'+catalog.map(item => item.slug+' · '+item.display_name).join('\n');
  }
  if (name === '/reasoning') {
    if (value && !levels.includes(value)) throw new Error(ui('Nivel inválido. Escribe /reasoning para ver las opciones.','Invalid level. Type /reasoning for options.'));
    if (value) reasoning = value;
    return ui('Razonamiento: ','Reasoning: ')+reasoning+ui('\nOpciones según el modelo: ','\nOptions by model: ')+levels.join(', ');
  }
  throw new Error(ui('Comandos disponibles: /modelo, /razonamiento, /memoria, /agenda, /programar y /ayuda.','Available commands: /model, /reasoning, /memory, /tasks, /schedule, /help.'));
}

export async function inference(input, instructions, format) {
  if (!model) await command('/model');
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error(ui('ChatGPT agotó los 3 minutos de generación. No se generó un plan completo.','ChatGPT reached the 3-minute generation limit. No complete plan was generated.'))),180000);
  try { return await streamInference(input,instructions,format,deadline.signal); }
  finally { clearTimeout(timer); }
}

async function streamInference(input,instructions,format,signal) {
  const response = await request(resource+'/responses',{method:'POST',signal,
    headers:{Authorization:'Bearer '+await access(),'Content-Type':'application/json'},
    body:JSON.stringify({model,store:false,stream:true,input,instructions,text:{format},
      ...(reasoning === 'default' ? {} : {reasoning:{effort:reasoning}})})});
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      buffer += value;
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop();
      for (const raw of events) {
        const data = raw.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
        if (!data || data === '[DONE]') continue;
        const event = JSON.parse(data);
        if (event.type === 'response.completed') return event.response;
        if (['error','response.failed','response.incomplete'].includes(event.type)) throw new Error(ui('ChatGPT no completó la respuesta.','ChatGPT did not complete the response.'));
      }
    }
  } catch (error) { if (signal.aborted) throw signal.reason; throw error; }
  finally { await reader.cancel().catch(()=>{}); }
  throw new Error(ui('La conexión se cerró antes de recibir la respuesta.','Connection closed before receiving a response.'));
}
