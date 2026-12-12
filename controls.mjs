import {ui} from './i18n.mjs';
const integer = (min,max) => value => Number.isInteger(value) && value >= min && value <= max;
const number = (min,max) => value => Number.isFinite(value) && value >= min && value <= max;
const bool = value => typeof value === 'boolean';
const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 160;
const dimension = integer(1,4096);
const fps = integer(1,1000000);

const outputs = {
  Stream:'GetStreamStatus', Record:'GetRecordStatus',
  ReplayBuffer:'GetReplayBufferStatus', VirtualCam:'GetVirtualCamStatus'
};

const audio = (suffix,field,validate) => ({
  fields:{inputName:name,[field]:validate}, read:'GetInput'+suffix,
  select:['inputName']
});
const controls = {
  SetVideoSettings:{fields:{baseWidth:dimension,baseHeight:dimension,outputWidth:dimension,
    outputHeight:dimension,fpsNumerator:fps,fpsDenominator:fps}, read:'GetVideoSettings', idle:true,
    pairs:[['baseWidth','baseHeight'],['outputWidth','outputHeight'],['fpsNumerator','fpsDenominator']]},
  SetCurrentProfile:{fields:{profileName:name}, read:'GetProfileList', result:{profileName:'currentProfileName'}, idle:true},
  SetCurrentSceneCollection:{fields:{sceneCollectionName:name}, read:'GetSceneCollectionList', result:{sceneCollectionName:'currentSceneCollectionName'}, idle:true},
  SetStudioModeEnabled:{fields:{studioModeEnabled:bool},read:'GetStudioModeEnabled'},
  SetCurrentProgramScene:{fields:{sceneName:name},read:'GetCurrentProgramScene', result:{sceneName:'sceneName'}},
  SetCurrentSceneTransition:{fields:{transitionName:name},read:'GetCurrentSceneTransition'},
  SetCurrentSceneTransitionDuration:{fields:{transitionDuration:integer(50,20000)},read:'GetCurrentSceneTransition'},
  SetInputMute:audio('Mute','inputMuted',bool),
  SetInputVolume:audio('Volume','inputVolumeDb',number(-100,26)),
  SetInputAudioSyncOffset:audio('AudioSyncOffset','inputAudioSyncOffset',integer(-950,20000)),
  SetInputAudioMonitorType:audio('AudioMonitorType','monitorType',value =>
    ['OBS_MONITORING_TYPE_NONE','OBS_MONITORING_TYPE_MONITOR_ONLY','OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT'].includes(value)),
  SetSourceFilterEnabled:{fields:{sourceName:name,filterName:name,filterEnabled:bool},
    read:'GetSourceFilter',select:['sourceName','filterName']},
  SetRecordDirectory:{fields:{recordDirectory:value => typeof value === 'string' && value.length <= 1024 &&
    /^(\/(?!\/)|[a-z]:[\\/])/i.test(value)},read:'GetRecordDirectory',idle:true},
  SetProfileParameter:{
    fields:{parameterCategory:value => value === 'SimpleOutput',
      parameterName:value => ['VBitrate','ABitrate'].includes(value),
      parameterValue:value => typeof value === 'string' && /^[1-9][0-9]{0,5}$/.test(value)},
    read:'GetProfileParameter',select:['parameterCategory','parameterName'],
    result:{parameterValue:'parameterValue'},idle:true,simple:true
  }
};
for (const [output,read] of Object.entries(outputs)) {
  controls['Start'+output] = {fields:{},read,active:true};
  controls['Stop'+output] = {fields:{},read,active:false};
}

export const controlSchemas = Object.entries(controls).map(([request,{fields}]) => [request,Object.keys(fields)]);

