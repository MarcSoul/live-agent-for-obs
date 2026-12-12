import {ui} from './i18n.mjs';
import {cameras} from './ptz.mjs';
import {transitionState} from './transitions.mjs';
import {controlState} from './controls.mjs';
import {readGraphic} from './graphics.mjs';
import { createHash, randomUUID } from 'node:crypto';

const hash = text => createHash('sha256').update(text).digest('base64');

export async function connect(password) {
  const socket = new WebSocket('ws://127.0.0.1:4455');
  const pending = new Map();
  let ready;
  let fail;
  const identified = new Promise((resolve, reject) => { ready = resolve; fail = reject; });
  const timer = setTimeout(() => { fail(new Error(ui('OBS no responde en el puerto 4455','OBS is not responding on port 4455'))); socket.close(); }, 5000);
  socket.addEventListener('error', () => fail(new Error(ui('Activa el servidor WebSocket de OBS en Herramientas.','Enable the OBS WebSocket server under Tools.'))));
  socket.addEventListener('close', () => {
    const error = new Error(ui('OBS cerró la conexión. Comprueba la contraseña y el servidor WebSocket.','OBS closed the connection. Check your password and WebSocket server.'));
    fail(error);
    for (const finish of pending.values()) finish(null, error);
  });
  socket.addEventListener('message', event => {
    const { op, d } = JSON.parse(event.data);
    if (op === 0) {
      const auth = d.authentication;
      const authentication = auth ? hash(hash(password + auth.salt) + auth.challenge) : undefined;
      socket.send(JSON.stringify({op: 1, d: {rpcVersion: 1, authentication, eventSubscriptions: 0}}));
    }
    if (op === 2) ready();
    if (op === 7) pending.get(d.requestId)?.(d);
  });
  try { await identified; } catch (error) { socket.close(); throw error; } finally { clearTimeout(timer); }
  return {
    close: () => socket.close(),
    request(requestType, requestData = {}) {
      return new Promise((resolve, reject) => {
        const requestId = randomUUID();
        const finish = (response, error) => {
          clearTimeout(timeout);
          pending.delete(requestId);
          if (error) reject(error);
          else if (!response.requestStatus.result) reject(new Error(requestType + ': ' + (response.requestStatus.comment || response.requestStatus.code)));
          else resolve(response.responseData ?? {});
        };
        const waitMs = /^(Create|Set|Press|Start|Stop)|Screenshot$/.test(requestType) ? 15000 : 5000;
        const timeout = setTimeout(() => finish(null, new Error(ui('OBS no respondió a ','OBS did not respond to ')+requestType+ui(' en ',' in ')+waitMs/1000+ui(' s. Si era un cambio, comprueba si OBS llegó a aplicarlo.',' s. Check whether OBS applied the change.'))),waitMs);
        pending.set(requestId, finish);
        try { socket.send(JSON.stringify({op: 6, d: {requestType, requestId, requestData}})); }
        catch (error) { finish(null, error); }
      });
    }
  };
}

export async function inventory(obs) {
  const [list, mode, collection, inputs, unversioned, inputKinds, video, version] = await Promise.all([
    obs.request('GetSceneList'), obs.request('GetStudioModeEnabled'), obs.request('GetSceneCollectionList'), obs.request('GetInputList'), obs.request('GetInputList',{unversioned:true}), obs.request('GetInputKindList'), obs.request('GetVideoSettings'), obs.request('GetVersion')
  ]);
  async function items(container, group = false) {
    const result = await obs.request(group ? 'GetGroupSceneItemList' : 'GetSceneItemList', {sceneName: container});
    return Promise.all(result.sceneItems.map(async ({sceneItemId, sourceName, sourceUuid, sceneItemEnabled, sceneItemTransform, sceneItemIndex, isGroup}) => ({
      sceneItemId, sourceName, sourceUuid, sceneItemEnabled, sceneItemTransform, sceneItemIndex,
      ...(isGroup ? {children: await items(sourceName, true)} : {})
    })));
  }
  const scenes = await Promise.all(list.scenes.map(async ({sceneName, sceneUuid}) => ({
    sceneName, sceneUuid, items: await items(sceneName)
  })));
  const sources = await Promise.all(inputs.inputs.map(async input => {
    const plain = unversioned.inputs.find(entry => entry.inputName === input.inputName)?.inputKind;
    const settings = plain === 'browser_source' ? await obs.request('GetInputSettings',{inputName:input.inputName}) : null;
    return {...input,inputKindUnversioned:plain,graphic:settings ? readGraphic(settings.inputSettings.url) : null};
  }));
  const [control,browserTransitions] = await Promise.all([controlState(obs,version.availableRequests),transitionState(obs,version.availableRequests)]);
  return {cameras:version.availableRequests.includes("CallVendorRequest") ? await cameras(obs) : [],video,control,browserTransitions,collections:collection.sceneCollections,collection:collection.currentSceneCollectionName,program:list.currentProgramSceneName,preview:list.currentPreviewSceneName,
    studio:mode.studioModeEnabled,scenes,inputKinds:inputKinds.inputKinds,inputs:sources,canvas:{width:video.baseWidth,height:video.baseHeight}};
}
