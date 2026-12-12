import {template,ui} from './i18n.mjs';
import qrcode from './qrcode.mjs';
import {createServer} from 'node:https';
import {networkInterfaces,tmpdir} from 'node:os';
import {randomBytes,timingSafeEqual,X509Certificate} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';

const run = promisify(execFile);
const local = 'http://127.0.0.1:47831';
const page = await readFile(new URL('./public/mobile.html',import.meta.url));
let opening=false, active, generation=0;
export const addresses = () => Object.values(networkInterfaces()).flat().filter(i=>i.family==='IPv4' && !i.internal &&
 /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)).map(i=>i.address);

async function certificate(ip) {
  if(process.platform==='darwin'){
    const dir=await mkdtemp(join(tmpdir(),'live-agent-tls-'));
    try {
      const cfg=join(dir,'openssl.cnf'),certFile=join(dir,'cert.pem'),keyFile=join(dir,'key.pem');
      await writeFile(cfg,`[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=Live Agent LAN\n[ext]\nsubjectAltName=IP:${ip}\nextendedKeyUsage=serverAuth\n`);
      await run('/usr/bin/openssl',['req','-new','-x509','-nodes','-newkey','rsa:2048','-sha256','-days','1','-config',cfg,'-keyout',keyFile,'-out',certFile],{timeout:45000});
      const [cert,key]=await Promise.all([readFile(certFile),readFile(keyFile)]);
      return {cert,key,fingerprint:new X509Certificate(cert).fingerprint256};
    } finally {await rm(dir,{recursive:true,force:true});}
  }
  const pass=randomBytes(32).toString('hex');
  const script=`$ErrorActionPreference='Stop'
$c=New-SelfSignedCertificate -Subject 'CN=Live Agent LAN' -CertStoreLocation Cert:\\CurrentUser\\My -KeyExportPolicy Exportable -NotAfter (Get-Date).AddDays(1) -TextExtension @('2.5.29.17={text}IPAddress=${ip}','2.5.29.37={text}1.3.6.1.5.5.7.3.1')
try {
[Console]::WriteLine([Convert]::ToBase64String($c.Export('Pfx',$env:LA_CERT_PASS)))
[Console]::WriteLine([Convert]::ToBase64String($c.RawData))
} finally { Remove-Item -LiteralPath ('Cert:\\CurrentUser\\My\\'+$c.Thumbprint) -DeleteKey }`;
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
    env:{...process.env,LA_CERT_PASS:pass},windowsHide:true,timeout:45000});
  const [pfx,der]=stdout.trim().split(/\s+/);
  return {pfx:Buffer.from(pfx,'base64'),passphrase:pass,fingerprint:new X509Certificate(Buffer.from(der,'base64')).fingerprint256};
}

async function body(req,limit) {
  const parts=[]; let bytes=0;
  for await (const part of req) {
    bytes+=part.length;
    if(bytes>limit) throw Error(ui('Orden demasiado larga.','Command too long.'));
    parts.push(part);
  }
  return Buffer.concat(parts);
}
async function transcribe(pcm) {
  if(pcm.length<3200 || pcm.length%2) throw Error(ui('Audio insuficiente.','Not enough audio.'));
  const folder=await mkdtemp(join(tmpdir(),'live-agent-'));
  try {
    const wav=Buffer.alloc(44);
    wav.write('RIFF'); wav.writeUInt32LE(36+pcm.length,4); wav.write('WAVEfmt ',8);
    wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
    wav.writeUInt32LE(16000,24); wav.writeUInt32LE(32000,28); wav.writeUInt16LE(2,32);
    wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(pcm.length,40);
    const file=join(folder,'command.wav'), result=join(folder,'result');
    await writeFile(file,Buffer.concat([wav,pcm]));
    await run(join(dirname(process.execPath),process.platform==='darwin'?'whisper-cli':'whisper-cli.exe'),['-m',join(process.platform==='darwin'?join(dirname(dirname(process.execPath)),'Resources','live-agent'):dirname(dirname(process.execPath)),'voice','ggml-base-q5_1.bin'),'-f',file,'-l','auto','-ng','-otxt','-of',result],{timeout:90000,windowsHide:true});
    return (await readFile(result+'.txt','utf8')).replace(/\[[^\]]*\]|\([^)]*\)/g,'').trim();
  } finally { await rm(folder,{recursive:true,force:true}); }
}
export const remoteInfo=()=>active?.info ?? {};
export function stopRemote() {
  generation++;
  const session=active; active=undefined;
  session?.server.close(); session?.server.closeAllConnections();
}
export async function startRemote(ip,password) {
  if(opening || active) throw Error(ui('Ya hay un mando activo o iniciándose.','A remote is already active or starting.'));
  if(!['win32','darwin'].includes(process.platform) || !addresses().includes(ip)) throw Error(ui('Selecciona una dirección LAN de este equipo.','Select a LAN address on this computer.'));
  opening=true;
  try {
    const id=generation;
    const tls=await certificate(ip);
    if(id!==generation) throw Error(ui('Activación cancelada.','Activation cancelled.'));
    return await listenRemote(ip,password,tls);
  } finally {opening=false;}
}

