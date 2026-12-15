export type LayoutTier = 'tall' | 'short' | 'wide';

export interface PrintLayoutItem {
  width: number;
  height: number;
  gap: number;
  centre: number; // running rail position at centre
  leading: number; // centre - width / 2
}

export interface RingLayout {
  W: number;
  H: number;
  tier: LayoutTier;
  S: number;
  H0: number;
  U: number;
  D: number;
  circumference: number;
  R: number;
  items: PrintLayoutItem[];
  dotPositions: number[]; // rail positions in [0, circumference)
  thumbW: number;
  thumbH: number;
  thumbGap: number;
  thumbOffsetY: number;
}

export interface SoftSpring {
  goal: number;
  x: number;
  v: number;
}

export interface PaperState {
  sway: number;
  swayV: number;
  flare: number;
  flareV: number;
  drawnSway: number;
  drawnFlare: number;
  hemLift: number;
}

export interface OpenBox {
  zoom: number;
  centreX: number;
  top: number;
}

export const FOV_DEG = 30;
export const TAN_HALF_FOV = Math.tan((FOV_DEG * Math.PI) / 360);
export const CLIP_NEAR = 20;
export const CLIP_FAR = 16000;
export const MIN_PITCH_RAD = (-78 * Math.PI) / 180;
export const MAX_PITCH_RAD = (84 * Math.PI) / 180;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

export function smoothstepRange(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  return smoothstep((x - edge0) / (edge1 - edge0));
}

export function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export function wrapMod(v: number, m: number): number {
  return ((v % m) + m) % m;
}

export function wrapSigned(v: number, m: number): number {
  const r = wrapMod(v + m * 0.5, m) - m * 0.5;
  return r;
}

/**
 * Standard CSS cubic-bezier(x1, y1, x2, y2) solved for x via Newton-Raphson + bisection fallback.
 */
export function makeCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (x: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;

  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-6) return sampleY(t);
      const dx = sampleDX(t);
      if (Math.abs(dx) < 1e-6) break;
      t = clamp(t - err / dx, 0, 1);
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 16; i++) {
      const val = sampleX(t);
      if (Math.abs(val - x) < 1e-6) break;
      if (val < x) lo = t;
      else hi = t;
      t = 0.5 * (lo + hi);
    }
    return sampleY(t);
  };
}

export const EASE_STEP = makeCubicBezier(0.45, 0, 0.12, 1);
export const EASE_OPEN = makeCubicBezier(0.25, 1, 0.5, 1);
export const EASE_ROLL_UP = makeCubicBezier(0.86, 0, 0.07, 1);
export const EASE_CLOSE = makeCubicBezier(0.65, 0.04, 0.4, 1);
export const EASE_SOAK = makeCubicBezier(0.22, 0.24, 0.6, 0.84);
export const EASE_DROP = makeCubicBezier(0.65, 0.04, 0.4, 1);

export function getLayoutTier(W: number, H: number): LayoutTier {
  if (W / H <= 1.05) return 'tall';
  if (H <= 520 || W <= 860) return 'short';
  return 'wide';
}

export function getThumbMetrics(W: number, H: number): {
  thumbW: number;
  thumbH: number;
  thumbGap: number;
  thumbOffsetY: number;
} {
  const aspect = W / H;
  let thumbW = 72;
  let thumbH = 54;
  let thumbGap = 12;

  // Apply responsive rules in exact Section 19 order (later wins)
  if (aspect >= 21 / 20 && W <= 1100) {
    thumbW = 72;
    thumbH = 54;
    thumbGap = 12;
  }
  if (W >= 2100 && aspect >= 21 / 20) {
    thumbW = 120;
    thumbH = 90;
    thumbGap = 18;
  }
  if (aspect >= 21 / 20 && (H <= 520 || W <= 860)) {
    thumbW = 48;
    thumbH = 36;
    thumbGap = 6;
  }
  if (aspect <= 21 / 20) {
    thumbW = 60;
    thumbH = 45;
    thumbGap = 8;
  }
  if (aspect <= 21 / 20 && W <= 560) {
    thumbW = 52;
    thumbH = 39;
    thumbGap = 7;
  }

  const tier = getLayoutTier(W, H);
  const thumbOffsetY = tier === 'wide' ? 16 : 8;
  return { thumbW, thumbH, thumbGap, thumbOffsetY };
}

