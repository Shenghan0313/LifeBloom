import {LocalMotionCycle} from './local-motion.mjs?v=background-consensus';

export function startLocalCamera({camera,el,reward,tell,showStats,exercise,showFlower,running,pause,complete}) {
  const buffer = document.createElement('canvas');
  buffer.width = 160;
  buffer.height = Math.max(48,Math.round(160*camera.videoHeight/camera.videoWidth));
  const ctx = buffer.getContext('2d',{willReadFrequently:true});
  let baseline, cycle, gray, restUntil = 0, done = false, lastGood = null, videoTime = -1;
  let lastFrame = performance.now(), calibrateAt, lostAt = null;
  const toggle = el('real-toggle');
  const badge = el('pose-status');
  const markers = el('skeleton');
  const markerContext = markers.getContext('2d');
  function reset() {
    pause();
    reward.update(false);
    showFlower(0);
    baseline = cycle = lastGood = lostAt = null;
    toggle.disabled = true;
    calibrateAt = performance.now()+900;
    badge.textContent = '记录脚放平的画面';
    tell('请将脚放平，袜子放在画面中央，左右留出床面或固定背景。');
  }
  function footMovement() {
    const {width,height} = buffer;
    let center = 0, centerTotal = 0, sides = 0, sideTotal = 0;
    for (let y=Math.floor(height*.18);y<height*.84;y+=3) {
      for (let x=Math.floor(width*.08);x<width*.92;x+=3) {
        const index = y*width+x;
        const changed = Math.abs(gray[index]-baseline[index])>=28;
        if (x>width*.32 && x<width*.68) {
          center += Number(changed);
          centerTotal++;
        } else if (x<width*.24 || x>width*.76) {
          sides += Number(changed);
          sideTotal++;
        }
      }
    }
    const backgroundChange = sides/sideTotal;
    if (backgroundChange>.18) return null;
    return Math.max(0,center/centerTotal-backgroundChange);
  }
  function interruption(issue) {
    const now = performance.now();
    lostAt ??= now;
    reward.update(false);
    showFlower(0);
    cycle = null;
    lastGood = null;
    badge.textContent = '追踪不稳';
    toggle.disabled = !running();
    showStats(exercise.elapsed,exercise.count,'追踪不稳');
    const hint = issue==='frame' ? '摄像头画面暂未更新。请检查预览是否还在动。' :
      '固定背景不足或画面变化过大。请把镜头稍微拉远，让腿两侧留出固定背景。';
    tell(hint+'若持续出现，请点「重新校准」。');
  }
  function update() {
    if (done) return;
    const now = performance.now();
    if (camera.readyState<2 || camera.currentTime===videoTime) {
      if (baseline && now-lastFrame>350) interruption('frame');
      return;
    }
    lastFrame = now;
    videoTime = camera.currentTime;
    ctx.drawImage(camera,0,0,buffer.width,buffer.height);
    const pixels = ctx.getImageData(0,0,buffer.width,buffer.height).data;
    gray = Uint8Array.from({length:pixels.length/4},(_,i)=>
      (pixels[i*4]*77+pixels[i*4+1]*150+pixels[i*4+2]*29)>>8);
    if (!baseline) {
      if (now<calibrateAt) return;
      baseline = gray;
      badge.textContent = '自动校准完成';
      showStats(exercise.elapsed,exercise.count,'待开始');
      tell('已记录脚放平的画面。保持脚放平，点「开始计时」。');
      toggle.disabled = false;
      return;
    }
    const displacement = footMovement();
    if (displacement===null) {interruption('background');return;}
    if (lostAt!==null) {
      cycle = null;
      lostAt = null;
    }
    const recovered = badge.textContent === '追踪不稳';
    badge.textContent = running() ? '检测脚部变化' : '自动校准完成';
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
    cycle ??= new LocalMotionCycle({activation:.12,neutral:.045,holdMs:100});
    const previous = cycle.count;
    const result = cycle.update({time:now,displacement,reliable:true});
    if (lastGood!==null && now-lastGood<=350 && result.qualified) exercise.elapsed += now-lastGood;
    lastGood = result.qualified ? now : null;
    showFlower(result.phase==='await-neutral' ? 0 : Math.min(45,45*displacement/.12));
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
    const phase = {'await-neutral':'请先放平脚',ready:'等待抬脚',hold:'检测抬脚',return:'请放回床面'}[result.phase];
    showStats(exercise.elapsed,exercise.count,phase);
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
