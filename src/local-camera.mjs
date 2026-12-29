import {LocalMotionCycle,PatchTracker} from './local-motion.mjs?v=background-consensus';

export function startLocalCamera({camera,el,reward,tell,showStats,exercise,showFlower,running,pause,complete}) {
  const buffer = document.createElement('canvas');
  buffer.width = 160;
  buffer.height = Math.max(48,Math.round(160*camera.videoHeight/camera.videoWidth));
  const ctx = buffer.getContext('2d',{willReadFrequently:true});
  let tracker, cycle, gray, restUntil = 0, done = false, lastGood = null, videoTime = -1;
  let lastFrame = performance.now(), calibrateAt, lostAt = null;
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
      markerContext.fillStyle = index>=tracker.backgroundCount ? '#af5364' : '#214b3e';
      markerContext.fill();
      markerContext.fillStyle = '#fff';
      markerContext.font = 'bold 8px sans-serif';
      markerContext.textAlign = 'center';
      markerContext.textBaseline = 'middle';
      markerContext.fillText('',point.x,point.y);
    });
  }
  function reset() {
    pause();
    reward.update(false);
    showFlower(0);
    tracker = new PatchTracker(buffer.width,buffer.height);
    cycle = null;
    lastGood = null;
    lostAt = null;
    toggle.disabled = true;
    calibrateAt = performance.now()+800;
    badge.textContent = '自动校准中';
    drawMarkers();
    tell('请把一条腿放平并对准画面中央，两边留出固定背景。系统会自动取点。');
  }
  function calibrate(now) {
    if (now<calibrateAt) return;
    calibrateAt = now+800;
    const {width,height} = buffer;
    const pick = (left,right,minY,maxY,limit) => {
      const candidates = [];
      for (let y=Math.round(minY*height);y<maxY*height;y+=4) {
        for (let x=Math.round(left*width);x<right*width;x+=4) {
          const patch = tracker.patch(gray,x,y);
          const dx = Math.abs(patch[25]-patch[23]);
          const dy = Math.abs(patch[31]-patch[17]);
          candidates.push({x,y,score:Math.min(dx,dy)});
        }
      }
      let added = 0;
      for (const {x,y,score} of candidates.sort((a,b)=>b.score-a.score)) {
        if (score>=8 && tracker.add(gray,x,y) && ++added===limit) break;
      }
      return added;
    };
    const left = pick(.08,.28,.12,.86,3);
    const right = pick(.72,.92,.12,.86,3);
    tracker.backgroundCount = left+right;
    if (!left || !right || left+right<3 || pick(.40,.60,.30,.78,4)<3) {
      tracker.points.length = 0;
      tell('自动校准暂未找到足够的纹理。请让腿靠画面中央，左右留出清楚的固定背景。');
      return;
    }
    drawMarkers();
    badge.textContent = '自动校准完成';
    tell('校准完成。保持腿平放，点「开始计时」。');
  }
  function interruption(issue) {
    const now = performance.now();
    lostAt ??= now;
    reward.update(false);
    showFlower(0);
    if (now-lostAt>450) cycle = null;
    lastGood = null;
    badge.textContent = '追踪不稳';
    toggle.disabled = !running();
    showStats(exercise.elapsed,exercise.count,'追踪不稳');
    const hint = issue==='frame' ? '摄像头画面暂未更新。请检查预览是否还在动。' :
      issue==='leg' ? '腿部追踪中断。请让腿留在画面中央，放平后可重新校准。' :
      '固定背景不足或画面变化过大。请把镜头稍微拉远，让腿两侧留出固定背景。';
    tell(hint+'若持续出现，请点「重新校准」。');
  }
  function update() {
    if (done) return;
    const now = performance.now();
    if (camera.readyState<2 || camera.currentTime===videoTime) {
      if (tracker.points.length>=5 && now-lastFrame>350) interruption('frame');
      return;
    }
    lastFrame = now;
    videoTime = camera.currentTime;
    ctx.drawImage(camera,0,0,buffer.width,buffer.height);
    const pixels = ctx.getImageData(0,0,buffer.width,buffer.height).data;
    gray = Uint8Array.from({length:pixels.length/4},(_,i)=>
      (pixels[i*4]*77+pixels[i*4+1]*150+pixels[i*4+2]*29)>>8);
    if (tracker.points.length===0) {calibrate(now);return;}
    const displacement = tracker.update(gray);
    if (displacement===null) {interruption(tracker.issue);return;}
    if (lostAt!==null) {
      const resumed = cycle && now-lostAt<=450 &&
        (cycle.phase==='ready' ||
          ((cycle.phase==='hold' || cycle.phase==='return') && displacement>=cycle.activation));
      if (resumed) {
        if (cycle.reachedAt!==null) cycle.reachedAt += now-cycle.last;
        cycle.last = now-1;
      } else cycle = null;
      lostAt = null;
    }
    const recovered = badge.textContent === '追踪不稳';
    drawMarkers();
    badge.textContent = running() ? '局部追踪' : '自动校准完成';
    toggle.disabled = false;
    if (!running() || now<restUntil) {
      cycle = null;
      lastGood = null;
      if (now<restUntil) showStats(exercise.elapsed,exercise.count,'休息',(restUntil-now)/1000);
      if (!running() && recovered) {
        showStats(exercise.elapsed,exercise.count,'待开始');
        tell('已恢复追踪。请保持腿平放，点「开始计时」。');
      }
      return;
    }
    const holdMs = Math.min(60,Math.max(1,Number(el('real-hold').value)||5))*1000;
    cycle ??= new LocalMotionCycle({activation:.065,neutral:.025,holdMs});
    const previous = cycle.count;
    const result = cycle.update({time:now,displacement,reliable:true});
    if (lastGood!==null && now-lastGood<=350 && result.qualified) exercise.elapsed += now-lastGood;
    lastGood = result.qualified ? now : null;
    showFlower(result.phase==='await-neutral' ? 0 : Math.min(45,45*displacement/.065));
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
  el('preview').classList.add('local-preview');
  const timer = setInterval(update,50);
  return {reset,stop(){
    clearInterval(timer);
    markers.style.height = '';
    markerContext.clearRect(0,0,markers.width,markers.height);
    el('preview').classList.remove('local-preview');
  }};
}