export function computeLayout(
  W: number,
  H: number,
  prints: ReadonlyArray<{
    baseW: number;
    baseH: number;
    baseGap: number;
    isCustom?: boolean;
    aspect?: number;
  }>,
): RingLayout {
  const safeW = Math.max(1, W);
  const safeH = Math.max(1, H);
  const tier = getLayoutTier(safeW, safeH);

  const S =
    tier === 'tall'
      ? Math.min((0.46 * safeH) / 504, safeW / 430)
      : Math.min(
          safeW / 1180,
          Math.min(0.56 * safeH, Math.max(560, 0.315 * safeW)) / 504,
        );

  const H0 = 504 * S;
  const U = Math.max(S, 0.68);
  const D = (safeH * 0.5) / TAN_HALF_FOV;

  const customCycle = [1, 0.74, 0.88, 0.66, 0.82];
  const items: PrintLayoutItem[] = [];
  let cursor = 0;

  for (let i = 0; i < prints.length; i++) {
    const p = prints[i];
    let width: number;
    let height: number;
    let gap: number;
    if (p.isCustom) {
      height = Math.max(4, Math.round((H0 * customCycle[i % customCycle.length]) / 4) * 4);
      const asp = clamp(p.aspect ?? 1, 0.68, 1.5);
      const rawW = Math.min(height * asp, safeW * 0.7);
      width = Math.max(8, Math.round(rawW / 8) * 8);
      gap = 32;
    } else {
      width = p.baseW * S;
      height = p.baseH * S;
      gap = p.baseGap * S;
    }
    const leading = cursor;
    const centre = cursor + width * 0.5;
    items.push({ width, height, gap, centre, leading });
    cursor += width + gap;
  }

  const minCirc = 2 * Math.PI * 420 * S;
  const totalLen = Math.max(cursor, 1);
  let circumference = Math.max(totalLen, minCirc);

  // If fewer prints made total < minCirc, distribute extra gap evenly so spacing stays uniform
  if (totalLen < minCirc && items.length > 0) {
    const extraPer = (minCirc - totalLen) / items.length;
    let c2 = 0;
    for (let i = 0; i < items.length; i++) {
      items[i].leading = c2;
      items[i].centre = c2 + items[i].width * 0.5;
      items[i].gap += extraPer;
      c2 += items[i].width + items[i].gap;
    }
    circumference = c2;
  }

  const R = circumference / (2 * Math.PI);

  // Rail dots: between each pair of neighbouring print centres, place round(dist / (16U)) evenly spaced dots (at least 1)
  // so one dot is placed directly over every print centre.
  const dotPositions: number[] = [];
  const n = items.length;
  for (let i = 0; i < n; i++) {
    const c0 = items[i].centre;
    const c1 = i + 1 < n ? items[i + 1].centre : items[0].centre + circumference;
    const dist = c1 - c0;
    const count = Math.max(1, Math.round(dist / (16 * U)));
    for (let j = 0; j < count; j++) {
      dotPositions.push(wrapMod(c0 + (dist * j) / count, circumference));
    }
  }

  const { thumbW, thumbH, thumbGap, thumbOffsetY } = getThumbMetrics(safeW, safeH);

  return {
    W: safeW,
    H: safeH,
    tier,
    S,
    H0,
    U,
    D,
    circumference,
    R,
    items,
    dotPositions,
    thumbW,
    thumbH,
    thumbGap,
    thumbOffsetY,
  };
}

/**
 * Convert continuous ring position (1 unit = 1 print) to unwrapped rail pixel coordinate.
 */
export function positionToRailX(pos: number, layout: RingLayout): number {
  const n = layout.items.length;
  if (n === 0) return 0;
  const flo = Math.floor(pos);
  const frac = pos - flo;
  const turns = Math.floor(flo / n);
  const i0 = wrapMod(flo, n);
  const i1 = (i0 + 1) % n;
  const c0 = layout.items[i0].centre;
  const c1 = i1 === 0 ? layout.items[0].centre + layout.circumference : layout.items[i1].centre;
  return turns * layout.circumference + c0 + (c1 - c0) * frac;
}

/**
 * Pixel distance along the rail from print index floor(pos) to the next print.
 */
export function stepDistanceAt(pos: number, layout: RingLayout): number {
  const n = layout.items.length;
  if (n === 0) return 300;
  const i0 = wrapMod(Math.round(pos), n);
  const i1 = (i0 + 1) % n;
  const c0 = layout.items[i0].centre;
  const c1 = i1 === 0 ? layout.items[0].centre + layout.circumference : layout.items[i1].centre;
  return Math.max(1, c1 - c0);
}

/**
 * Evaluate a point x along the rail from the front at curvature k.
 */
