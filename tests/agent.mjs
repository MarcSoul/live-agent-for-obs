import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {workspace,register,tick,hasDue,newer,checkRelease,youtubeVideo,tutorial} from '../agent.mjs';
const dir=await mkdtemp(join(tmpdir(),'live-agent-test-'));
try{
  const open=(a='a',c='demo',p='obs')=>workspace(a,c,p,dir);
  const w=open(), now=new Date(2027,0,4,19,0,10);
  w.note('usuario','Usar español');w.note('coleccion','Cámara A es el general');
  w.record('Bájalo','Verificados: move · Rótulo');
  assert.match(open().history()[0].result,/Rótulo/);
  assert.equal(open('a','otra').memory().usuario,w.memory().usuario);
  assert.equal(open('a','otra').memory().coleccion,'');assert.equal(open('b').memory().usuario,'');
  const job=register(w,'1,3,5 19:00',[{kind:'preview',scene:'Dos'}],'Prepara Dos',now);
  assert.equal(hasDue('a',now,dir),true);
  assert.deepEqual(open('a','demo','otro').jobs(),[]);
  assert.throws(()=>register(w,'2027-02-31 16:00',[{}],'',now));
  let count=0;
  await Promise.all([tick(w,now,async()=>{count++;return 'OK';}),tick(open(),now,()=>{count++;})]);
  assert.equal(count,1);assert.equal(open().jobs()[0].status,'OK');assert.equal(hasDue('a',now,dir),false);
  assert.equal(hasDue('a',new Date(2027,0,5,19,0),dir),false);
  await tick(open(),new Date(2027,0,6,19,0),()=>{throw Error('Falló OBS');});
  assert.match(w.jobs()[0].status,/Falló OBS/);w.changeJobs(items=>items.splice(items.findIndex(i=>i.id===job.id),1));
  assert.equal(newer('v2.0.10'),true);assert.equal(newer('2.1.0-beta'),false);
  for(const [r,expected] of [[{tag_name:'v3.0.0'},'v3.0.0'],[{tag_name:'v3.0.0',draft:true},''],[{tag_name:'v1.9.9'},'']]){
    assert.equal(await checkRelease(async()=>({ok:true,json:async()=>r})),expected);
  }
  assert.equal(youtubeVideo('https://youtube.com.evil.test/watch?v=IMp5jN5nSMw'),'');
  assert.equal(youtubeVideo('https://youtu.be/IMp5jN5nSMw'),'https://www.youtube.com/watch?v=IMp5jN5nSMw');
  const replacement='https://www.youtube.com/watch?v=abcdefghijk';
  assert.equal(await tutorial(async()=>({ok:true,json:async()=>({url:replacement})}),dir),replacement);
  assert.equal(await tutorial(()=>{throw Error();},dir),replacement);
  console.log('Memoria, aislamiento, agenda, caché de tutorial y versiones OK.');
}finally{await rm(dir,{recursive:true,force:true});}
