import {ui} from './i18n.mjs';
import {mkdirSync,readdirSync,readFileSync,writeFileSync,renameSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const root=join(process.platform==='darwin'?join(homedir(),'Library','Application Support'):process.env.LOCALAPPDATA||homedir(),'LiveAgent','agent');
const key=s=>createHash('sha256').update(s).digest('hex');
const cache=new Map();
function read(path) {
  try {
    const s=statSync(path,{bigint:true});
    const stamp=[s.mtimeNs,s.ino,s.size].join('/');
    if(cache.get(path)?.stamp===stamp) return cache.get(path).data;
    if(s.size>2_000_000n) throw Error(ui('Archivo del agente demasiado grande.','Agent file too large.'));
    const data=readFileSync(path,'utf8');
    if(cache.size>=64) cache.delete(cache.keys().next().value);
    cache.set(path,{stamp,data});
    return data;
  } catch(e) {if(e.code==='ENOENT') return ''; throw e;}
}
function save(path,data) {
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  const tmp=path+'.'+randomUUID();
  writeFileSync(tmp,data,{mode:0o600,flag:'wx'});
  renameSync(tmp,path);
  cache.delete(path);
}
export function workspace(account,collection,profile,base=root) {
  if(!account||!collection) throw Error(ui('Conecta una cuenta y selecciona una colección de OBS.','Connect an account and choose an OBS scene collection.'));
  const user=join(base,key(account)), project=join(user,key(collection));
  const memoryPath=scope=>scope==='usuario'?join(user,'USER.md'):join(project,'MEMORY.md');
  const turns=join(project,'conversation.json');
  const jobs=join(project,'schedule-'+key(profile||'')+'.json');
  const list=file=>JSON.parse(read(file)||'[]');
  return {
    memory:()=>({usuario:read(memoryPath('usuario')).slice(0,4000),coleccion:read(memoryPath('coleccion')).slice(0,4000)}),
    note(scope,value,replace=false) {
      if(!['usuario','coleccion'].includes(scope)) throw Error(ui('Ámbito de memoria inválido.','Invalid memory scope.'));
      const path=memoryPath(scope), prior=read(path);
      if(!replace && prior.split('\n').includes('- '+value)) return;
      const next=replace?value:[prior.trimEnd(),'- '+value].filter(Boolean).join('\n');
      if(next.length>4000) throw Error(ui('Memoria llena. Edita las notas con /memoria.','Memory full. Edit notes with /memory.'));
      save(path,next);
    },
    history:()=>list(turns),
    record(prompt,result){
      const recent=list(turns);
      recent.push({prompt:prompt.slice(0,700),result:result.slice(0,1200)});
      save(turns,JSON.stringify(recent.slice(-8)));
    },
    jobs:()=>list(jobs),
    changeJobs(fn){const items=list(jobs);fn(items);save(jobs,JSON.stringify(items));}
  };
}

export function localStamp(date) {
  const pad=x=>String(x).padStart(2,'0');
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+' '+pad(date.getHours())+':'+pad(date.getMinutes());
}
export function register(work,when,steps,description,now=new Date()) {
  // A local calendar minute, daily time, or ISO weekdays (1 = Monday).
  const match=/^(\d{4}-\d{2}-\d{2}|diario|[1-7](?:,[1-7])*) ([01]\d|2[0-3]):([0-5]\d)$/.exec(when);
  if(!match||!steps.length) throw Error(ui('Horario inválido. Ejemplos: diario 20:30, 1,3,5 19:00 o 2027-01-15 18:00.','Invalid schedule. Examples: daily 20:30, 1,3,5 19:00 or 2027-01-15 18:00.'));
  if(match[1].includes('-')){
    const target=new Date(when.replace(' ','T')+':00');
    if(!Number.isFinite(+target)||localStamp(target)!==when||when<=localStamp(now)) throw Error(ui('Indica una fecha y hora local válida y futura.','Enter a valid future date and time in local time.'));
  }
  const job={id:randomUUID().slice(0,8),when,description:description.slice(0,360),steps,last:'',status:'Pendiente'};
  work.changeJobs(items=>{
    if(items.length>=48 || JSON.stringify([...items,job]).length>400000) throw Error(ui('Agenda llena. Elimina tareas anteriores.','Schedule full. Delete old tasks.'));
    items.push(job);
  });
  return job;
}
function due(job,stamp,weekday){
  const [day,hour]=job.when.split(' '),[date,time]=stamp.split(' ');
  return hour===time && job.last<stamp && (day===date || day==='diario' || day.split(',').includes(String(weekday)));
}
export function hasDue(account,now,base=root){
  const dir=join(base,key(account)), stamp=localStamp(now), weekday=now.getDay()||7;
  try {
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name))continue;
      const project=join(dir,entry.name);
      for(const file of readdirSync(project)){
        if(/^schedule-[a-f0-9]{64}\.json$/.test(file) && JSON.parse(read(join(project,file))).some(j=>due(j,stamp,weekday)))return true;
      }
    }
  } catch(e){if(e.code!=='ENOENT')throw e;}
  return false;
}
export async function tick(work,now,run){
  const stamp=localStamp(now);
  for(const candidate of work.jobs()){
    if(!due(candidate,stamp,now.getDay()||7))continue;
    let claimed;
    work.changeJobs(items=>{
      const job=items.find(i=>i.id===candidate.id);
      if(job && job.last<stamp){job.last=stamp;job.status='Iniciada';claimed=job;}
    });
    if(!claimed) continue;
    let status;
    try{status=await run(claimed);}catch(e){status='Incidencia: '+e.message;}
    work.changeJobs(items=>{const job=items.find(i=>i.id===claimed.id);if(job)job.status=status.slice(0,500);});
  }
}

