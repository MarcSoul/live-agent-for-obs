import {mock} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=await mkdtemp(join(tmpdir(),'live-agent-integration-'));
process.env.LOCALAPPDATA=dir;
const state={collection:'Ensayo',control:{profile:'Principal'},studio:true,program:'Aire',preview:'Aire',inputs:[],scenes:[],canvas:{width:3840,height:2160}};
const obs={close(){},async request(name,args){
  if(name==='CreateScene'){state.scenes.push({sceneName:args.sceneName,items:[]});return {};}
  if(name==='GetSceneList')return {scenes:state.scenes};
  if(name==='SetCurrentPreviewScene'){state.preview=args.sceneName;return {};}
  if(name==='GetCurrentPreviewScene')return {currentPreviewSceneName:state.preview};
  throw Error(name);
}};
const outputs=[], requests=[];
mock.module('../obs.mjs',{namedExports:{connect:async()=>obs,inventory:async()=>structuredClone(state)}});
mock.module('../chatgpt.mjs',{namedExports:{memoryIdentity:()=>'account',inference:async input=>{
  requests.push(input);return {status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(outputs.shift())}]}]};
}}});
const {server}=await import('../server.mjs');
const url='http://127.0.0.1:47831';
async function call(route,body){
  const res=await fetch(url+route,{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();assert.equal(res.status,200,JSON.stringify(data));return data;
}
const step=(kind,scene)=>({kind,scene,source:null,value:null,x:null,y:null,visible:null});
const answer=(actions,extra={})=>({actions,more:false,when:null,note:null,message:'Propuesta',...extra});
await new Promise(ok=>server.listen(47831,'127.0.0.1',ok));
try {
  outputs.push(answer([step('scene','Entrevista')],{more:true}),answer([step('preview','Entrevista')]));
  const plan=await call('/plan',{prompt:'Prepara una entrevista y déjala en previo'});
  const result=await call('/apply',{id:plan.id});
  assert.match(result.message,/Segunda fase: 1 pasos/);
  assert.equal(state.preview,'Entrevista');
  assert.match(requests[1][0].content,/scene · Entrevista/);
  outputs.push(answer([],{note:{scope:'coleccion',text:'Fondo azul'}}));
  await call('/plan',{prompt:'Recuerda usar fondo azul en esta producción'});
  assert.match((await call('/plan',{prompt:'/memoria'})).message,/Fondo azul/);
  outputs.push(answer([step('scene','Reloj')],{when:'diario 21:00'}));
  const scheduled=await call('/plan',{prompt:'Todos los días a las nueve de la noche crea Reloj'});
  assert.ok(!scheduled.id);assert.ok(!state.scenes.some(s=>s.sceneName==='Reloj'));
  assert.match((await call('/plan',{prompt:'/agenda'})).message,/diario 21:00/);
  assert.match((await call('/plan',{prompt:'/memory'})).message,/Collection: .*Fondo azul/);
  const note='Cartel daily /tasks · Cámara 1';
  await call('/plan',{prompt:'/memory user ='+note});
  assert.ok((await call('/plan',{prompt:'/memoria'})).message.includes(note));
  const jobs=(await call('/plan',{prompt:'/tasks'})).message;
  assert.match(jobs,/daily 21:00.*Pending/);
  await call('/plan',{prompt:'/tasks delete '+jobs.slice(0,8)});
  assert.equal((await call('/plan',{prompt:'/agenda'})).message,'Agenda vacía.');
  outputs.push(answer([step('scene','Intro')]));
  const en=await call('/plan',{prompt:'/schedule daily 22:00 | Create Intro'});
  assert.match(en.message,/scheduled: daily 22:00/);
  assert.match((await call('/plan',{prompt:'/agenda'})).message,/diario 22:00/);
  assert.match((await call('/plan',{prompt:'/help'})).message,/tasks delete/);
  assert.match((await call('/plan',{prompt:'/ayuda'})).message,/agenda borrar/);
  console.log('Plan → ejecución → segundo inventario → segunda fase, memoria y programación OK.');
} finally {await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});}
