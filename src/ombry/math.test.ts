import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PRINTS, INITIAL_PRINT_INDEX } from './data';
import {
  computeCameraTarget,
  computeLayout,
  computeOpenBox,
  computeSoakBounds,
  EASE_OPEN,
  EASE_STEP,
  evalCurve,
  mat4Mul,
  mat4PerspectiveShift,
  mat4ViewPitch,
  pointInPolySignedDist,
  positionToRailX,
  projectPoint,
  shortestWrappedDelta,
  stepPaperPhysics,
  stepSoftSpring,
  stepWheelSpring,
} from './math';

test('1440x900 ring geometry matches acceptance checklist', () => {
  const layout = computeLayout(1440, 900, DEFAULT_PRINTS);
  assert.equal(layout.tier, 'wide');
  assert.ok(Math.abs(layout.S - 1) < 1e-6, `expected S=1, got ${layout.S}`);
  assert.ok(Math.abs(layout.R - 794.02) < 0.2, `expected R≈794, got ${layout.R}`);

  const cam = computeCameraTarget(0, layout);
  const proj = mat4PerspectiveShift(new Float32Array(16), 1440, 900, cam.lensShift);
  const view = mat4ViewPitch(new Float32Array(16), 0, cam.lift, cam.distance, 0);
  const mvp = mat4Mul(new Float32Array(16), proj, view);

  // Print top at front centre (0, 0, R) -> y ≈ 211
  const topPt = projectPoint(mvp, 0, 0, layout.R, 1440, 900);
  assert.ok(Math.abs(topPt.sx - 720) < 0.01);
  assert.ok(Math.abs(topPt.sy - 210.8) < 1.0, `expected print top y≈211, got ${topPt.sy}`);

  // Rail dot centre at front centre (0, 12.5U, R) -> y ≈ 198
  const railPt = projectPoint(mvp, 0, 12.5 * layout.U, layout.R, 1440, 900);
  assert.ok(Math.abs(railPt.sy - 198.3) < 1.0, `expected rail front y≈198, got ${railPt.sy}`);

  // Ring projected width ≈ 1140
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    const p = projectPoint(mvp, Math.sin(a) * layout.R, 0, Math.cos(a) * layout.R, 1440, 900);
    if (p.sx < minX) minX = p.sx;
    if (p.sx > maxX) maxX = p.sx;
  }
  const width = maxX - minX;
  assert.ok(Math.abs(width - 1140) < 5, `expected ring width≈1140, got ${width}`);
});

test('wheel spring matches Section 11 check values for target = 2 prints', () => {
  const spring = { goal: 0, x: 0, v: 0 };
  const dt = 1 / 120; // 2 substeps per 60Hz frame
  const samples = new Map<number, number>();
  const targets = [20, 50, 100, 150, 250]; // hundredths of a second

  for (let step = 1; step <= 300; step++) {
    stepWheelSpring(spring, 2, 30, dt, false);
    const tCs = Math.round(step * dt * 100);
    if (targets.includes(tCs) && !samples.has(tCs)) {
      samples.set(tCs, spring.x);
    }
  }

  assert.ok(Math.abs((samples.get(20) ?? 0) - 0.25) < 0.05, `0.2s=${samples.get(20)}`);
  assert.ok(Math.abs((samples.get(50) ?? 0) - 1.12) < 0.12, `0.5s=${samples.get(50)}`);
  assert.ok(Math.abs((samples.get(100) ?? 0) - 1.83) < 0.12, `1.0s=${samples.get(100)}`);
  assert.ok(Math.abs((samples.get(150) ?? 0) - 1.98) < 0.06, `1.5s=${samples.get(150)}`);
  assert.ok(Math.abs((samples.get(250) ?? 0) - 2.0) < 0.02, `2.5s=${samples.get(250)}`);
});

