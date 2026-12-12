'use strict';

// This document has an opaque sandbox origin. The trusted outer page supplies the clock.
const root = document.getElementById('resource');
let frame;
window.addEventListener('message',event => {
  if (event.source !== parent ||
      event.data?.type !== 'live-agent-transition' || !event.data.running) return;
  const {startedAt,duration,cut} = event.data.running;
  cancelAnimationFrame(frame);
  root.style.setProperty('--la-duration',duration+'ms');
  root.style.visibility = 'visible';
  const render = () => {
    const elapsed = Math.max(0,Date.now()-startedAt);
    if (elapsed >= duration) {
      root.style.visibility = 'hidden';
      return;
    }
    const progress = elapsed/duration;
    window.dispatchEvent(new CustomEvent('liveAgentTransitionFrame',{detail:{progress,cut,duration}}));
    for (const animation of root.getAnimations({subtree:true})) {
      if (animation.playState !== 'paused') animation.pause();
      animation.currentTime = elapsed;
    }
    frame = requestAnimationFrame(render);
  };
  render();
});