export function evalCurve(
  x: number,
  k: number,
  R: number,
): { X: number; Z: number; nx: number; nz: number } {
  if (Math.abs(k) < 1e-6) {
    return { X: x, Z: R, nx: 0, nz: 1 };
  }
  const kx = k * x;
  const half = 0.5 * kx;
  const sHalf = Math.sin(half);
  return {
    X: Math.sin(kx) / k,
    Z: R - (2 * sHalf * sHalf) / k,
    nx: Math.sin(kx),
    nz: Math.cos(kx),
  };
}

export function computeCameraTarget(
  pitch: number,
  layout: RingLayout,
): { lift: number; lensShift: number; distance: number } {
  const steep = 1 - Math.cos(pitch);
  const lift = -layout.H0 * (0.546 - 0.322 * steep);
  const lensShift = 0.0714 * layout.H0 * (1 - steep);

  const absSin = Math.abs(Math.sin(pitch));
  const cosP = Math.cos(pitch);
  const denom = 0.92 * 2 * TAN_HALF_FOV;
  let distance = Math.max(
    layout.R + layout.D,
    (2 * layout.R * absSin + layout.H0 * cosP) / denom,
  );
  if (layout.W < layout.H) {
    distance = Math.max(
      distance,
      (2 * layout.R * absSin) / (denom * (layout.W / layout.H)),
    );
  }
  return { lift, lensShift, distance };
}

export function stepSoftSpring(
  spring: SoftSpring,
  target: number,
  omega: number,
  dt: number,
  goalRate = 5,
): void {
  spring.goal = approach(spring.goal, target, goalRate, dt);
  const acc = omega * omega * (spring.goal - spring.x) - 2 * omega * spring.v;
  spring.v += acc * dt;
  spring.x += spring.v * dt;
}

export function stepWheelSpring(
  spring: SoftSpring,
  target: number,
  stiffness: number,
  dt: number,
  isDragging: boolean,
): void {
  if (isDragging) {
    spring.goal = target;
  } else {
    spring.goal = approach(spring.goal, target, 5, dt);
  }
  const omega = Math.sqrt(stiffness);
  const acc = stiffness * (spring.goal - spring.x) - 2 * omega * spring.v;
  spring.v += acc * dt;
  spring.x += spring.v * dt;
}

export function stepPaperPhysics(
  state: PaperState,
  acceleration: number,
  spin: number,
  height: number,
  H0: number,
  R: number,
  dt: number,
): void {
  const h = Math.max(1, height);
  const w = 2 * Math.PI * 1 * Math.sqrt(H0 / h);

  const swayAcc = 0.85 * acceleration - w * w * state.sway - 2 * 0.34 * w * state.swayV;
  state.swayV += swayAcc * dt;
  state.sway = clamp(state.sway + state.swayV * dt, -0.6 * h, 0.6 * h);

  const flareAcc = spin * spin * R - w * w * state.flare - 2 * 0.7 * w * state.flareV;
  state.flareV += flareAcc * dt;
  state.flare = clamp(state.flare + state.flareV * dt, 0, 0.8 * h);

  state.drawnSway = 0.2 * h * Math.tanh(state.sway / (0.2 * h));
  state.drawnFlare = 0.34 * h * Math.tanh(state.flare / (0.34 * h));
  state.hemLift =
    ((state.drawnSway * state.drawnSway + state.drawnFlare * state.drawnFlare) / (2 * h)) * 0.7;
}

export function stepRipple(
  state: { x: number; v: number },
  acceleration: number,
  dt: number,
): void {
  const w = 2 * Math.PI * 2.4;
  const acc = 0.1 * acceleration - w * w * state.x - 2 * 0.3 * w * state.v;
  state.v += acc * dt;
  state.x += state.v * dt;
}

export function computeOpenBox(
  layout: RingLayout,
  width: number,
  height: number,
  tallTextTop?: number,
): OpenBox {
  const { W, H, U, tier, thumbH } = layout;
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);

  if (tier === 'wide') {
    const zoom = Math.max(1, Math.min((0.72 * H) / safeH, (0.42 * W) / safeW));
    const centreX = 0.27 * W;
    const top = H * 0.5 - zoom * (safeH * 0.5 + 8 * U);
    return { zoom, centreX, top };
  }

  if (tier === 'short') {
    const room = Math.max(40, H - 72 - (thumbH + 8) - 10);
    const zoom = Math.min(room / safeH, (0.39 * W) / safeW);
    const drawnH = safeH * zoom;
    const centreX = 0.235 * W;
    const top = 72 + (room - drawnH) * 0.5;
    return { zoom, centreX, top };
  }

  // tall
  const head = W <= 560 ? 108 : 100;
  const textTop = tallTextTop ?? H - 240;
  const room = Math.max(40, textTop - 16 - (thumbH + 8) - head);
  const zoom = Math.min(room / safeH, (0.78 * W) / safeW);
  const drawnH = safeH * zoom;
  const centreX = W * 0.5;
  const top = head + (room - drawnH) * 0.5;
  return { zoom, centreX, top };
}