export async function controlState(obs, requests) {
  const available = new Set(requests);
  const statuses = await Promise.all(Object.entries(outputs).map(async ([name,request]) =>
    [name,available.has(request) ? await obs.request(request).then(result=>result.outputActive).catch(()=>null) : null]));
  const [profiles,transition,outputMode] = await Promise.all([
    obs.request('GetProfileList'),obs.request('GetSceneTransitionList'),
    available.has('GetProfileParameter') ? obs.request('GetProfileParameter',{parameterCategory:'Output',parameterName:'Mode'}).catch(()=>null) : null
  ]);
  return {requests:controlSchemas.map(([request])=>request).filter(request => available.has(request) && available.has(controls[request].read)),
    outputs:Object.fromEntries(statuses),profile:profiles.currentProfileName,profiles:profiles.profiles,
    outputMode:outputMode?.parameterValue ?? null,transitions:transition.transitions.map(item=>item.transitionName),
    transition:transition.currentSceneTransitionName};
}

export function compileControl(value,state) {
  let operation;
  try { operation = JSON.parse(value); } catch { throw new Error(ui('La orden de ajustes no es válida.','Invalid settings command.')); }
  const {request,args} = operation ?? {};
  const rule = Object.hasOwn(controls,request) ? controls[request] : null;
  if (!rule || !state.control?.requests.includes(request)) throw new Error(ui('Esta operación de OBS no está disponible.','This OBS operation is unavailable.'));
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.entries(args).some(([key,value])=>!Object.hasOwn(rule.fields,key) || !rule.fields[key](value)))
    throw new Error(ui('Parámetros inválidos para ','Invalid parameters for ')+request+'.');
  if (rule.pairs) {
    if (!Object.keys(args).length || rule.pairs.some(([a,b])=>Object.hasOwn(args,a) !== Object.hasOwn(args,b)))
      throw new Error(ui('Las dimensiones y los FPS necesitan ambos valores del par.','Dimensions and FPS require both values in each pair.'));
  } else if (Object.keys(args).length !== Object.keys(rule.fields).length) {
    throw new Error(ui('Faltan parámetros para ','Missing parameters for ')+request+'.');
  }
  if (rule.idle && Object.values(state.control.outputs).some(active=>active === true))
    throw new Error(ui('Detén las salidas activas de OBS antes de cambiar este ajuste.','Stop active OBS outputs before changing this setting.'));
  if (rule.simple && state.control.outputMode !== 'Simple')
    throw new Error(ui('El ajuste de bitrate está disponible en modo de salida Sencillo.','Bitrate control requires Simple output mode.'));
  if (request === 'SetProfileParameter') {
    const bitrate = Number(args.parameterValue);
    if (args.parameterName === 'VBitrate' ? bitrate < 50 || bitrate > 300000 : bitrate < 32 || bitrate > 320)
      throw new Error(ui('Bitrate fuera de rango.','Bitrate out of range.'));
  }
  if (args.profileName && !state.control.profiles.includes(args.profileName) ||
      args.sceneCollectionName && !state.collections.includes(args.sceneCollectionName) ||
      args.sceneName && !state.scenes.some(scene=>scene.sceneName === args.sceneName) ||
      args.transitionName && !state.control.transitions.includes(args.transitionName) ||
      args.inputName && !state.inputs.some(input=>input.inputName === args.inputName))
    throw new Error(ui('El elemento indicado no existe en OBS.','Item not found in OBS.'));
  return [request,args];
}

export async function verifyControl(obs,request,args) {
  if (!Object.hasOwn(controls,request)) return undefined;
  const {read,select=[],result,active} = controls[request];
  const response = await obs.request(read,Object.fromEntries(select.map(key=>[key,args[key]])));
  if (active !== undefined) return response.outputActive === active;
  if (request === 'SetCurrentProgramScene') return (response.sceneName ?? response.currentProgramSceneName) === args.sceneName;
  if (request === 'SetVideoSettings') {
    const {fpsNumerator,fpsDenominator,...dimensions} = args;
    return Object.entries(dimensions).every(([key,value])=>response[key] === value) &&
      (fpsNumerator === undefined || fpsNumerator * response.fpsDenominator === fpsDenominator * response.fpsNumerator);
  }
  return Object.entries(args).filter(([key])=>!select.includes(key)).every(([key,value])=>{
    const actual = response[result?.[key] ?? key];
    return typeof value === 'number' ? Math.abs(value-actual) < 0.05 : actual === value;
  });
}
