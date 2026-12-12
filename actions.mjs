import {ui} from './i18n.mjs';
import {recall} from './ptz.mjs';
import {compileTransition,verifyTransition} from './transitions.mjs';
import {compileControl,verifyControl} from './controls.mjs';
import {graphicSpec,graphicUrl,readGraphic,attachedPosterFile} from './graphics.mjs';
export const kinds = ['scene','add','text','color','image','move','scale','fit','visibility','preview','graphic','restore-graphic','obs-control','browser-transition','ptz-preset'];
const fail = message => { throw new Error(message); };
const contains = (items, name) => items.some(item => item.sourceName === name || contains(item.children ?? [],name));

export function compile(action,state) {
  const {kind,scene:name,source,value,x,y,visible} = action;
  if (kind === 'ptz-preset') return recall(action,state);
  if (kind === 'obs-control') return compileControl(value,state);
  if (kind === 'browser-transition') return compileTransition(action,state);
  if (!state.studio) fail(ui('Activa el Modo Estudio.','Enable Studio Mode.'));
  if (!name?.trim() || name.length > 160) fail(ui('Indica un nombre de escena válido.','Enter a valid scene name.'));
  const scene = state.scenes.find(entry => entry.sceneName === name);
  const input = state.inputs.find(entry => entry.inputName === source);
  const args = {sceneName:name};
  const exists = candidate => state.scenes.some(entry => entry.sceneName === candidate) ||
    state.inputs.some(entry => entry.inputName === candidate);
  if (kind === 'scene') {
    if (exists(name)) fail(ui('Ya existe una escena o fuente llamada ','A scene or source already exists with this name: ')+name+'.');
    return ['CreateScene',args];
  }
  if (!scene || name === state.program) fail(ui('Elige una escena distinta de Programa.','Choose a scene other than Program.'));
  if (kind === 'preview') return ['SetCurrentPreviewScene',args];
  if (state.scenes.some(parent => contains(parent.items,name))) fail(ui('La escena se utiliza dentro de otra escena.','This scene is used inside another scene.'));
  if (!source?.trim() || source.length > 160) fail(ui('Indica un nombre de fuente válido.','Enter a valid source name.'));
  const matches = scene.items.filter(item => item.sourceName === source);
  if (kind === 'add') {
    if (!input || matches.length) fail(ui('Elige una fuente existente que aún no esté en la escena.','Choose an existing source that is not already in the scene.'));
    return ['CreateSceneItem',{...args,sourceName:source,sceneItemEnabled:true}];
  }
  if (kind === 'graphic' || kind === 'restore-graphic') {
    if (!state.inputKinds.includes('browser_source')) fail(ui('OBS necesita el componente Fuente de navegador.','OBS requires Browser Source.'));
    if (kind === 'restore-graphic' && !input?.graphic?.previous) fail(ui('Este grafismo no tiene una versión anterior.','This graphic has no previous version.'));
    if (exists(source) && (!input?.graphic || matches.length !== 1 ||
        state.scenes.some(parent => parent.sceneName !== name && contains(parent.items,source)) ||
        scene.items.some(item => contains(item.children ?? [],source)))) fail(ui('El grafismo debe pertenecer solo a esa escena.','This graphic must belong only to that scene.'));
    const spec = kind === 'graphic' ? graphicSpec(value) : input.graphic.previous;
    const width = state.canvas?.width, height = state.canvas?.height;
    if (![width,height].every(n => Number.isInteger(n) && n >= 16 && n <= 8192)) fail(ui('El tamaño de lienzo no es compatible.','Unsupported canvas size.'));
    const url = new URL(graphicUrl(spec,input?.graphic?.spec));
    if (action.revision) url.searchParams.set('revision',action.revision);
    const inputSettings = {url:url.href,width,height,is_local_file:false,webpage_control_level:0,shutdown:false,restart_when_active:false};
    if (input) return ['SetInputSettings',{inputName:source,inputSettings,overlay:true}];
    return ['CreateInput',{...args,inputName:source,inputKind:'browser_source',inputSettings,sceneItemEnabled:true}];
  }
  if (kind === 'image') {
    if (exists(source) || !state.inputKinds.includes('image_source')) fail(ui('Elige un nombre nuevo y comprueba que OBS admite fuentes de imagen.','Choose a new name and check that OBS supports image sources.'));
    const absoluteImage = process.platform === 'darwin'
      ? /^\/(?!\/).+\.(png|jpe?g|webp|bmp|gif)$/i
      : /^[a-z]:[\\/].+\.(png|jpe?g|webp|bmp|gif)$/i;
    const attachedFile = attachedPosterFile(value);
    if (!attachedFile && (typeof value !== 'string' || !absoluteImage.test(value)))
      fail(ui('Indica la ruta local completa de la imagen.','Enter the full local image path.'));
    return ['CreateInput',{...args,inputName:source,inputKind:'image_source',inputSettings:{file:attachedFile ?? value},sceneItemEnabled:true}];
  }
  if (kind === 'text' || kind === 'color') {
    const supported = kind === 'text' ? /^(text_gdiplus|text_ft2_source)(?:_v\d+)?$/ : /^color_source(?:_v\d+)?$/;
    const matchesKind = id => supported.test(id) && (!input || id.replace(/_v\d+$/,'') === input.inputKindUnversioned);
    const preferredText = process.platform === 'darwin' ? 'text_ft2_source' : 'text_gdiplus';
    const inputKind = (kind === 'text' && state.inputKinds.find(id => id.startsWith(preferredText) && matchesKind(id))) ||
      state.inputKinds.find(matchesKind);
    if (!inputKind) fail(ui('Este tipo de fuente no está instalado en OBS.','This source type is not installed in OBS.'));
    if (typeof value !== 'string' || value.length > 4000) fail(ui('Contenido de fuente inválido.','Invalid source content.'));
    if (kind === 'color' && !/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(value)) fail(ui('Usa #RRGGBB o #RRGGBBAA para indicar la opacidad.','Use #RRGGBB or #RRGGBBAA to specify opacity.'));
    const inputSettings = kind === 'text' ? {text:value} :
      {color:parseInt((value.slice(7,9)||'ff')+value.slice(5,7)+value.slice(3,5)+value.slice(1,3),16),width:state.canvas.width,height:state.canvas.height};
    if (!exists(source)) return ['CreateInput',{...args,inputName:source,inputKind,inputSettings,sceneItemEnabled:true}];
    if (matches.length !== 1 || input?.inputKindUnversioned !== inputKind.replace(/_v\d+$/,'') ||
        state.scenes.some(parent => parent.sceneName !== name && contains(parent.items,source)) ||
        scene.items.some(item => contains(item.children ?? [],source))) fail(ui('La fuente ya existe y no se puede editar de forma aislada.','The source already exists and cannot be edited independently.'));
    if (kind === 'text') inputSettings[inputKind.startsWith('text_ft2_source') ? 'from_file' : 'read_from_file'] = false;
    return ['SetInputSettings',{inputName:source,inputSettings,overlay:true}];
  }
  if (matches.length !== 1) fail(ui('La fuente debe aparecer una sola vez en esa escena.','The source must appear exactly once in that scene.'));
  args.sceneItemId = matches[0].sceneItemId;
  if (kind === 'visibility' && typeof visible === 'boolean') return ['SetSceneItemEnabled',{...args,sceneItemEnabled:visible}];
  if (kind === 'fit') {
    const {width,height}=state.canvas;
    return ['SetSceneItemTransform',{...args,sceneItemTransform:{
      positionX:0,positionY:0,alignment:5,rotation:0,scaleX:1,scaleY:1,
      cropLeft:0,cropRight:0,cropTop:0,cropBottom:0,
      boundsType:value === 'contain' ? 'OBS_BOUNDS_SCALE_INNER' : 'OBS_BOUNDS_STRETCH',
      boundsAlignment:0,boundsWidth:width,boundsHeight:height
    }}];
  }
  if (kind === 'move' && [x,y].every(n => Number.isFinite(n) && Math.abs(n) <= 32768))
    return ['SetSceneItemTransform',{...args,sceneItemTransform:{positionX:x,positionY:y}}];
  if (kind === 'scale' && [x,y].every(n => Number.isFinite(n) && n >= 0.01 && n <= 20))
    return ['SetSceneItemTransform',{...args,sceneItemTransform:{scaleX:x,scaleY:y}}];
  fail(ui('Acción no admitida o parámetros inválidos.','Unsupported action or invalid parameters.'));
}

