import {ui} from './i18n.mjs';
const vendorName='obs-ptz';
const args=(requestType,requestData={})=>({vendorName,requestType,requestData});

export async function cameras(obs){
  const read=async(type,data)=>(await obs.request('CallVendorRequest',args(type,data))).responseData;
  const {devices=[]}=await read('ptz_list_devices').catch(()=>({}));
  return Promise.all(devices.map(async({device,name,source})=>{
    const list=(await read('ptz_preset_get_list',{device}).catch(()=>({}))).return;
    return {device,name,source,presets:(list?.order??[]).map(({id})=>({id,name:list.presets[id]?.name||list.presets[id]?.camera_name||id}))};
  }));
}
export function recall(action,state){
  const camera=state.cameras.find(c=>c.device===action.source);
  if(!camera?.presets.some(p=>p.id===action.value))throw Error(ui('Selecciona una cámara y un preset del inventario PTZ.','Choose a camera and preset from the PTZ inventory.'));
  return ['CallVendorRequest',args('ptz_preset_recall',{device:camera.device,id:action.value})];
}
