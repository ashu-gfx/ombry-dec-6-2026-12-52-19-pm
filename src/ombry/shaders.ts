const DROP_GLSL = /* glsl */ `
uniform float uDpr;
uniform float uViewportH;
uniform float uDropActive;
uniform vec2 uDropOrigin;
uniform float uDropE;
uniform float uDropMaxR;
uniform float uDropTime;
uniform vec3 uPageOld;
uniform vec3 uPageNew;

float computeDropMask() {
  if (uDropActive < 0.5) return 0.0;
  vec2 cssPos = vec2(gl_FragCoord.x / uDpr, uViewportH - gl_FragCoord.y / uDpr);
  vec2 rel = cssPos - uDropOrigin;
  float dist = length(rel);
  float ang = atan(rel.y, rel.x);
  float rad = uDropE * uDropMaxR * (1.0 + 0.05 * (1.0 - uDropE) * sin(3.0 * ang + uDropTime * 1.4));
  return 1.0 - smoothstep(rad - 1.0, rad + 1.0, dist);
}
`;

export const BG_VERT = /* glsl */ `#version 300 es
precision highp float;
void main() {
  vec2 pos = vec2(
    gl_VertexID == 1 ? 3.0 : -1.0,
    gl_VertexID == 2 ? 3.0 : -1.0
  );
  gl_Position = vec4(pos, 0.9999, 1.0);
}
`;

export const BG_FRAG = /* glsl */ `#version 300 es
precision highp float;
${DROP_GLSL}
out vec4 outColor;
void main() {
  float m = computeDropMask();
  outColor = vec4(mix(uPageOld, uPageNew, m), 1.0);
}
`;

export const PRINT_VERT = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec2 aUV;

uniform mat4 uMVP;
uniform float uCentreX;
uniform float uWidth;
uniform float uHeight;
uniform float uK;
uniform float uR;
uniform float uSway;
uniform float uFlare;
uniform float uHemLift;

out vec2 vUV;
out vec3 vNormal;

vec3 evalSheet(float u, float v) {
  float loose = pow(max(v, 0.0), 1.7);
  float x = uCentreX + (u - 0.5) * uWidth + uSway * loose;
  float X;
  float Z;
  float nx;
  float nz;
  if (abs(uK) < 0.000001) {
    X = x;
    Z = uR;
    nx = 0.0;
    nz = 1.0;
  } else {
    float kx = uK * x;
    float sh = sin(0.5 * kx);
    X = sin(kx) / uK;
    Z = uR - (2.0 * sh * sh) / uK;
    nx = sin(kx);
    nz = cos(kx);
  }
  float push = uFlare * loose;
  float Y = -uHeight * v + uHemLift * v * v;
  return vec3(X + nx * push, Y, Z + nz * push);
}

void main() {
  vUV = aUV;
  vec3 p = evalSheet(aUV.x, aUV.y);

  float du = 0.01;
  float dv = 0.01;
  vec3 pu = evalSheet(min(1.0, aUV.x + du), aUV.y) - evalSheet(max(0.0, aUV.x - du), aUV.y);
  vec3 pv = evalSheet(aUV.x, min(1.0, aUV.y + dv)) - evalSheet(aUV.x, max(0.0, aUV.y - dv));
  // pu points +X, pv points -Y, so cross(pv, pu) points outward +Z
  vec3 n = normalize(cross(pv, pu));
  vNormal = n;

  gl_Position = uMVP * vec4(p, 1.0);
}
`;

export const PRINT_FRAG = /* glsl */ `#version 300 es
precision highp float;

in vec2 vUV;
in vec3 vNormal;

uniform sampler2D uTexOld;
uniform sampler2D uTexNew;
uniform float uTexOldAspect;
uniform float uTexNewAspect;
uniform vec2 uKeepOld;
uniform vec2 uKeepNew;

uniform float uWidth;
uniform float uHeight;
uniform float uRoll;
uniform float uBorder;
uniform vec3 uPaperBorder;

