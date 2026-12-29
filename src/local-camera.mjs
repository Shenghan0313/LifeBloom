import {LocalMotionCycle,PatchTracker} from './local-motion.mjs?v=shared-frame';

export function startLocalCamera({camera,el,reward,tell,showStats,exercise,running,pause,complete}) {
  const buffer = document.createElement('canvas');
  buffer.width = 160;
  buffer.height = Math.max(48,Math.round(160*camera.videoHeight/camera.videoWidth));
  const ctx = buffer.getContext('2d',{willReadFrequently:true});
  const steps = [
    '第 1 步：腿平放。用手指点预览小窗里的袜口边缘或裤缝。',
    '第 2 步：点预览小窗里一个固定的角，例如柜门接缝。',
    '第 3 步：再点一个固定的角，与上一个点拉开距离。',
  ];
  let tracker, cycle, gray, restUntil = 0, done = false, lastGood = null, videoTime = -1;
  let lastFrame = performance.now();
  const toggle = el('real-toggle');
  const badge = el('pose-status');
  const markers = el('skeleton');
  const markerContext = markers.getContext('2d');
  function drawMarkers() {
    markers.width = buffer.width;
    markers.height = buffer.height;
    markers.style.height = `${camera.clientHeight}px`;
    tracker.points.forEach((point,index)=>{
      markerContext.beginPath();
      markerContext.arc(point.x,point.y,6,0,Math.PI*2);
      markerContext.fillStyle = index===0 ? '#af5364' : '#214b3e';
      markerContext.fill();
      markerContext.fillStyle = '#fff';
      markerContext.font = 'bold 8px sans-serif';
      markerContext.textAlign = 'center';
      markerContext.textBaseline = 'middle';
      markerContext.fillText(String(index+1),point.x,point.y);
    });
  }
  function reset() {
    pause();
    reward.update(false);
    tracker = new PatchTracker(buffer.width,buffer.height);
    cycle = null;
    lastGood = null;
    toggle.disabled = true;
    badge.textContent = '已标记 0 / 3';
    drawMarkers();
    tell(steps[0]);
  }
  function mark(event) {
    if (!gray || tracker.points.length===3) return;
    const rect = camera.getBoundingClientRect();
    const x = Math.floor((event.clientX-rect.left)*buffer.width/rect.width);
    const y = Math.floor((event.clientY-rect.top)*buffer.height/rect.height);
    if (!tracker.add(gray,x,y)) {
      tell(tracker.calibrationIssue
        ? `选点时已找不到 ${tracker.calibrationIssue} 号点。请把镜头移回原位置，或点「重新校准」。`
        : '请选择纹理清楚、远离边缘且与已选点分开的位置。');
      return;
    }
    drawMarkers();
    badge.textContent = `已标记 ${tracker.points.length} / 3`;
    tell(steps[tracker.points.length] || '三点已标记。腿保持平放，点页面下方的「开始计时」。');
  }
  function interruption(issue) {
    reward.update(false);
    cycle = null;
    lastGood = null;
    badge.textContent = '追踪不稳';
    toggle.disabled = !running();
    showStats(exercise.elapsed,exercise.count,'追踪不稳');
    const hint = issue==='frame' ? '摄像头画面暂未更新。请检查预览是否还在动。' :
      issue===1 ? '找不到 1 号腿部点。请选择袜口接缝、裤缝或明显花纹。' :
      issue===2 || issue===3 ? `找不到 ${issue} 号背景点。请选择固定的桌角或柜门接缝，避开反光塑料。` :
      '两个背景点无法稳定对齐。请让两个点都留在画面内，并选同一固定表面上相隔较远的角。';
    tell(hint+'若持续出现，请点「重新校准」。');
  }
  function update() {
    if (done) return;
    const now = performance.now();
    if (camera.readyState<2 || camera.currentTime===videoTime) {
      if (tracker.points.length===3 && now-lastFrame>350) interruption('frame');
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
    if (displacement===null) {interruption(tracker.issue);return;}
    const recovered = badge.textContent === '追踪不稳';
    drawMarkers();
    badge.textContent = running() ? '局部追踪' : '已标记 3 / 3';
    toggle.disabled = false;
    if (!running() || now<restUntil) {
      cycle = null;
      lastGood = null;
      if (now<restUntil) showStats(exercise.elapsed,exercise.count,'休息',(restUntil-now)/1000);
      if (!running() && recovered) {
        showStats(exercise.elapsed,exercise.count,'待开始');
        tell('三个点已恢复追踪。请保持腿平放，点「开始计时」。');
      }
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
    markers.style.height = '';
    markerContext.clearRect(0,0,markers.width,markers.height);
    el('preview').classList.remove('local-preview');
  }};
}