export function computeSoakBounds(
  ox: number,
  oy: number,
  aspect: number,
): { nearest: number; farthest: number } {
  const nearX = clamp(ox, 0, aspect);
  const nearY = clamp(oy, 0, 1);
  const nearest = Math.hypot(ox - nearX, oy - nearY);

  const d00 = Math.hypot(ox, oy);
  const d10 = Math.hypot(ox - aspect, oy);
  const d01 = Math.hypot(ox, oy - 1);
  const d11 = Math.hypot(ox - aspect, oy - 1);
  const farthest = Math.max(d00, d10, d01, d11);
  return { nearest, farthest };
}

export function computeDropMaxRadius(ox: number, oy: number, W: number, H: number): number {
  const far = Math.max(
    Math.hypot(ox, oy),
    Math.hypot(W - ox, oy),
    Math.hypot(ox, H - oy),
    Math.hypot(W - ox, H - oy),
  );
  return 1.12 * far + 8;
}

export function computeDropRadiusAtAngle(
  e: number,
  maxR: number,
  angle: number,
  time: number,
): number {
  return e * maxR * (1 + 0.05 * (1 - e) * Math.sin(3 * angle + time * 1.4));
}

/**
 * Column-major perspective matrix with vertical lens shift in CSS pixels downward.
 */
export function mat4PerspectiveShift(
  out: Float32Array,
  W: number,
  H: number,
  lensShiftPx: number,
  near = CLIP_NEAR,
  far = CLIP_FAR,
): Float32Array {
  const f = 1 / TAN_HALF_FOV;
  const aspect = W / H;
  const nf = 1 / (near - far);

  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[9] = (2 * lensShiftPx) / H; // downward shift in screen coordinates
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

/**
 * Column-major view matrix for eye at (pan, lift + sin(p)*d, cos(p)*d) looking at (pan, lift, 0).
 */
export function mat4ViewPitch(
  out: Float32Array,
  pan: number,
  lift: number,
  distance: number,
  pitch: number,
): Float32Array {
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);

  out.fill(0);
  out[0] = 1;
  out[5] = c;
  out[6] = s;
  out[9] = -s;
  out[10] = c;
  out[12] = -pan;
  out[13] = -c * lift;
  out[14] = -s * lift - distance;
  out[15] = 1;
  return out;
}

export function mat4Mul(out: Float32Array, a: Float32Array, b: Float32Array): Float32Array {
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function projectPoint(
  mvp: Float32Array,
  x: number,
  y: number,
  z: number,
  W: number,
  H: number,
): { sx: number; sy: number; depth: number; visible: boolean } {
  const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
  const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
  const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
  if (cw <= CLIP_NEAR) {
    return { sx: -9999, sy: -9999, depth: cw, visible: false };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  return {
    sx: (ndcX * 0.5 + 0.5) * W,
    sy: (0.5 - ndcY * 0.5) * H,
    depth: cw,
    visible: true,
  };
}

/**
 * Signed distance inside a 2D polygon (positive inside, negative outside).
 * pts is a flat array [x0, y0, x1, y1, ...].
 */
export function pointInPolySignedDist(px: number, py: number, pts: ReadonlyArray<number>): number {
  const n = pts.length / 2;
  if (n < 3) return -9999;
  let inside = false;
  let minDistSq = Infinity;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2];
    const yi = pts[i * 2 + 1];
    const xj = pts[j * 2];
    const yj = pts[j * 2 + 1];

    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }

    const dx = xj - xi;
    const dy = yj - yi;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = clamp(((px - xi) * dx + (py - yi) * dy) / lenSq, 0, 1);
    }
    const ex = xi + t * dx - px;
    const ey = yi + t * dy - py;
    const dSq = ex * ex + ey * ey;
    if (dSq < minDistSq) minDistSq = dSq;
  }

  const dist = Math.sqrt(minDistSq);
  return inside ? dist : -dist;
}

export function shortestWrappedDelta(fromIndex: number, toIndex: number, count: number): number {
  const raw = toIndex - wrapMod(fromIndex, count);
  return wrapSigned(raw, count);
}