uniform float uSoakActive;
uniform vec2 uSoakOrigin;
uniform float uSoakFront;
uniform float uSoakE;
uniform float uSoakTime;
uniform float uSoakElapsed;
uniform float uPrintScreenH;

${DROP_GLSL}

out vec4 outColor;

vec2 coverUV(vec2 uv, float frameAspect, float texAspect, vec2 keep) {
  if (texAspect > frameAspect) {
    float s = frameAspect / texAspect;
    return vec2(keep.x * (1.0 - s) + uv.x * s, uv.y);
  } else {
    float s = texAspect / frameAspect;
    return vec2(uv.x, keep.y * (1.0 - s) + uv.y * s);
  }
}

vec3 sampleSpiral(sampler2D tex, vec2 uv, vec2 duDx, vec2 duDy, float spread) {
  if (spread <= 1.01) {
    return textureGrad(tex, clamp(uv, 0.0, 1.0), duDx, duDy).rgb;
  }
  float gradScale = 1.0 + 0.42 * (spread - 1.0);
  vec2 gx = duDx * gradScale;
  vec2 gy = duDy * gradScale;
  float maxR = 0.62 * (spread - 1.0);
  vec3 acc = vec3(0.0);
  const float GOLDEN = 2.39996;
  for (int i = 0; i < 10; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 10.0) * maxR;
    float a = fi * GOLDEN;
    vec2 pxOff = vec2(cos(a), sin(a)) * r;
    vec2 tapUV = clamp(uv + duDx * pxOff.x + duDy * pxOff.y, 0.0, 1.0);
    acc += textureGrad(tex, tapUV, gx, gy).rgb;
  }
  return acc * 0.1;
}

