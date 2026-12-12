'use strict';

const frame = document.querySelector('iframe');
let running;
function sync() {
  frame.contentWindow.postMessage({type:'live-agent-transition',running},'*');
}
window.addEventListener('liveAgentTransitionStart',event => {
  const {startedAt,duration,cut} = event.detail ?? {};
  if (!Number.isFinite(startedAt) || !Number.isFinite(duration) || !Number.isFinite(cut)) return;
  running = {startedAt,duration,cut};
  sync();
});
frame.addEventListener('load',sync);
