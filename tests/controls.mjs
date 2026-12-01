import assert from 'node:assert/strict';
import {compile,review,verifyChange} from '../actions.mjs';
import {controlSchemas} from '../controls.mjs';

const state = {
  studio:false, collections:['Conciertos'], scenes:[{sceneName:'Entrada'}],
  inputs:[{inputName:'Micro'}], control:{requests:controlSchemas.map(([request])=>request),
    profiles:['Conciertos'],outputMode:'Simple',outputs:{Stream:false},transitions:['Fundido']}
};
const action = (request,args) => ({kind:'obs-control',scene:'',value:JSON.stringify({request,args})});
const video = action('SetVideoSettings',{outputWidth:1920,outputHeight:1080,fpsNumerator:60,fpsDenominator:1});
assert.deepEqual(compile(video,state),['SetVideoSettings',JSON.parse(video.value).args]);
assert.throws(()=>compile(action('SetVideoSettings',{outputWidth:1920}),state),/par/);
assert.throws(()=>compile(video,{...state,control:{...state.control,outputs:{Stream:true}}}),/salidas/);
assert.throws(()=>compile(action('CallVendorRequest',{}),state),/no está disponible/);
assert.throws(()=>compile(action('SetCurrentProfile',{profileName:'Otro'}),state),/no existe/);
assert.throws(()=>compile(action('SetInputMute',{inputName:'Micro',inputMuted:false,extra:1}),state),/Parámetros/);
assert.equal(review([action('StartRecord',{})],state)[0].operation.request,'StartRecord');
assert.deepEqual(compile(action('SetProfileParameter',{parameterCategory:'SimpleOutput',
  parameterName:'VBitrate',parameterValue:'6000'}),state)[1].parameterValue,'6000');

let queries = [];
const obs = {async request(request,args) {
  queries.push([request,args]);
  return {GetVideoSettings:{outputWidth:1920,outputHeight:1080,fpsNumerator:120,fpsDenominator:2},
    GetInputMute:{inputMuted:true},GetRecordStatus:{outputActive:true}}[request];
}};
assert.equal(await verifyChange(obs,...compile(video,state)),true);
assert.equal(await verifyChange(obs,...compile(action('SetInputMute',{inputName:'Micro',inputMuted:true}),state)),true);
assert.deepEqual(queries.at(-1),['GetInputMute',{inputName:'Micro'}]);
assert.equal(await verifyChange(obs,...compile(action('StopRecord',{}),state)),false);
