// Displacement is signed and normalized to the calibrated reference region.
// The tracking adapter supplies it after estimating camera motion.
export class LocalMotionCycle {
  constructor({activation, neutral, holdMs}) {
    if (!(activation > neutral && neutral >= 0 && holdMs >= 0)) {
      throw new RangeError('Invalid local motion thresholds');
    }
    this.activation = activation;
    this.neutral = neutral;
    this.holdMs = holdMs;
  }

  count = 0;
  phase = 'await-neutral';
  last = null;
  reachedAt = null;

  update({time, displacement, reliable}) {
    const interrupted = this.last !== null && (time <= this.last || time-this.last > 350);
    this.last = Number.isFinite(time) ? time : null;
    if (!reliable || !Number.isFinite(displacement) || this.last === null || interrupted) {
      this.phase = 'await-neutral';
      this.reachedAt = null;
      return {count:this.count, qualified:false, phase:this.phase};
    }

    const atNeutral = Math.abs(displacement) <= this.neutral;
    const atTarget = displacement >= this.activation;
    if (atNeutral) {
      if (this.phase === 'return') this.count++;
      this.phase = 'ready';
      this.reachedAt = null;
    } else if (this.phase !== 'await-neutral' && this.phase !== 'return') {
      if (!atTarget) {
        this.phase = 'ready';
        this.reachedAt = null;
      } else {
        this.reachedAt ??= time;
        this.phase = time-this.reachedAt >= this.holdMs ? 'return' : 'hold';
      }
    }
    return {count:this.count, qualified:atTarget && this.phase !== 'await-neutral', phase:this.phase};
  }
}

// Translation-only matching against fixed calibration patches.
export class PatchTracker {
  constructor(width,height) {
    this.width = width;
    this.height = height;
    this.points = [];
  }

  patch(frame,x,y) {
    if (x<3 || y<3 || x>=this.width-3 || y>=this.height-3) return null;
    const values = [];
    for (let dy=-3;dy<=3;dy++) {
      for (let dx=-3;dx<=3;dx++) values.push(frame[(y+dy)*this.width+x+dx]);
    }
    return values;
  }

  add(frame,x,y) {
    this.calibrationIssue = 0;
    const values = this.patch(frame,x,y);
    if (!values || Math.max(...values)-Math.min(...values)<35) return false;
    const aligned = this.points.map(point=>this.match(frame,point));
    this.calibrationIssue = aligned.findIndex(point=>!point)+1;
    if (this.calibrationIssue) return false;
    if (aligned.some(point=>Math.hypot(x-point.x,y-point.y)<16)) return false;
    aligned.forEach(({x,y},i)=>{
      this.points[i] = {x,y,originX:x,originY:y,values:this.patch(frame,x,y)};
    });
    this.points.push({x,y,originX:x,originY:y,values});
    return true;
  }

  match(frame,point,radius=9) {
    let best, score = Infinity, distance = Infinity;
    for (let y=point.y-radius;y<=point.y+radius;y++) {
      for (let x=point.x-radius;x<=point.x+radius;x++) {
        const patch = this.patch(frame,x,y);
        if (!patch) continue;
        const difference = patch.reduce((sum,value,i)=>sum+Math.abs(value-point.values[i]),0)/patch.length;
        const offset = (x-point.x)**2 + (y-point.y)**2;
        if (difference<score || (difference===score && offset<distance)) {
          score = difference;
          distance = offset;
          best = {x,y};
        }
      }
    }
    if (score>18 || !best) return null;
    return best;
  }

  update(frame) {
    if (this.points.length>=5) return this.updateRegion(frame);
    this.issue = null;
    if (this.points.length!==3) return null;
    const found = this.points.map((point,index)=>
      this.match(frame,point) ?? (index===0 ? this.match(frame,point,19) : null));
    const missing = found.findIndex(point=>!point);
    if (missing!==-1) {
      this.issue = missing+1;
      return null;
    }
    const [target,first,second] = found.map(({x,y},i)=>({
      x:x-this.points[i].originX,y:y-this.points[i].originY,
    }));
    const shiftX = (first.x+second.x)/2, shiftY = (first.y+second.y)/2;
    if (Math.hypot(first.x-second.x,first.y-second.y)>4 || Math.hypot(shiftX,shiftY)>14) {
      this.issue = 'background';
      return null;
    }
    for (const [i,point] of found.entries()) Object.assign(this.points[i],point);
    return Math.hypot(target.x-shiftX,target.y-shiftY)/this.width;
  }

  updateRegion(frame) {
    const background = this.points.slice(0,this.backgroundCount);
    const legs = this.points.slice(this.backgroundCount);
    this.issue = 'background';
    const anchors = background.flatMap(point=>{
      const match = this.match(frame,point);
      return match ? [{point,match,x:match.x-point.originX,y:match.y-point.originY}] : [];
    });
    const stable = anchors.map(point=>anchors.filter(other=>
      Math.hypot(point.x-other.x,point.y-other.y)<=4)).sort((a,b)=>b.length-a.length)[0];
    if (!stable || stable.length<3 || stable.length<=anchors.length/2) return null;
    const shiftX = stable.reduce((sum,p)=>sum+p.x,0)/stable.length;
    const shiftY = stable.reduce((sum,p)=>sum+p.y,0)/stable.length;
    if (Math.hypot(shiftX,shiftY)>14) return null;
    stable.forEach(({point,match})=>Object.assign(point,match));
    const matches = legs.flatMap(point=>{
      const match = this.match(frame,point) ?? this.match(frame,point,19);
      if (!match) return [];
      Object.assign(point,match);
      return [{x:match.x-point.originX-shiftX,y:match.y-point.originY-shiftY}];
    });
    this.issue = 'leg';
    const agreement = matches.map(point=>matches.filter(other=>
      Math.hypot(point.x-other.x,point.y-other.y)<=5)).sort((a,b)=>b.length-a.length)[0];
    if (!agreement || agreement.length<Math.floor(legs.length/2)+1) return null;
    this.issue = null;
    return Math.hypot(agreement.reduce((sum,p)=>sum+p.x,0),
      agreement.reduce((sum,p)=>sum+p.y,0))/(agreement.length*this.width);
  }
}