export function review(actions,state) {
  if (!Array.isArray(actions) || actions.length > 16) fail(ui('El plan admite hasta 16 pasos.','Plans support up to 16 steps.'));
  const simulated = structuredClone(state);
  return actions.map(action => {
    const [request,args] = compile(action,simulated);
    if (action.kind === 'obs-control') return {...action,operation:{request,args}};
    if (request === 'CreateScene') simulated.scenes.push({sceneName:action.scene,items:[]});
    if (request === 'CreateInput') simulated.inputs.push({inputName:action.source,inputKindUnversioned:args.inputKind.replace(/_v\d+$/,''),graphic:readGraphic(args.inputSettings.url)});
    if (request === 'SetInputSettings' && args.inputSettings.url)
      simulated.inputs.find(input => input.inputName === action.source).graphic = readGraphic(args.inputSettings.url);
    if (request === 'CreateInput' || request === 'CreateSceneItem')
      simulated.scenes.find(scene => scene.sceneName === action.scene).items.push({sourceName:action.source});
    const graphicPreview = args.inputSettings?.url;
    return graphicPreview ? {...action,graphicPreview} : action;
  });
}

export async function verifyChange(obs,request,args) {
  if (request === 'CallVendorRequest' && args.vendorName==='obs-ptz') return true; // Vendor acknowledgement; physical arrival is asynchronous.
  if (request === 'CallVendorRequest') return verifyTransition(obs,args);
  const control = await verifyControl(obs,request,args);
  if (control !== undefined) return control;
  const equal = (actual,expected) => Object.entries(expected).every(([key,value]) => typeof value === 'number' ? Math.abs((actual?.[key] ?? (key === 'webpage_control_level' ? 0 : NaN)) - value) < 0.001 : (actual?.[key] ?? (['read_from_file','from_file','is_local_file','shutdown','restart_when_active'].includes(key) ? false : undefined)) === value);
  if (request === 'SetCurrentPreviewScene') { const result=await obs.request('GetCurrentPreviewScene'); return (result.currentPreviewSceneName ?? result.sceneName) === args.sceneName; }
  if (request === 'CreateScene') return (await obs.request('GetSceneList')).scenes.some(scene => scene.sceneName === args.sceneName);
  if (request === 'CreateSceneItem' || request === 'CreateInput') {
    const items = (await obs.request('GetSceneItemList',{sceneName:args.sceneName})).sceneItems;
    if (!items.some(item => item.sourceName === (args.inputName ?? args.sourceName))) return false;
  }
  if (request === 'CreateInput' || request === 'SetInputSettings')
    return equal((await obs.request('GetInputSettings',{inputName:args.inputName})).inputSettings,args.inputSettings);
  if (request === 'SetSceneItemEnabled')
    return (await obs.request('GetSceneItemEnabled',{sceneName:args.sceneName,sceneItemId:args.sceneItemId})).sceneItemEnabled === args.sceneItemEnabled;
  if (request === 'SetSceneItemTransform')
    return equal((await obs.request('GetSceneItemTransform',{sceneName:args.sceneName,sceneItemId:args.sceneItemId})).sceneItemTransform,args.sceneItemTransform);
  return true;
}