export const releaseURL='https://github.com/MarcSoul/live-agent-for-obs/releases';
export function newer(tag,current='2.0.0'){
  const parse=v=>/^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  const a=parse(tag),b=parse(current);
  if(!a||!b)return false;
  const i=a.findIndex((n,i)=>n!==b[i]);
  return i>=0 && a[i]>b[i];
}
export async function checkRelease(get=fetch){
  const response=await get('https://api.github.com/repos/MarcSoul/live-agent-for-obs/releases/latest',{signal:AbortSignal.timeout(6000),headers:{Accept:'application/vnd.github+json','User-Agent':'Live-Agent-for-OBS'}});
  if(!response.ok)return '';
  const r=await response.json();
  return !r.draft&&!r.prerelease&&newer(r.tag_name)?r.tag_name:'';
}

export function youtubeVideo(value){
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.port||url.username||url.password)return '';
    const id=url.hostname==='youtu.be'?url.pathname.slice(1):
      ['www.youtube.com','youtube.com','m.youtube.com'].includes(url.hostname)&&url.pathname==='/watch'?url.searchParams.get('v'):'';
    return /^[\w-]{11}$/.test(id||'')?'https://www.youtube.com/watch?v='+id:'';
  }catch{return '';}
}
let tutorialRequest,nextTutorialCheck=0;
export async function tutorial(get=fetch,base=root){
  const path=join(base,'tutorial.json');
  function fallback(){
    try{const prior=youtubeVideo(JSON.parse(read(path)).url);if(prior)return prior;}catch{}
    return youtubeVideo(JSON.parse(readFileSync(new URL('./public/tutorial.json',import.meta.url),'utf8')).url);
  }
  if(Date.now()<nextTutorialCheck)return fallback();
  if(!tutorialRequest)tutorialRequest=(async()=>{
    try{
      const response=await get('https://raw.githubusercontent.com/MarcSoul/live-agent-for-obs/main/public/tutorial.json',{signal:AbortSignal.timeout(3500),redirect:'error'});
      if(!response.ok)throw Error();
      const url=youtubeVideo((await response.json()).url);
      if(!url)throw Error();
      save(path,JSON.stringify({url}));nextTutorialCheck=Date.now()+3600000;
      return url;
    }catch{nextTutorialCheck=Date.now()+60000;return fallback();}
  })().finally(()=>{tutorialRequest=undefined;});
  return tutorialRequest;
}
