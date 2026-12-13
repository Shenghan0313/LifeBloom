export const joints = [23, 24, 25, 26, 27, 28];
const legs = {left:[23,25,27], right:[24,26,28]};
const sub = (a,b) => [a.x-b.x,a.y-b.y,a.z-b.z];
const dot = (a,b) => a.reduce((sum,x,i)=>sum+x*b[i],0);
const norm = a => Math.hypot(...a);
const unit = a => a.map(x=>x/norm(a));
const cross = ([a,b,c],[d,e,f]) => [b*f-c*e,c*d-a*f,a*e-b*d];
const degrees = x => x*180/Math.PI;
const angle = (a,b) => degrees(Math.atan2(norm(cross(a,b)),dot(a,b)));

export function measure(points, side, image = points, polarity) {
  if (!joints.every(i => {
    const p = points?.[i], q = image?.[i];
    return p && q && [p.x,p.y,p.z,q.x,q.y,p.visibility,q.visibility].every(Number.isFinite)
      && Math.min(p.visibility,q.visibility) >= .65 && q.x > .015 && q.x < .985 && q.y > .015 && q.y < .985;
  })) return {error:'双侧髋、膝或踝缺失、遮挡或靠近画面边缘'};
  const other = side === 'left' ? 'right' : 'left';
  const [hip,knee,ankle] = legs[side].map(i=>points[i]);
  const [refHip,refKnee,refAnkle] = legs[other].map(i=>points[i]);
  const vectors = [sub(knee,hip),sub(ankle,knee),sub(refKnee,refHip),sub(refAnkle,refKnee)];
  if (vectors.some(v=>norm(v)<.08 || norm(v)>.75)) return {error:'三维肢段长度异常'};
  const active = sub(ankle,hip), reference = sub(refAnkle,refHip);
  const hips = sub(points[24],points[23]);
  const normal = cross(unit(hips),unit(reference));
  if (!Number.isFinite(norm(normal)) || norm(normal)<.55) return {error:'参考平面不稳定'};
  const sign = polarity ?? (normal[2]>0 ? -1 : 1);
  const up = unit(normal).map(x=>x*sign);
  const kneeAngle = 180-angle(vectors[0],vectors[1]);
  const refKneeAngle = 180-angle(vectors[2],vectors[3]);
  const elevation = degrees(Math.atan2(dot(active,up),dot(active,unit(reference))));
  const lateral = degrees(Math.asin(Math.min(1,Math.abs(dot(unit(active),unit(cross(up,reference)))))));
  const metrics = {elevation,kneeAngle,refKneeAngle,lateral,angleBetween:angle(active,reference), sign, lengths:vectors.map(norm)};
  if (Math.min(kneeAngle,refKneeAngle)<155) return {...metrics,error:'检测到屈膝或参考腿形状不稳定'};
  if (lateral>20 || Math.abs(elevation)>70) return {...metrics,error:'腿部方向异常，请检查侧移与构图'};
  return metrics;
}

export const flowerMapping = [[0,0],[10,5],[20,6],[30,7],[35,8],[40,9],[45,null]];
export function flowerTime(angle, target, duration) {
  const normalized = Math.max(0,Math.min(45,angle*45/target));
  const end = Math.max(0,duration-.001);
  const i = flowerMapping.findIndex(([a])=>a>=normalized);
  if (i<=0) return 0;
  const [a,start] = flowerMapping[i-1];
  const [b,stop] = flowerMapping[i];
  const first = Math.min(start,end), last = Math.min(stop ?? end,end);
  return first+(last-first)*(normalized-a)/(b-a);
}

export function alternatingProgress(repetitions, goal) {
  const pairs = Math.floor(repetitions/2);
  const groups = Math.floor(pairs/10);
  return {side:repetitions%2===0 ? '左腿' : '右腿',rounds:pairs%10,groups,done:groups>=goal};
}

export const demoSeconds = {rise:5,hold:5,lower:3,rest:3};
export function demoPose(elapsed) {
  const {rise,hold,lower,rest} = demoSeconds;
  const action = rise+hold+lower;
  const count = Math.floor((elapsed+rest)/(action+rest));
  let position = elapsed%(action+rest);
  const pose = (angle,phase,remaining)=>({angle,phase,remaining,count});
  if (position<rise) return pose(45*position/rise,'rise',rise-position);
  position -= rise;
  if (position<hold) return pose(45,'hold',hold-position);
  position -= hold;
  if (position<lower) return pose(45*(1-position/lower),'lower',lower-position);
  return pose(0,'rest',rest-(position-lower));
}

export class Trial {
  count = 0;
  since = null;
  last = null;
  ready = false;
  remaining = 0;
  update(angle, time, target, seconds) {
    if (angle === null || (this.last !== null && time-this.last > 350)) {
      this.since = null;
      this.ready = false;
    }
    this.last = time;
    if (angle !== null && this.ready && angle <= 4) {
      this.count++;
      this.ready = false;
    }
    if (angle !== null && angle >= target && !this.ready) {
      this.since ??= time;
      this.ready = time-this.since >= seconds*1000;
    } else {
      this.since = null;
    }
    this.remaining = this.ready ? 0 : Math.max(0,seconds - (this.since===null ? 0 : (time-this.since)/1000));
  }
}

export class CameraExercise extends Trial {
  elapsed = 0;
  lastReliable = null;
  armed = false;
  update(angle,time,target=45,seconds=5) {
    const gap = this.lastReliable===null ? 0 : time-this.lastReliable;
    if (angle===null || gap>350) {
      this.armed = false;
      this.lastReliable = null;
      super.update(null,time,target,seconds);
      if (angle===null) return;
    }
    if (this.armed) this.elapsed += gap;
    if (angle<=4) this.armed = true;
    this.lastReliable = time;
    super.update(this.armed ? angle : null,time,target,seconds);
  }
}

