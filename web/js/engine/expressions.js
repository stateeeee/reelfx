// Espressioni AE dei template TXTFX tradotte a mano (SPEC §4, kind "fn").
// Firma: (ctx) => valore. ctx = { time, value, inPoint, textIndex, textTotal, selectorValue,
//                                frameDuration, key(i)->{time,value}, numKeys }
// Le operazioni tra array dell'engine ExtendScript sono vettoriali: qui sono riprodotte componente per componente.

const vmap = (v, f) => (Array.isArray(v) ? v.map(f) : f(v));

// linear(t, tMin, tMax, v1, v2) di AE (clamp agli estremi)
function linear(t, tMin, tMax, a, b) {
  if (t <= tMin) return a;
  if (t >= tMax) return b;
  const u = (t - tMin) / (tMax - tMin);
  return Array.isArray(a) ? a.map((x, i) => x + (b[i] - x) * u) : a + (b - a) * u;
}

// "delay = D; myDelay = delay*textIndex; t = (time - inPoint) - myDelay;
//  if (t >= 0){ s = amplitude*Math.cos(freq*t*2*PI)/Math.exp(decay*t); [s,s] } else { value }"
function cosBounce(delay, freq, amplitude, decay) {
  return (ctx) => {
    const t = (ctx.time - ctx.inPoint) - delay * ctx.textIndex;
    if (t >= 0) {
      const s = amplitude * Math.cos(freq * t * 2 * Math.PI) / Math.exp(decay * t);
      return [s, s];
    }
    return ctx.value;
  };
}

// "retard = textIndex*thisComp.frameDuration*R; t = time - (inPoint + retard);
//  startVal=[100,100,100]; endVal=[0,0,0];
//  if (t < duration) linear(t,0,duration,startVal,endVal)
//  else { amp=(endVal-startVal)/duration; w=freq*PI*2; endVal + amp*(sin((t-duration)*w)/exp(decay*(t-duration))/w) }"
function springIn(freq, decay, duration, retardFrames) {
  const startVal = [100, 100, 100];
  const endVal = [0, 0, 0];
  return (ctx) => {
    const retard = ctx.textIndex * ctx.frameDuration * retardFrames;
    const t = ctx.time - (ctx.inPoint + retard);
    if (t < duration) return linear(t, 0, duration, startVal, endVal);
    const w = freq * Math.PI * 2;
    const k = Math.sin((t - duration) * w) / Math.exp(decay * (t - duration)) / w;
    return endVal.map((e, i) => e + ((e - startVal[i]) / duration) * k);
  };
}

// "[startScale - time * speed, startScale - time * speed]"
function scaleDrift(startScale, speed) {
  return (ctx) => {
    const s = startScale - ctx.time * speed;
    return [s, s];
  };
}

export const EXPRESSIONS = {
  scaleDrift_100_2: scaleDrift(100, 2),
  scaleDrift_206_4: scaleDrift(206, 4),
  cosBounce_d04_f3_a20_k8: cosBounce(0.04, 3, 20, 8.0),
  cosBounce_d05_f2_a80_k9: cosBounce(0.05, 2, 80, 9.0),
  springIn_f3_k7_d010_r02: springIn(3, 7, 0.10, 0.2),
  springIn_f15_k5_d025_r1: springIn(1.5, 5, 0.25, 1),
};

// ---- plugin Flow: customBezier(t, tMin, tMax, value1, value2, bezierPoints) — porting letterale
function flowH(f, g) {
  const x = 3 * g[0];
  const j = 3 * (g[2] - g[0]) - x;
  const k = 1 - x - j;
  const l = 3 * g[1];
  const m = 3 * (g[3] - g[1]) - l;
  const n = 1 - l - m;
  let d = f;
  for (let i = 0; i < 5; i++) {
    const z = d * (x + d * (j + d * k)) - f;
    if (Math.abs(z) < 1e-3) break;
    d -= z / (x + d * (2 * j + 3 * k * d));
  }
  return d * (l + d * (m + d * n));
}

export function customBezier(t, tMin, tMax, value1, value2, pts) {
  const b = tMax - tMin;
  const c = Math.min(1, Math.max(0, (t - tMin) / b));
  const h = flowH(c, pts);
  if (Array.isArray(value1)) return value1.map((v1, i) => (value2[i] - v1) * h + v1);
  return (value2 - value1) * h + value1;
}

// Template Flow: tra key(i) e key(i+1) interpola con customBezier; fuori dalle key = valore (keyframe);
// senza key anima da value a value*2 tra t=1 e t=2 (comportamento letterale dell'espressione).
export function flowBezier(pts, time, keys, valueAtTime) {
  const numKeys = keys ? keys.length : 0;
  if (numKeys > 0) {
    let idx = 0; // indice 1-based dell'ultima key con time <= t (0 = prima della prima)
    for (let i = 0; i < numKeys; i++) if (keys[i].t <= time) idx = i + 1;
    if (idx === 0 || idx === numKeys) return valueAtTime;
    const a = keys[idx - 1];
    const b = keys[idx];
    return customBezier(time, a.t, b.t, a.v, b.v, pts);
  }
  const v = valueAtTime;
  return customBezier(time, 1, 2, v, vmap(v, (x) => x * 2), pts);
}