void main() {
  if (vUV.y > 1.0 - uRoll) {
    discard;
  }

  float aspect = uWidth / max(uHeight, 1.0);
  vec2 innerUV = vUV;
  float innerAspect = aspect;
  float photoMask = 1.0;

  if (uBorder > 0.5) {
    float bx = 0.062;
    float bt = (uWidth * 0.062) / max(uHeight, 1.0);
    float bb = 1.55 * bt;
    vec2 fw = max(fwidth(vUV), vec2(0.0005));
    float mx = smoothstep(bx - fw.x, bx + fw.x, vUV.x) *
               (1.0 - smoothstep(1.0 - bx - fw.x, 1.0 - bx + fw.x, vUV.x));
    float my = smoothstep(bt - fw.y, bt + fw.y, vUV.y) *
               (1.0 - smoothstep(1.0 - bb - fw.y, 1.0 - bb + fw.y, vUV.y));
    photoMask = clamp(mx * my, 0.0, 1.0);
    innerUV = vec2(
      (vUV.x - bx) / max(1.0 - 2.0 * bx, 0.001),
      (vUV.y - bt) / max(1.0 - bt - bb, 0.001)
    );
    float innerW = uWidth * (1.0 - 2.0 * bx);
    float innerH = uHeight * (1.0 - bt - bb);
    innerAspect = innerW / max(innerH, 1.0);
  }

  vec3 photoCol;
  if (uSoakActive > 0.5) {
    vec2 fp = vec2(vUV.x * aspect, vUV.y);
    vec2 rel = fp - uSoakOrigin;
    float dist = length(rel);
    float ang = atan(rel.y, rel.x);
    float wave = 0.03 * (1.0 - 0.7 * uSoakE);
    float d = dist - uSoakFront - wave * sin(3.0 * ang + uSoakTime * 0.7);

    float side = d >= 0.0 ? 0.5 : 0.34;
    float wBase = 1.0 - smoothstep(0.0, side, abs(d));
    float wetness = wBase * wBase * smoothstep(0.0, 0.14, uSoakElapsed);

    vec2 dir = dist > 0.00001 ? rel / dist : vec2(0.0);
    vec2 push = dir * (wetness * 0.02);
    vec2 pushedUV = innerUV - vec2(push.x / max(innerAspect, 0.001), push.y);

    vec2 uvOld = coverUV(pushedUV, innerAspect, uTexOldAspect, uKeepOld);
    vec2 uvNew = coverUV(pushedUV, innerAspect, uTexNewAspect, uKeepNew);

    vec2 baseOld = coverUV(innerUV, innerAspect, uTexOldAspect, uKeepOld);
    vec2 baseNew = coverUV(innerUV, innerAspect, uTexNewAspect, uKeepNew);
    vec2 duDxOld = dFdx(baseOld);
    vec2 duDyOld = dFdy(baseOld);
    vec2 duDxNew = dFdx(baseNew);
    vec2 duDyNew = dFdy(baseNew);

    float spread = 1.0 + (pow(2.0, 3.7 * wetness) - 1.0) * (uPrintScreenH / 600.0);
    vec3 colOld = sampleSpiral(uTexOld, uvOld, duDxOld, duDyOld, spread);
    vec3 colNew = sampleSpiral(uTexNew, uvNew, duDxNew, duDyNew, spread);

    float oldShare = smoothstep(-0.26, 0.26, d);
    photoCol = mix(colNew, colOld, oldShare);
  } else {
    vec2 uvOld = coverUV(clamp(innerUV, 0.0, 1.0), innerAspect, uTexOldAspect, uKeepOld);
    photoCol = texture(uTexOld, uvOld).rgb;
  }

  vec3 col = mix(uPaperBorder, photoCol, photoMask);

  // Subtle directional shading
  vec3 lightDir = normalize(vec3(-0.45, 0.35, 0.82));
  vec3 n = normalize(vNormal);
  float shade = 0.9 + 0.12 * dot(n, lightDir);
  col *= shade;

  // Back face: mirrored through paper toward per-pixel page colour
  if (!gl_FrontFacing) {
    float m = computeDropMask();
    vec3 pageCol = mix(uPageOld, uPageNew, m);
    float g = smoothstep(0.35, 0.9, pageCol.g);
    float mixAmt = mix(0.22, 0.70, g);
    col = mix(col, pageCol, mixAmt) + (1.0 - g) * 0.09;
  }

  outColor = vec4(col, 1.0);
}
`;

export const RAIL_VERT = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in float aKind; // 0 = dot, 1 = ink, 2 = page, 3 = dot-in-marker
layout(location = 2) in float aFade; // veil * F for dots

uniform mat4 uMVP;

out float vKind;
out float vFade;
out vec2 vWorldXY;

void main() {
  vKind = aKind;
  vFade = aFade;
  vWorldXY = aPos.xy;
  gl_Position = uMVP * vec4(aPos, 1.0);
}
`;

export const RAIL_FRAG = /* glsl */ `#version 300 es
precision highp float;

in float vKind;
in float vFade;
in vec2 vWorldXY;

uniform vec3 uInkOld;
uniform vec3 uInkNew;
uniform vec3 uDotOld;
uniform vec3 uDotNew;
uniform float uMarkerHalf;
uniform float uMarkerY;

${DROP_GLSL}

out vec4 outColor;

void main() {
  if (vKind > 2.5) {
    // Only draw dot cutout inside the fixed 16U marker square
    if (abs(vWorldXY.x) > uMarkerHalf || abs(vWorldXY.y - uMarkerY) > uMarkerHalf) {
      discard;
    }
  }

  float m = computeDropMask();
  vec3 pageCol = mix(uPageOld, uPageNew, m);
  vec3 inkCol = mix(uInkOld, uInkNew, m);
  vec3 dotCol = mix(uDotOld, uDotNew, m);

  vec3 col;
  if (vKind < 0.5) {
    col = mix(dotCol, pageCol, clamp(vFade, 0.0, 1.0));
  } else if (vKind < 1.5) {
    col = inkCol;
  } else {
    col = pageCol;
  }

  outColor = vec4(col, 1.0);
}
`;
