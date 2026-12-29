import {LocalMotionCycle,PatchTracker} from './local-motion.mjs';

export function startLocalCamera({camera,el,reward,tell,showStats,exercise,running,pause,complete}) {
  const buffer = document.createElement('canvas');
  buffer.width = 160;
  buffer.height = Math.max(48,Math.round(160*camera.videoHeight/camera.videoWidth));
  const ctx = buffer.getContext('2d',{willReadFrequently:true});
  const steps = ['平放腿后点预览里的袜口或腿部纹理。','点第一个静止背景，例如床沿接缝。','点第二个静止背景，和第一个点分开。'];
  let tracker, cycle, gray, restUntil = 0, done = false, lastGood = null, videoTime = -1;
  let lastFrame = performance.now();
  const toggle = el('real-toggle');
  const badge = el('pose-status');
  function reset() {
    pause();
    reward.update(false);
    tracker = new PatchTracker(buffer.width,buffer.height);
    cycle = null;
    lastGood = null;
    toggle.disabled = true;
    badge.textContent = '待标记';
    tell(steps[0]);
  }
  function mark(event) {
    if (!gray || tracker.points.length===3) return;
    const rect = camera.getBoundingClientRect();
    const x = Math.floor((event.clientX-rect.left)*buffer.width/rect.width);
    const y = Math.floor((event.clientY-rect.top)*buffer.height/rect.height);
    if (!tracker.add(gray,x,y)) {
      tell('请选择纹理清楚、远离边缘且与前一个点分开的位置。');
      return;
    }
    tell(steps[tracker.points.length] || '已标记初始位置，稳住手机后点「开始计时」。');
  }
  function interruption() {
    reward.update(false);
    cycle = null;
    lastGood = null;
    badge.textContent = '追踪不稳';
    toggle.disabled = !running();
    showStats(exercise.elapsed,exercise.count,'追踪不稳');
    tell('请放平腿并稳住手机。仍无法恢复时，点「重新校准」重新选点。');
  }
  function update() {
    if (done) return;
    const now = performance.now();
    if (camera.readyState<2 || camera.currentTime===videoTime) {
      if (tracker.points.length===3 && now-lastFrame>350) interruption();
      return;
    }
    lastFrame = now;
    videoTime = camera.currentTime;
    ctx.drawImage(camera,0,0,buffer.width,buffer.height);
    const pixels = ctx.getImageData(0,0,buffer.width,buffer.height).data;
    gray = Uint8Array.from({length:pixels.length/4},(_,i)=>
      (pixels[i*4]*77+pixels[i*4+1]*150+pixels[i*4+2]*29)>>8);
    if (tracker.points.length!==3) return;
    const displacement = tracker.update(gray);
    if (displacement===null) {interruption();return;}
    badge.textContent = '局部追踪';
    toggle.disabled = false;
    if (!running() || now<restUntil) {
      cycle = null;
      lastGood = null;
      if (now<restUntil) showStats(exercise.elapsed,exercise.count,'休息',(restUntil-now)/1000);
      return;
    }
    const holdMs = Math.min(60,Math.max(1,Number(el('real-hold').value)||5))*1000;
    cycle ??= new LocalMotionCycle({activation:.065,neutral:.025,holdMs});
    const previous = cycle.count;
    const result = cycle.update({time:now,displacement,reliable:true});
    if (lastGood!==null && now-lastGood<=350 && result.phase!=='await-neutral') exercise.elapsed += now-lastGood;
    lastGood = now;
    reward.update(result.qualified);
    if (result.count>previous) {
      exercise.count++;
      const goal = Math.min(100,Math.max(1,Math.floor(Number(el('real-reps').value)||10)));
      if (exercise.count>=goal) {
        done = true;
        complete();
        showStats(exercise.elapsed,exercise.count,'已完成');
        tell('已完成设定次数，请点击「结束测试」保存记录。');
        return;
      }
      const rest = Math.min(120,Math.max(0,Number(el('real-rest').value)||0));
      restUntil = now+rest*1000;
    }
    const phase = {'await-neutral':'请先平放',ready:'等待动作',hold:'保持',return:'回到起点'}[result.phase];
    const remaining = result.phase==='hold' ? (holdMs-(now-cycle.reachedAt))/1000 : null;
    showStats(exercise.elapsed,exercise.count,phase,remaining);
    tell(phase);
  }
  reset();
  el('zero').disabled = false;
  camera.addEventListener('click',mark);
  el('preview').classList.add('local-preview');
  const timer = setInterval(update,100);
  return {reset,stop(){
    clearInterval(timer);
    camera.removeEventListener('click',mark);
    el('preview').classList.remove('local-preview');
  }};
}