test('tilt soft spring matches Section 11 check values from 0 to 84 deg', () => {
  const target = (84 * Math.PI) / 180;
  const spring = { goal: 0, x: 0, v: 0 };
  const dt = 1 / 120;
  const degAt = new Map<number, number>();

  for (let step = 1; step <= 240; step++) {
    stepSoftSpring(spring, target, 5, dt, 5);
    const tCs = Math.round(step * dt * 100);
    if ([30, 70, 140].includes(tCs) && !degAt.has(tCs)) {
      degAt.set(tCs, (spring.x * 180) / Math.PI);
    }
  }

  assert.ok(Math.abs((degAt.get(30) ?? 0) - 17) < 3, `0.3s=${degAt.get(30)}`);
  assert.ok(Math.abs((degAt.get(70) ?? 0) - 58) < 3, `0.7s=${degAt.get(70)}`);
  assert.ok(Math.abs((degAt.get(140) ?? 0) - 81) < 2, `1.4s=${degAt.get(140)}`);
});

test('positionToRailX wraps seamlessly across ring seam', () => {
  const layout = computeLayout(1440, 900, DEFAULT_PRINTS);
  const x0 = positionToRailX(0, layout);
  const x14 = positionToRailX(14, layout);
  const xNeg14 = positionToRailX(-14, layout);
  assert.ok(Math.abs(x14 - x0 - layout.circumference) < 1e-6);
  assert.ok(Math.abs(x0 - xNeg14 - layout.circumference) < 1e-6);
  assert.equal(shortestWrappedDelta(13, 0, 14), 1);
  assert.equal(shortestWrappedDelta(0, 13, 14), -1);
});

test('evalCurve smoothly approaches straight line when k -> 0', () => {
  const R = 800;
  const straight = evalCurve(250, 0, R);
  assert.equal(straight.X, 250);
  assert.equal(straight.Z, R);
  assert.equal(straight.nx, 0);
  assert.equal(straight.nz, 1);

  const nearFlat = evalCurve(250, 1e-7, R);
  assert.equal(nearFlat.X, 250);
  assert.equal(nearFlat.Z, R);
});

test('paper physics sways under acceleration and stays clamped', () => {
  const p = { sway: 0, swayV: 0, flare: 0, flareV: 0, drawnSway: 0, drawnFlare: 0, hemLift: 0 };
  for (let i = 0; i < 60; i++) {
    stepPaperPhysics(p, 12000, 1.8, 350, 504, 794, 1 / 120);
  }
  assert.ok(Math.abs(p.drawnSway) > 0);
  assert.ok(p.drawnFlare > 0);
  assert.ok(p.hemLift > 0);
  assert.ok(Math.abs(p.sway) <= 0.6 * 350 + 1e-6);
  assert.ok(p.flare >= 0 && p.flare <= 0.8 * 350 + 1e-6);
});

test('open box projection lands print top and centre accurately in wide tier', () => {
  const layout = computeLayout(1440, 900, DEFAULT_PRINTS);
  const item = layout.items[INITIAL_PRINT_INDEX];
  const box = computeOpenBox(layout, item.width, item.height);
  const distance = layout.R + layout.D / box.zoom;
  const lift = (box.top - layout.H * 0.5) / box.zoom;
  const pan = (layout.W * 0.5 - box.centreX) / box.zoom;

  const proj = mat4PerspectiveShift(new Float32Array(16), 1440, 900, 0);
  const view = mat4ViewPitch(new Float32Array(16), pan, lift, distance, 0);
  const mvp = mat4Mul(new Float32Array(16), proj, view);

  const pt = projectPoint(mvp, 0, 0, layout.R, 1440, 900);
  assert.ok(Math.abs(pt.sx - box.centreX) < 0.05);
  assert.ok(Math.abs(pt.sy - box.top) < 0.05);
});

test('cubic-bezier endpoints, soak bounds, and polygon signed distance', () => {
  assert.equal(EASE_OPEN(0), 0);
  assert.equal(EASE_OPEN(1), 1);
  assert.ok(EASE_STEP(0.5) > 0.5);

  const bounds = computeSoakBounds(0.2, 1.1, 0.66);
  assert.ok(Math.abs(bounds.nearest - 0.1) < 1e-6);
  assert.ok(bounds.farthest > 1.1);

  const square = [0, 0, 100, 0, 100, 100, 0, 100];
  assert.ok(Math.abs(pointInPolySignedDist(50, 50, square) - 50) < 1e-6);
  assert.ok(Math.abs(pointInPolySignedDist(-10, 50, square) + 10) < 1e-6);
});
