import assert from 'node:assert/strict';
import https from 'node:https';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {listenRemote,stopRemote} from '../remote.mjs';
import {cameras,recall} from '../ptz.mjs';
const plans=[];
const mock=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  plans.push([req.url,JSON.parse(raw)]);
  res.end(JSON.stringify(req.url==='/plan'?{id:'one'}:{message:'Aplicado'}));
});
await new Promise(ok=>mock.listen(47831,'127.0.0.1',ok));
try {
  const {url,token}=await listenRemote('127.0.0.1','local-test',{pfx:await readFile(process.argv[2]),passphrase:'test'});
  const send=(code,origin)=>new Promise((resolve,reject)=>{
    const req=https.request(url+'/command',{method:'POST',ca:process.env.TEST_CA,headers:{origin,authorization:'Bearer '+code}},res=>{
      let value='';res.on('data',v=>value+=v);res.on('end',()=>resolve([res.statusCode,value]));
    });req.on('error',reject);req.end('Prepara el plano');
  });
  assert.equal((await send('invalid',url))[0],403);
  assert.equal((await send(token,'https://other.invalid'))[0],403);
  assert.deepEqual(await send(token,url),[200,'Aplicado']);
  assert.deepEqual(plans.map(([route])=>route),['/plan','/apply']);
  assert.equal(plans[1][1].password,'local-test');
  const obs={request:async(_,q)=>({responseData:q.requestType==='ptz_list_devices'?{devices:[{device:'uuid',name:'Cámara'}]}:{return:{order:[{id:'3'}],presets:{3:{name:'Batería'}}}}})};
  const state={cameras:await cameras(obs)};
  assert.equal(recall({source:'uuid',value:'3'},state)[1].requestType,'ptz_preset_recall');
  assert.throws(()=>recall({source:'uuid',value:'8'},state));
  console.log('HTTPS, pairing, origin, plan/apply and PTZ preset tests passed.');
} finally {stopRemote();mock.close();}