export async function listenRemote(ip,password,tls) {
    const id=generation;
    const token=randomBytes(12).toString('base64url'), url='https://'+ip+':47832';
    const session={busy:false};
    const endpoint=async (route,input)=>{
      const response=await fetch(local+route,{method:'POST',headers:{origin:local,'content-type':'application/json'},body:JSON.stringify({...input,password})});
      const data=await response.json();
      if(!response.ok) throw Error(data.error||ui('Error de Live Agent','Live Agent error'));
      return data;
    };
    const server=createServer({cert:tls.cert,key:tls.key,pfx:tls.pfx,passphrase:tls.passphrase,minVersion:'TLSv1.2'},async(req,res)=>{
      res.setHeader('Cache-Control','no-store'); res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Referrer-Policy','no-referrer');
      if(req.headers.host!==ip+':47832') return res.writeHead(403).end();
      if(req.method==='GET' && req.url==='/') return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(template(page));
      const auth=Buffer.from(req.headers.authorization||''), expected=Buffer.from('Bearer '+token);
      if(req.method!=='POST'||req.url!=='/command'||req.headers.origin!==url||auth.length!==expected.length||!timingSafeEqual(auth,expected))
        return res.writeHead(403).end(ui('Código o dirección incorrectos.','Incorrect code or address.'));
      if(session.busy) return res.writeHead(409).end(ui('Hay una orden en curso.','A command is in progress.'));
      session.busy=true;
      try {
        const spoken=req.headers['content-type']==='application/octet-stream';
        const bytes=await body(req,spoken?16000*2*30:8192);
        const prompt=spoken?await transcribe(bytes):bytes.toString('utf8').trim();
        if(!prompt || prompt.length>2000 || prompt.startsWith('/')) throw Error(ui('Indica una orden de hasta 2000 caracteres.','Enter a command of up to 2000 characters.'));
        if(active!==session) throw Error(ui('Mando desconectado.','Remote disconnected.'));
        const plan=await endpoint('/plan',{prompt,spoken,inspectPreview:'auto'});
        if(active!==session) throw Error(ui('Mando desconectado.','Remote disconnected.'));
        const result=plan.id?await endpoint('/apply',{id:plan.id}):plan;
        res.end((spoken?prompt+'\n':'')+result.message);
      } catch(error) {res.writeHead(400).end(error.message);}
      finally {session.busy=false;}
    });
    server.requestTimeout=35000;
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(47832,ip,ok);});
    if(id!==generation){server.close();throw Error(ui('Activación cancelada.','Activation cancelled.'));}
    const link=url+"/#"+token;
    const qr=qrcode(0,'M');
    qr.addData(link,'Byte');
    qr.make();
    const rows=Array.from({length:qr.getModuleCount()},(_,y)=>
      Array.from({length:qr.getModuleCount()},(_,x)=>qr.isDark(y,x)?'1':'0').join(''));
    active=Object.assign(session,{server,info:{link,qr:rows,fingerprint:tls.fingerprint}});
    return {url,token,...active.info};
}
