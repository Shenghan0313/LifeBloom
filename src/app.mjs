import {joints,measure,flowerTime,Trial,alternatingProgress,demoPose,demoSeconds,CameraExercise} from './core.mjs';
import {VideoReward} from './reward.mjs';
import {startLocalCamera} from './local-camera.mjs?v=foot-cycle';

const el = id => document.getElementById(id);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function animateEntrance(targets, duration) {
  const gsap = window.gsap;
  if (!gsap || reducedMotion.matches) return;
  gsap.fromTo(targets, {opacity:0,y:10}, {
    opacity:1,y:0,duration,ease:'power2.out',stagger:.055,
    overwrite:true,clearProps:'opacity,transform',
  });
}

animateEntrance('.hero > div, .mode-switch button', .32);
const flower = el('flower'), camera = el('camera'), canvas = el('skeleton');
const rewardVideo = el('reward-video');
const reward = new VideoReward(rewardVideo,()=>rewardMessage('无法自动播放。请重新选择可在本机播放的视频。'));
let rewardUrl, restUntil = 0, trainingComplete = false;
let localCamera;
function rewardMessage(message) {
  if (el('reward-status').textContent!==message) el('reward-status').textContent = message;
}
rewardVideo.addEventListener('ended',()=>rewardMessage('奖励视频已播完。'));
rewardVideo.addEventListener('error',()=>rewardMessage('无法读取视频。请尝试浏览器支持的 MP4 文件。'));
el('reward-file').onchange = event => {
  const file = event.target.files[0];
  if (!file) return;
  reward.update(false);
  if (rewardUrl) URL.revokeObjectURL(rewardUrl);
  rewardUrl = URL.createObjectURL(file);
  rewardVideo.src = rewardUrl;
  if (mode==='real') { rewardVideo.hidden = false; flower.hidden = true; }
  rewardMessage(file.name);
};
const flowerCanvas = flower.getContext('2d');
const flowerSheets = Array.from({length:12},()=>new Image());
const flowerDuration = 12, flowerFrames = 144, flowerColumns = 4, framesPerSheet = 12;
let displayedFrame = -1;
const context = canvas.getContext('2d');
let mode, run = 0, stream, model, frame = 0, staleTimer, orientation;
let samples = [], baseline, filtered, lastFrame, lastInference, lastDebug;
let trial, paused, flowerAngle = 0, flowerTarget = 45;
let startedAt, recordId, savedGroups;
let demoElapsed = 0, demoStarted = null;
let exercise, exerciseStarted, exercising = false, simElapsed = 0, simLast = null;
const recordKey = 'life-bloom-simulation-records';
const realRecordKey = 'life-bloom-camera-records';
const phaseLabel = {rise:'抬高',hold:'保持',lower:'放下',rest:'休息'};
const tell = text => { if (el('status').textContent !== text) el('status').textContent = text; };

const demoSteps = Object.entries(demoSeconds).map(([phase,seconds])=>{
  const step = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = phaseLabel[phase];
  const time = document.createElement('strong');
  time.textContent = `${seconds} 秒`;
  step.append(label,time);
  el('demo-stages').append(step);
  return [phase,step];
});
let highlightedPhase;
function highlight(phase) {
  if (highlightedPhase===phase) return;
  highlightedPhase = phase;
  for (const [name,step] of demoSteps) {
    if (name===phase) step.setAttribute('aria-current','step');
    else step.removeAttribute('aria-current');
  }
}
function formatTime(ms) {
  const seconds = Math.floor(ms/1000);
  return [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function showStats(ms,count,phase,remaining=null) {
  for (const [id,value] of Object.entries({
    elapsed:formatTime(ms),repetitions:`${count} 次`,phase,
    'phase-left':remaining===null ? '—' : `${Math.ceil(remaining)} 秒`,
  })) if (el(id).textContent!==value) el(id).textContent = value;
}
function readCameraRecords() { return JSON.parse(localStorage.getItem(realRecordKey) || '[]'); }
function renderCameraRecords() {
  try {
    const records = readCameraRecords();
    const total = records.reduce((sum,record)=>sum+record.elapsed,0);
    el('real-record-total').textContent = records.length ? `累计有效时长 ${formatTime(total)}` : '暂无摄像头训练记录。';
    const date = new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short'});
    el('real-records').replaceChildren(...records.map(record=>{
      const item = document.createElement('li');
      item.textContent = `${date.format(record.date)} · 有效时长 ${formatTime(record.elapsed)} · ${record.count} 次`;
      return item;
    }));
  } catch {
    el('real-record-total').textContent = '本地摄像头训练记录无法读取。';
  }
}
function saveCameraExercise() {
  if (!exercise || (!exercise.elapsed && !exercise.count)) return;
  try {
    const records = readCameraRecords();
    records.unshift({date:exerciseStarted,elapsed:exercise.elapsed,count:exercise.count});
    localStorage.setItem(realRecordKey,JSON.stringify(records));
    renderCameraRecords();
  } catch {
    el('real-record-total').textContent = '浏览器无法保存本次摄像头训练记录。';
  }
}
renderCameraRecords();

function renderRecords() {
  const list = el('records');
  list.replaceChildren();
  try {
    const records = JSON.parse(localStorage.getItem(recordKey) || '[]');
    el('record-status').textContent = records.length ? '本设备最近的模拟训练' : '暂无模拟记录。完成一组后自动保存。';
    const date = new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short'});
    for (const record of records) {
      const item = document.createElement('li');
      item.textContent = `${date.format(record.startedAt)} · 完成 ${record.groups} / ${record.goal} 组`;
      list.append(item);
    }
  } catch {
    el('record-status').textContent = '本地模拟记录目前无法读取。';
  }
}
function saveProgress(groups,goal) {
  savedGroups = groups;
  try {
    const records = JSON.parse(localStorage.getItem(recordKey) || '[]');
    localStorage.setItem(recordKey,JSON.stringify([{id:recordId,startedAt,groups,goal},
      ...records.filter(record=>record.id!==recordId)].slice(0,30)));
    renderRecords();
  } catch {
    el('record-status').textContent = '浏览器无法保存本地记录。本次进度仍可在训练页面查看。';
  }
}
renderRecords();

function seekFlower(angle,target=45) {
  flowerAngle = angle;
  flowerTarget = target;
  if (!flowerCanvas) return;
  const requested = mode === 'demo'
    ? angle/45*flowerDuration
    : flowerTime(angle,target,flowerDuration);
  const frameIndex = Math.max(0,Math.min(flowerFrames-1,Math.floor(requested/flowerDuration*flowerFrames)));
  const sheet = flowerSheets[Math.floor(frameIndex/framesPerSheet)];
  if (!sheet.naturalWidth) return;
  if (frameIndex===displayedFrame) return;
  displayedFrame = frameIndex;
  const {width,height} = flower;
  const localFrame = frameIndex%framesPerSheet;
  const column = localFrame%flowerColumns, row = Math.floor(localFrame/flowerColumns);
  flowerCanvas.drawImage(sheet,column*width,row*height,width,height,0,0,width,height);
}
function updateDemoButton() {
  el('demo-play').disabled = flowerSheets.some(sheet=>!sheet.naturalWidth);
}
let flowerLoadTimer;
function loadFlowerFrames(retry=false) {
  clearTimeout(flowerLoadTimer);
  el('flower-retry').hidden = true;
  el('flower-error').textContent = '正在加载花朵画面…';
  const stalled = ()=>{
    el('flower-error').textContent = '部分花朵画面暂未下载完成。';
    el('flower-retry').hidden = false;
  };
  flowerLoadTimer = setTimeout(stalled,15000);
  for (const [index,sheet] of flowerSheets.entries()) {
    if (sheet.naturalWidth) continue;
    sheet.onload = ()=>{
      if (displayedFrame<0 && flowerSheets[0].naturalWidth) {
        const requestedAngle = flowerAngle, requestedTarget = flowerTarget;
        seekFlower(0);
        flowerAngle = requestedAngle;
        flowerTarget = requestedTarget;
      }
      seekFlower(flowerAngle,flowerTarget);
      updateDemoButton();
      if (!el('demo-play').disabled) {
        clearTimeout(flowerLoadTimer);
        el('flower-error').textContent = '';
        el('flower-retry').hidden = true;
      }
    };
    sheet.onerror = stalled;
    const sheetNumber = String(index+1).padStart(2,'0');
    sheet.src = `./assets/bloom-hd-${sheetNumber}.webp${retry ? '?retry='+Date.now() : ''}`;
  }
}
el('flower-retry').onclick = ()=>loadFlowerFrames(true);
loadFlowerFrames();

function stopCamera() {
  localCamera?.stop();
  localCamera = undefined;
  el('tracking-mode').disabled = false;
  reward.update(false);
  run++;
  cancelAnimationFrame(frame);
  clearInterval(staleTimer);
  stream?.getTracks().forEach(track=>track.stop());
  stream = undefined;
  camera.srcObject = null;
  model?.close();
  model = undefined;
  el('preview').hidden = true;
  el('start').disabled = false;
  el('switch-camera').hidden = true;
  el('zero').disabled = true;
  el('real-toggle').disabled = true;
  el('camera-side').disabled = false;
  el('camera-source').textContent = '';
  el('orientation').textContent = '读取手机姿态';
  orientation = undefined;
  window.removeEventListener('deviceorientation',readOrientation);
}
function selectMode(next) {
  if (mode===next) return;
  if (mode==='real') saveCameraExercise();
  stopCamera();
  mode = next;
  rewardVideo.hidden = next!=='real' || !rewardUrl;
  flower.hidden = !rewardVideo.hidden;
  el('countdown-card').hidden = next==='real';
  el('calibration-card').hidden = next!=='real';
  for (const name of ['demo','sim','real']) el(name).setAttribute('aria-pressed',String(name===next));
  el('session').hidden = !next;
  if (next) animateEntrance(el('session'), .24);
  el('camera-controls').hidden = next !== 'real';
  el('camera-entry').hidden = next !== 'real';
  el('sim-controls').hidden = next !== 'sim';
  el('demo-controls').hidden = next !== 'demo';
  el('demo-play').hidden = next !== 'demo';
  el('pause').hidden = next !== 'sim';
  el('real-toggle').hidden = next !== 'real';
  el('counter').hidden = next !== 'sim';
  el('debug').hidden = next !== 'real';
  el('debug').open = false;
  el('diagnostics').textContent = '';
  el('mode').textContent = next === 'demo' ? '动作示范' : next === 'sim' ? '模拟训练 · 滑块数据' : '真实摄像头 · 识别验证';
  el('angle').textContent = '—';
  el('time-label').textContent = next==='real' ? '有效时长' : next==='demo' ? '示范时长' : '模拟时长';
  showStats(0,0,'待开始');
  seekFlower(0);
  if (next === 'sim') {
    simElapsed = 0;
    simLast = null;
    trial = new Trial();
    startedAt = Date.now();
    recordId = `${startedAt}-${crypto.getRandomValues(new Uint32Array(1))[0]}`;
    savedGroups = 0;
    el('group-goal').disabled = false;
    el('slider').disabled = false;
    el('pause').disabled = false;
    el('slider').value = '0';
    paused = false;
    el('pause').textContent = '暂停模拟';
    frame = requestAnimationFrame(simulate);
  }
  if (next === 'real') {
    restUntil = 0;
    trainingComplete = false;
    if (rewardUrl && rewardVideo.readyState) rewardVideo.currentTime = 0;
    rewardMessage(rewardUrl ? el('reward-file').files[0]?.name || '本地视频' : '使用内置花朵视频');
    const handheld = navigator.userAgentData?.mobile ||
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
    el('camera-side').value = handheld ? 'environment' : 'user';
    exercise = new CameraExercise();
    exerciseStarted = null;
    exercising = false;
    filtered = undefined;
    el('real-toggle').textContent = '开始计时';
    tell('开启摄像头后，将双腿平放，让双侧髋、膝、踝入镜。');
  }
  if (next === 'demo') {
    updateDemoButton();
    demoElapsed = 0;
    demoStarted = null;
    el('demo-play').textContent = '播放示范';
    drawDemoFigure(0);
    highlight(null);
    el('angle').textContent = '0° 示范';
    tell('点击播放，查看抬高、保持、放下和平放的完整动作。');
  }
}
el('real').onclick = ()=>selectMode('real');
el('sim').onclick = ()=>selectMode('sim');
el('demo').onclick = ()=>selectMode('demo');
el('stop').onclick = ()=>selectMode(undefined);
window.addEventListener('pagehide',()=>selectMode(undefined));
document.addEventListener('visibilitychange',()=>{
  if (document.hidden && mode === 'demo') pauseDemo();
  if (document.hidden && mode === 'real') {
    exercising = false;
    if (exerciseStarted) el('real-toggle').textContent = '继续计时';
    stopCamera();
    invalidate('页面已离开前台。返回后请重新开启摄像头。');
  }
  if (document.hidden && mode === 'sim') {
    paused = true;
    simLast = null;
    trial.update(null,performance.now(),45,5);
    el('pause').textContent = '继续模拟';
  }
});

function drawDemoFigure(angle) {
  const ctx = el('demo-figure').getContext('2d');
  if (!ctx) return;
  const hipX = 288, hipY = 172, length = 192;
  const endpoint = (degrees, distance) => {
    const radians = degrees*Math.PI/180;
    return [hipX+distance*Math.cos(radians),hipY-distance*Math.sin(radians)];
  };
  function line(points, color, width) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.clearRect(0,0,640,215);
  ctx.lineCap = 'round';
  line([[95,190],[537,190]],'#a9b6a7',6);
  ctx.font = '16px system-ui';
  ctx.fillStyle = '#385448';
  for (const degrees of [0,30,45]) {
    const end = endpoint(degrees, length+18);
    ctx.setLineDash([5,7]);
    line([[hipX,hipY],end],'#859287',1);
    ctx.setLineDash([]);
    ctx.fillText(`${degrees}°`,end[0]+7,end[1]+5);
  }
  ctx.beginPath();
  ctx.arc(146,165,17,0,2*Math.PI);
  ctx.fillStyle = '#536e64';
  ctx.fill();
  line([[181,171],[hipX,hipY],[480,180],[484,168]],'#536e64',17);
  const foot = endpoint(angle,length);
  line([[hipX,hipY],foot,[foot[0]+2,foot[1]-14]],'#a34c65',13);
}

function pauseDemo() {
  if (demoStarted===null) return;
  demoElapsed += (performance.now()-demoStarted)/1000;
  demoStarted = null;
  cancelAnimationFrame(frame);
  el('demo-play').textContent = '继续示范';
  tell('示范已暂停。');
}
el('demo-play').onclick = ()=>{
  if (demoStarted!==null) { pauseDemo();return; }
  if (flowerSheets.some(sheet=>!sheet.naturalWidth)) return;
  demoStarted = performance.now();
  el('demo-play').textContent = '暂停示范';
  frame = requestAnimationFrame(showDemo);
};
function showDemo(time) {
  const elapsed = demoElapsed+Math.max(0,time-demoStarted)/1000;
  const {angle,phase,remaining,count} = demoPose(elapsed);
  drawDemoFigure(angle);
  seekFlower(angle);
  el('angle').textContent = `${Math.round(angle)}° 示范`;
  highlight(phase);
  showStats(elapsed*1000,count,phaseLabel[phase],remaining);
  const label = {rise:'伸直缓慢抬腿',hold:'保持',lower:'缓慢放下',rest:'平放休息'}[phase];
  tell(phase==='hold' || phase==='rest' ? `${label} · ${Math.ceil(remaining)} 秒` : label);
  frame = requestAnimationFrame(showDemo);
}

function cancelHold() { trial.update(null,performance.now(),45,5); }
el('target').oninput = cancelHold;
el('hold').oninput = cancelHold;
el('pause').onclick = ()=>{
  paused = !paused;
  simLast = null;
  trial.update(null,performance.now(),45,5);
  el('pause').textContent = paused ? '继续模拟' : '暂停模拟';
};
function simulate(time) {
  const target = Math.min(45,Math.max(30,Number(el('target').value)||45));
  const seconds = Math.min(60,Math.max(1,Number(el('hold').value)||5));
  const goal = Number(el('group-goal').value);
  let angle = Number(el('slider').value);
  if (!paused && !alternatingProgress(trial.count,goal).done) {
    if (simLast!==null) simElapsed += Math.min(time-simLast,350);
    simLast = time;
    const before = trial.count;
    trial.update(angle,time,target,seconds);
    if (trial.count!==before) {
      angle = 0;
      el('slider').value = '0';
      el('group-goal').disabled = true;
    }
    el('angle').textContent = `模拟 ${angle}°`;
    seekFlower(angle,target);
  }
  const {side,rounds,groups,done} = alternatingProgress(trial.count,goal);
  showStats(simElapsed,trial.count,done ? '已完成' : paused ? '已暂停' : trial.ready ? '放下' : angle>=target ? '保持' : '抬高',
    !paused && !done && angle>=target && !trial.ready ? trial.remaining : null);
  if (groups>savedGroups) saveProgress(groups,goal);
  el('counter').textContent = done ? `已完成 ${groups} / ${goal} 组` :
    `${side} · 本组 ${rounds} / 10 轮 · 已完成 ${groups} / ${goal} 组 · 剩余 ${trial.remaining.toFixed(1)} 秒`;
  if (done) {
    el('slider').disabled = true;
    el('pause').disabled = true;
  }
  tell(done ? '本次模拟训练完成。' : paused ? '模拟已暂停' : trial.ready ? `${side}保持完成，请缓慢放下。放下后换腿。` :
    angle>=target ? `${side}已达目标，请保持。` : `请抬起${side}，用滑块模拟动作。`);
  frame = requestAnimationFrame(simulate);
}

function resetCalibration() {
  samples = [];
  baseline = undefined;
  seekFlower(0);
  invalidate('请将双腿完整入镜并平放，稳定约 1 秒。');
}
el('side').onchange = resetCalibration;
el('zero').onclick = ()=>localCamera ? localCamera.reset() : resetCalibration();
el('real-target').onchange = el('real-hold').oninput = ()=>{
  reward.update(false);
  exercise?.update(null,performance.now());
  seekFlower(0);
};
el('real-toggle').onclick = ()=>{
  if (trainingComplete) return;
  exercising = !exercising;
  if (!exercising) reward.update(false);
  exerciseStarted ??= Date.now();
  exercise.update(null,performance.now());
  el('real-toggle').textContent = exercising ? '暂停计时' : '继续计时';
  showStats(exercise.elapsed,exercise.count,exercising ? '请先平放' : '已暂停');
};

function invalidate(reason) {
  reward.update(false);
  el('pose-status').textContent = '待识别';
  filtered = undefined;
  samples = [];
  el('angle').textContent = '—';
  if (mode==='real' && exercise) {
    el('real-toggle').disabled = !exercising;
    exercise.update(null,performance.now());
    showStats(exercise.elapsed,exercise.count,exercising ? '等待可靠识别' : exerciseStarted ? '已暂停' : '待开始');
  }
  tell(reason);
}
function overlay(points) {
  if (!context) return;
  if (canvas.width !== camera.videoWidth || canvas.height !== camera.videoHeight) {
    canvas.width = camera.videoWidth;
    canvas.height = camera.videoHeight;
  }
  const {width,height} = canvas;
  context.clearRect(0,0,width,height);
  if (!points) return;
  context.lineWidth = Math.max(2,width/160);
  for (const [a,b] of [[23,24],[23,25],[25,27],[24,26],[26,28]]) {
    if (!points[a] || !points[b]) continue;
    context.strokeStyle = Math.min(points[a].visibility,points[b].visibility)>=.65 ? '#8fffd0' : '#ffb569';
    context.beginPath();
    context.moveTo(points[a].x*width,points[a].y*height);
    context.lineTo(points[b].x*width,points[b].y*height);
    context.stroke();
  }
  for (const i of joints) {
    if (!points[i]) continue;
    const {x,y,visibility} = points[i];
    context.fillStyle = visibility>=.65 ? '#8fffd0' : '#ffb569';
    context.beginPath();
    context.arc(x*width,y*height,Math.max(3,width/100),0,Math.PI*2);
    context.fill();
  }
}

function processPose(image,world,time) {
  const metrics = measure(world,el('side').value,image,baseline?.sign);
  let reason = metrics.error;
  if (!image?.length) reason = '后续读数需要双侧髋、膝和踝。请将手机放稳，退远一点或从床侧取景，让两条腿和髋部同时入镜。';
  let raw;
  if (!reason && !baseline) {
    if (metrics.angleBetween > 12 || Math.min(metrics.kneeAngle,metrics.refKneeAngle)<165) {
      reason = '校准暂停，请让双腿并排平放。';
    } else {
      if (samples.length && (time-samples.at(-1).time>300 ||
          Math.abs(metrics.elevation-samples[0].angle)>5 || metrics.sign!==samples[0].sign)) samples = [];
      samples.push({time,angle:metrics.elevation,sign:metrics.sign});
      if (samples.length>=8 && time-samples[0].time>=1000) {
        baseline = {angle:samples.reduce((sum,s)=>sum+s.angle,0)/samples.length,sign:metrics.sign,lengths:metrics.lengths};
        samples = [];
      } else tell('正在校准，请保持双腿平放。');
    }
  }
  if (!reason && baseline) {
    if (metrics.lengths.some((length,i)=>Math.abs(length/baseline.lengths[i]-1)>.28)) {
      reason = '三维肢段与校准时差异较大，请调整手机位置并重新校准。';
    } else if (metrics.elevation-baseline.angle < -8) {
      reason = '参考腿可能移动，或相机位置偏离，请确认双腿后重新校准。';
    } else {
      raw = metrics.elevation-baseline.angle;
      filtered = filtered === undefined ? raw : filtered+.24*(raw-filtered);
      el('angle').textContent = `${Math.round(Math.max(0,filtered))}° 估算`;
      el('real-toggle').disabled = trainingComplete;
      el('pose-status').textContent = `${Math.round(Math.max(0,filtered))}° · 已识别`;
      if (exercising) {
        const target = Number(el('real-target').value);
        const reliableAngle = Math.max(0,filtered);
        if (time < restUntil) {
          reward.update(false);
          showStats(exercise.elapsed,exercise.count,'休息',(restUntil-time)/1000);
          tell('组内休息，请将腿放平。');
          return;
        }
        const qualified = raw>=target && reliableAngle>=target;
        reward.update(qualified);
        seekFlower(reliableAngle,target);
        el('pose-status').textContent = `${Math.round(reliableAngle)}° · ${qualified ? '达标' : '未达标'}`;
        const previousCount = exercise.count;
        const seconds = Math.min(60,Math.max(1,Number(el('real-hold').value)||5));
        exercise.update(qualified ? reliableAngle : Math.min(reliableAngle,target-.01),time,target,seconds);
        if (exercise.count!==previousCount) {
          const goal = Math.min(100,Math.max(1,Math.floor(Number(el('real-reps').value)||10)));
          const rest = Math.min(120,Math.max(0,Number(el('real-rest').value)||0));
          if (exercise.count>=goal) {
            reward.update(false);
            trainingComplete = true;
            exercising = false;
            el('real-toggle').disabled = true;
            el('real-toggle').textContent = '已完成';
            showStats(exercise.elapsed,exercise.count,'已完成');
            tell('已完成设定次数，请点击「结束测试」保存记录。');
            return;
          }
          if (rest>0) {
            restUntil = time+rest*1000;
            exercise.update(null,time,target,seconds);
          }
        }
        const phase = !exercise.armed ? '请先平放' : exercise.ready ? '放下' : qualified ? '保持' : '抬高';
        showStats(exercise.elapsed,exercise.count,phase,phase==='保持' ? exercise.remaining : null);
        tell(phase==='请先平放' ? '请先将训练侧腿放平，再开始抬高。' :
          phase==='放下' ? '保持完成，请缓慢放下。' :
          phase==='保持' ? '已达目标，请保持。' : '缓慢抬高至目标角度。');
      } else {
        showStats(exercise.elapsed,exercise.count,trainingComplete ? '已完成' : exerciseStarted ? '已暂停' : '已校准');
        tell(trainingComplete ? '已完成设定次数，请点击「结束测试」保存记录。' :
          exerciseStarted ? '计时已暂停。' : '校准完成。点「开始计时」，抬腿达标时播放视频。');
      }
    }
  }
  if (reason) invalidate(reason);
  if (el('debug').open && time-lastDebug>=180) {
    lastDebug = time;
    el('diagnostics').textContent = JSON.stringify({
      '状态': reason ?? (baseline ? '已校准' : '正在校准'),
      '估算角度（原始／滤波）':[raw ?? null,filtered ?? null],
      '膝角与参考数据':metrics,
      '手机姿态（仅诊断）':orientation ?? null,
      '花朵帧序号':displayedFrame,
      '髋膝踝（模型三维坐标及二维可见度）':joints.map(i=>({点:i,三维:world?.[i] ?? null,可见度:image?.[i]?.visibility ?? null})),
    },null,2);
  }
}

async function startCamera() {
  const attempt = ++run;
  el('start').disabled = true;
  el('camera-side').disabled = true;
  const simple = isLocalTracking();
  el('tracking-mode').disabled = true;
  const selected = el('camera-side').value;
  let step = '摄像头';
  try {
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) throw Error('请使用电脑 localhost 或手机上受信任的 HTTPS 地址。');
    if (selected === 'environment' && !navigator.mediaDevices.getSupportedConstraints().facingMode) {
      throw Error('此浏览器无法按前后方向选择摄像头，请按设备名称选择后置摄像头。');
    }
    tell('等待摄像头权限…');
    const source = selected.startsWith('device:')
      ? {deviceId:{exact:selected.slice(7)}}
      : {facingMode:selected === 'environment' ? {exact:'environment'} : {ideal:'user'}};
    const active = await navigator.mediaDevices.getUserMedia({audio:false,video:{
      ...source,width:{ideal:640},height:{ideal:480}
    }});
    if (attempt !== run) {active.getTracks().forEach(track=>track.stop()); return;}
    stream = active;
    const track = active.getVideoTracks()[0];
    if (selected === 'environment' && track.getSettings().facingMode === 'user') {
      throw Error('浏览器返回了前置摄像头，请按设备名称选择后置摄像头。');
    }
    const facing = track.getSettings().facingMode;
    const lens = facing==='environment' ? '后置' : facing==='user' ? '前置' : selected==='environment' ? '已请求后置' : '方向未知';
    const cameraNumber = track.label.match(/\bcamera\s*(\d+)/i)?.[1];
    el('camera-source').textContent = `当前使用：${lens}摄像头${cameraNumber===undefined ? '' : '（编号 '+cameraNumber+'）'}`;
    el('switch-camera').hidden = false;
    navigator.mediaDevices.enumerateDevices().then(devices=>{
      if (attempt !== run) return;
      const picker = el('camera-side');
      for (const option of [...picker.options].slice(2)) option.remove();
      for (const [index,device] of devices.filter(device=>device.kind==='videoinput' && device.deviceId).entries()) {
        const direction = /front|facing user|前置/i.test(device.label) ? '前置' :
          /back|rear|environment|后置/i.test(device.label) ? '后置' : '';
        const number = device.label.match(/\bcamera\s*(\d+)/i)?.[1] ?? index+1;
        picker.add(new Option(`${direction}摄像头（编号 ${number}）`,`device:${device.deviceId}`));
      }
      if ([...picker.options].some(option=>option.value===selected)) picker.value = selected;
    }).catch(()=>{});
    track.addEventListener('ended',()=>{
      if (attempt !== run) return;
      stopCamera();
      invalidate('摄像头连接已中断。');
    });
    camera.srcObject = active;
    await camera.play();
    if (attempt !== run) return;
    el('preview').hidden = false;
    if (simple) {
      localCamera = startLocalCamera({camera,el,reward,tell,showStats,exercise,showFlower:seekFlower,
        running:()=>exercising,
        pause:()=>{if (exercising) el('real-toggle').click();},
        complete:()=>{
          trainingComplete = true;
          exercising = false;
          reward.update(false);
          el('real-toggle').disabled = true;
          el('real-toggle').textContent = '已完成';
        },
      });
      return;
    }
    step = '模型';
    tell('正在加载本地 MediaPipe 模型…');
    const {FilesetResolver,PoseLandmarker} = await import('../vendor/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(new URL('../vendor/wasm',import.meta.url).href);
    if (attempt !== run) return;
    const detector = await PoseLandmarker.createFromOptions(files,{
      baseOptions:{modelAssetPath:new URL('../vendor/pose_landmarker_lite.task',import.meta.url).href,delegate:'CPU'},
      runningMode:'VIDEO',numPoses:1,minPoseDetectionConfidence:.5,minPosePresenceConfidence:.5,minTrackingConfidence:.5
    });
    if (attempt !== run) {detector.close(); return;}
    model = detector;
    el('zero').disabled = false;
    resetCalibration();
    lastFrame = -1;
    lastInference = performance.now();
    lastDebug = -Infinity;
    staleTimer = setInterval(()=>{
      if (performance.now()-lastInference>350) {
        overlay();
        invalidate('摄像头画面或识别已中断。');
        el('diagnostics').textContent = '摄像头画面或识别已中断。';
      }
    },200);
    function tick(time) {
      if (attempt !== run) return;
      if (camera.readyState>=2 && camera.currentTime!==lastFrame && time-lastInference>=80) {
        lastFrame = camera.currentTime;
        lastInference = time;
        try {
          const result = model.detectForVideo(camera,time);
          const image = result.landmarks[0], world = result.worldLandmarks[0];
          overlay(image);
          processPose(image,world,time);
        } catch (error) {
          stopCamera();
          invalidate('识别引擎中断，请重新开启摄像头。');
          el('diagnostics').textContent = String(error);
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  } catch (error) {
    if (attempt !== run) return;
    stopCamera();
    invalidate(step==='模型' ? (/\.github\.io$/i.test(location.hostname)
      ? '识别模型未能加载。请用手机系统浏览器刷新重试，或切换网络。'
      : '模型加载失败。请先运行 install-model.cmd，再重试。') :
      error.name==='NotAllowedError' ? '摄像头权限被拒绝，请在浏览器站点设置中允许摄像头。' :
      selected==='environment' && ['OverconstrainedError','NotFoundError'].includes(error.name)
        ? '浏览器没有找到可用的后置摄像头。若设备有后摄，可先用电脑选项开启，再从列表按设备名称选择。' :
      `摄像头无法开启。 ${error.message}`);
    el('diagnostics').textContent = String(error);
  }
}
el('start').onclick = startCamera;
const standardCameraGuidance = el('camera-guidance').textContent;
function isLocalTracking() {
  return el('tracking-mode').querySelector('input:checked')?.value==='local';
}
function updateTrackingMode() {
  const simple = isLocalTracking();
  el('real-hold').closest('label').hidden = simple;
  el('camera-guidance').textContent = simple
    ? '脚平放并把袜子对准画面中央，两边留出床面。校准后，抬脚再放回算一次。'
    : standardCameraGuidance;
  el('side').closest('label').hidden = simple;
  el('real-target').closest('label').hidden = simple;
}
el('tracking-mode').addEventListener('change',updateTrackingMode);
updateTrackingMode();
el('switch-camera').onclick = ()=>{
  exercising = false;
  stopCamera();
  if (exerciseStarted) el('real-toggle').textContent = '继续计时';
  resetCalibration();
  tell('请在上方选择摄像头，再点「开启摄像头」。换镜头后需重新平放校准。');
  el('camera-side').focus();
};

function readOrientation(event) {
  orientation = {alpha:event.alpha,beta:event.beta,gamma:event.gamma,absolute:event.absolute};
}
el('orientation').onclick = async ()=>{
  const attempt = run;
  const button = el('orientation');
  try {
    if (!window.DeviceOrientationEvent) throw Error();
    if (typeof DeviceOrientationEvent.requestPermission === 'function' &&
      await DeviceOrientationEvent.requestPermission() !== 'granted') throw Error();
    if (attempt !== run || mode !== 'real') return;
    window.addEventListener('deviceorientation',readOrientation);
    button.textContent = '已请求手机姿态数据';
  } catch {
    button.textContent = '手机姿态权限不可用';
  }
};

