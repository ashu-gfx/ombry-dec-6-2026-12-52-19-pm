import {
  DEFAULT_PRINTS,
  formatPrintNo,
  hexToRgba255,
  INITIAL_PRINT_INDEX,
  PHOTO_SHEETS,
  type PrintSpec,
  sheetUrlForScreen,
  THEMES,
} from './data';
import {
  approach,
  clamp,
  computeCameraTarget,
  computeDropMaxRadius,
  computeDropRadiusAtAngle,
  computeLayout,
  computeOpenBox,
  computeSoakBounds,
  EASE_CLOSE,
  EASE_DROP,
  EASE_OPEN,
  EASE_ROLL_UP,
  EASE_SOAK,
  EASE_STEP,
  evalCurve,
  mat4Mul,
  mat4PerspectiveShift,
  mat4ViewPitch,
  MAX_PITCH_RAD,
  MIN_PITCH_RAD,
  type PaperState,
  pointInPolySignedDist,
  positionToRailX,
  projectPoint,
  type RingLayout,
  shortestWrappedDelta,
  smoothstep,
  smoothstepRange,
  type SoftSpring,
  stepDistanceAt,
  stepPaperPhysics,
  stepRipple,
  stepSoftSpring,
  stepWheelSpring,
  wrapMod,
  wrapSigned,
} from './math';
import { BG_FRAG, BG_VERT, PRINT_FRAG, PRINT_VERT, RAIL_FRAG, RAIL_VERT } from './shaders';

export interface OmbryRefs {
  canvas: HTMLCanvasElement;
  numbersLayer: HTMLDivElement;
  projectSection: HTMLElement;
  projectCol: HTMLDivElement;
  projectNo: HTMLSpanElement;
  projectTitle: HTMLSpanElement;
  factSeries: HTMLSpanElement;
  factMood: HTMLSpanElement;
  factShot: HTMLSpanElement;
  factWork: HTMLSpanElement;
  noteLine1: HTMLSpanElement;
  noteLine2: HTMLSpanElement;
  noteLine3: HTMLSpanElement;
  backBtn: HTMLButtonElement;
  thumbsRow: HTMLDivElement;
  thumbBtns: HTMLButtonElement[];
  wordmark: HTMLHeadingElement;
  controls: HTMLDivElement;
  themeBtn: HTMLButtonElement;
  frontBtn: HTMLButtonElement;
  loadBtn: HTMLButtonElement;
  caption: HTMLDivElement;
  captionCounter: HTMLSpanElement;
  captionTitle: HTMLSpanElement;
  fileInput: HTMLInputElement;
  fallback: HTMLParagraphElement;
}

interface Glide {
  delta: number;
  elapsed: number;
  duration: number;
  prevVal: number;
}

interface TextureEntry {
  tex: WebGLTexture;
  aspect: number;
  isLoaded: boolean;
}

interface PrintOutline {
  index: number;
  cosAngle: number;
  depth: number;
  pts: number[]; // flat 2D screen polygon
}

const GRID_COLS = 12;
const GRID_ROWS = 14;
const DOT_SIDES = 10;
const RIPPLE_HISTORY = 256;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error('Failed to create shader');
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s) || 'Unknown shader compile error';
    gl.deleteShader(s);
    throw new Error(info);
  }
  return s;
}

function createProgram(gl: WebGL2RenderingContext, vSrc: string, fSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fSrc);
  const p = gl.createProgram();
  if (!p) throw new Error('Failed to create program');
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(p) || 'Unknown program link error';
    gl.deleteProgram(p);
    throw new Error(info);
  }
  return p;
}

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  b: DOMRect,
  pad = 4,
): boolean {
  if (b.width <= 0 || b.height <= 0) return false;
  return (
    ax < b.right + pad &&
    ax + aw > b.left - pad &&
    ay < b.bottom + pad &&
    ay + ah > b.top - pad
  );
}

export class OmbryEngine {
  private refs: OmbryRefs;
  private gl: WebGL2RenderingContext | null = null;
  private maxAniso = 1;
  private anisoExt: EXT_texture_filter_anisotropic | null = null;

  // Programs
  private bgProg!: WebGLProgram;
  private printProg!: WebGLProgram;
  private railProg!: WebGLProgram;

  // Uniform cache
  private bgU: Record<string, WebGLUniformLocation | null> = {};
  private printU: Record<string, WebGLUniformLocation | null> = {};
  private railU: Record<string, WebGLUniformLocation | null> = {};

  // Geometry
  private bgVao!: WebGLVertexArrayObject;
  private printVao!: WebGLVertexArrayObject;
  private printIndexCount = 0;
  private railVao!: WebGLVertexArrayObject;
  private railVbo!: WebGLBuffer;
  private railVerts = new Float32Array(0);

  // Data & layout
  private prints: PrintSpec[] = DEFAULT_PRINTS.map((p) => ({ ...p }));
  private textures: TextureEntry[] = [];
  private sheetLoadedUrls: Array<string | null> = PHOTO_SHEETS.map(() => null);
  private customObjectUrls: string[] = [];
  private numberSpans: HTMLSpanElement[] = [];
  private numberHidden: number[] = [];
  private numberFading = false;
  private layout!: RingLayout;
  private dpr = 1;

  // Motion & state
  private reducedMotion = false;
  private rmQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private simTime = 0;
  private destroyed = false;

  // Ring turning
  private ringTarget: number = INITIAL_PRINT_INDEX;
  private ringSpring: SoftSpring = {
    goal: INITIAL_PRINT_INDEX,
    x: INITIAL_PRINT_INDEX,
    v: 0,
  };
  private glides: Glide[] = [];
  private lastWheelSec = -999;
  private wheelNeedsSnap = false;
  private wheelIgnoreUntil = -999;

  // Camera
  private pitchTarget = 0;
  private pitchSpring: SoftSpring = { goal: 0, x: 0, v: 0 };
  private liftSpring: SoftSpring = { goal: 0, x: 0, v: 0 };
  private distSpring: SoftSpring = { goal: 0, x: 0, v: 0 };

  // Paper physics
  private paper: PaperState[] = [];
  private ripple = { x: 0, v: 0 };
  private rippleVals = new Float32Array(RIPPLE_HISTORY);
  private rippleTimes = new Float32Array(RIPPLE_HISTORY);
  private rippleHead = 0;
  private prevRailX = 0;
  private prevPrevRailX = 0;
  private hasRailHistory = false;

  // Project open/close state
  private projectState: 'closed' | 'opening' | 'open' | 'closing' = 'closed';
  private openIndex = INITIAL_PRINT_INDEX;
  private openRanks: number[] = [];
  private printRoll: number[] = [];
  private printRollStart: number[] = [];
  private projectP = 0;
  private projectPStart = 0;
  private projectElapsed = 0;
  private wordsRevealed = false;
  private captionLocked = false;
  private veil1 = 0;
  private veil2 = 0;
  private veilAtOpen = 0;
  private openPanOffset = 0; // extra scene-unit slide along rail while open
  private lastThumbShift = 0;
  private lastOpenZoom = 1;
  private lastOpenPrintScreenH = 333;

  // Ink-soak state
  private thumbPrintIndices: number[] = [2, 3, 4, 5];
  private displayedSlot = 0;
  private wantedSlot = 0;
  private soakActive = false;
  private soakFromSlot = 0;
  private soakToSlot = 0;
  private soakElapsed = 0;
  private soakHoverTimer: number | null = null;

  // Theme drop state
  private theme: 'light' | 'dark' = 'light';
  private dropActive = false;
  private dropFrom: 'light' | 'dark' = 'light';
  private dropTo: 'light' | 'dark' = 'dark';
  private dropOriginX = 0;
  private dropOriginY = 0;
  private dropMaxR = 1000;
  private dropElapsed = 0;
  private dropElements: Array<{ el: HTMLElement; kind: 'ink' | 'muted' }> = [];

  // Caption state
  private captionIndex = INITIAL_PRINT_INDEX;
  private firstPaintDone = false;

  // Pointer drag state
  private activePointerId: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private isDragging = false;
  private dragStartTarget = 0;
  private dragStartPitch = 0;
  private dragStartOpenPan = 0;
  private dragStepDist = 300;
  private lastOutlines: PrintOutline[] = [];

  // Scratch matrices
  private projMat = new Float32Array(16);
  private viewMat = new Float32Array(16);
  private mvpMat = new Float32Array(16);

  // Cached UI bounding rects for number collision checks
  private wordmarkRect = new DOMRect();
  private controlsRect = new DOMRect();
  private captionRect = new DOMRect();

  // Bound event listeners for clean teardown
  private boundResize: () => void;
  private boundWheel: (e: WheelEvent) => void;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundDragOver: (e: DragEvent) => void;
  private boundDrop: (e: DragEvent) => void;
  private boundContextLost: (e: Event) => void;
  private boundContextRestored: () => void;
  private boundRmChange: () => void;
  private boundThemeClick: () => void;
  private boundFrontClick: () => void;
  private boundLoadClick: () => void;
  private boundBackClick: () => void;
  private boundFileChange: () => void;
  private thumbCleanup: Array<() => void> = [];

  constructor(refs: OmbryRefs) {
    this.refs = refs;

    this.boundResize = () => this.handleResize();
    this.boundWheel = (e) => this.handleWheel(e);
    this.boundKeyDown = (e) => this.handleKeyDown(e);
    this.boundPointerDown = (e) => this.handlePointerDown(e);
    this.boundPointerMove = (e) => this.handlePointerMove(e);
    this.boundPointerUp = (e) => this.handlePointerUp(e);
    this.boundDragOver = (e) => {
      e.preventDefault();
    };
    this.boundDrop = (e) => this.handleDrop(e);
    this.boundContextLost = (e) => {
      e.preventDefault();
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    };
    this.boundContextRestored = () => {
      window.location.reload();
    };
    this.boundRmChange = () => {
      this.reducedMotion = Boolean(this.rmQuery?.matches);
      if (this.reducedMotion) {
        this.snapAllToGoals();
        this.requestRender();
      }
    };
    this.boundThemeClick = () => this.toggleTheme();
    this.boundFrontClick = () => this.resetFrontView();
    this.boundLoadClick = () => this.refs.fileInput.click();
    this.boundBackClick = () => this.closeProject();
    this.boundFileChange = () => {
      const files = this.refs.fileInput.files;
      if (files && files.length > 0) {
        void this.loadVisitorFiles(Array.from(files));
      }
      this.refs.fileInput.value = '';
    };
  }

  public mount(): void {
    this.rmQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = this.rmQuery.matches;
    this.rmQuery.addEventListener('change', this.boundRmChange);

    const gl = this.refs.canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });

    if (!gl) {
      this.refs.fallback.hidden = false;
      this.refs.canvas.style.display = 'none';
      return;
    }

    this.refs.fallback.hidden = true;
    this.gl = gl;

    this.anisoExt =
      gl.getExtension('EXT_texture_filter_anisotropic') ||
      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    if (this.anisoExt) {
      const max = gl.getParameter(this.anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
      this.maxAniso = Math.min(8, Math.max(1, max || 1));
    }

    gl.frontFace(gl.CW);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    this.initPrograms(gl);
    this.initGeometry(gl);
    this.initPrintState();
    this.initPlaceholderTextures(gl);
    this.rebuildNumberSpans();
    this.initRevealDelays();
    this.updateCaption(INITIAL_PRINT_INDEX, false);
    this.populateProjectText(INITIAL_PRINT_INDEX);
    this.updateBodyState();

    this.handleResize(true);
    this.bindEvents();
    this.renderFrame();
    this.firstPaintDone = true;

    // Load the 4 photo sheets
    this.loadPhotoSheets();

    // Re-run layout when fonts finish loading
    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        if (!this.destroyed) {
          this.handleResize(false);
          this.requestRender();
        }
      });
    }
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.soakHoverTimer !== null) {
      window.clearTimeout(this.soakHoverTimer);
      this.soakHoverTimer = null;
    }
    this.rmQuery?.removeEventListener('change', this.boundRmChange);
    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('wheel', this.boundWheel);
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('dragover', this.boundDragOver);
    window.removeEventListener('drop', this.boundDrop);

    const c = this.refs.canvas;
    c.removeEventListener('pointerdown', this.boundPointerDown);
    c.removeEventListener('pointermove', this.boundPointerMove);
    c.removeEventListener('pointerup', this.boundPointerUp);
    c.removeEventListener('pointercancel', this.boundPointerUp);
    c.removeEventListener('webglcontextlost', this.boundContextLost);
    c.removeEventListener('webglcontextrestored', this.boundContextRestored);

    this.refs.themeBtn.removeEventListener('click', this.boundThemeClick);
    this.refs.frontBtn.removeEventListener('click', this.boundFrontClick);
    this.refs.loadBtn.removeEventListener('click', this.boundLoadClick);
    this.refs.backBtn.removeEventListener('click', this.boundBackClick);
    this.refs.fileInput.removeEventListener('change', this.boundFileChange);
    for (const fn of this.thumbCleanup) fn();
    this.thumbCleanup = [];

    this.revokeCustomUrls();
    if (this.gl) {
      for (const t of this.textures) {
        this.gl.deleteTexture(t.tex);
      }
      this.textures = [];
      this.gl.deleteProgram(this.bgProg);
      this.gl.deleteProgram(this.printProg);
      this.gl.deleteProgram(this.railProg);
      this.gl.deleteVertexArray(this.bgVao);
      this.gl.deleteVertexArray(this.printVao);
      this.gl.deleteVertexArray(this.railVao);
      this.gl.deleteBuffer(this.railVbo);
    }
  }

  private initPrograms(gl: WebGL2RenderingContext): void {
    this.bgProg = createProgram(gl, BG_VERT, BG_FRAG);
    this.printProg = createProgram(gl, PRINT_VERT, PRINT_FRAG);
    this.railProg = createProgram(gl, RAIL_VERT, RAIL_FRAG);

    const bgNames = [
      'uDpr',
      'uViewportH',
      'uDropActive',
      'uDropOrigin',
      'uDropE',
      'uDropMaxR',
      'uDropTime',
      'uPageOld',
      'uPageNew',
    ];
    for (const n of bgNames) this.bgU[n] = gl.getUniformLocation(this.bgProg, n);

    const printNames = [
      ...bgNames,
      'uMVP',
      'uCentreX',
      'uWidth',
      'uHeight',
      'uK',
      'uR',
      'uSway',
      'uFlare',
      'uHemLift',
      'uTexOld',
      'uTexNew',
      'uTexOldAspect',
      'uTexNewAspect',
      'uKeepOld',
      'uKeepNew',
      'uRoll',
      'uBorder',
      'uPaperBorder',
      'uSoakActive',
      'uSoakOrigin',
      'uSoakFront',
      'uSoakE',
      'uSoakTime',
      'uSoakElapsed',
      'uPrintScreenH',
    ];
    for (const n of printNames) this.printU[n] = gl.getUniformLocation(this.printProg, n);

    const railNames = [
      ...bgNames,
      'uMVP',
      'uInkOld',
      'uInkNew',
      'uDotOld',
      'uDotNew',
      'uMarkerHalf',
      'uMarkerY',
    ];
    for (const n of railNames) this.railU[n] = gl.getUniformLocation(this.railProg, n);
  }

  private initGeometry(gl: WebGL2RenderingContext): void {
    this.bgVao = gl.createVertexArray()!;

    // Print sheet: 12 cols x 14 rows, CW front winding
    const verts: number[] = [];
    for (let r = 0; r <= GRID_ROWS; r++) {
      const v = r / GRID_ROWS;
      for (let c = 0; c <= GRID_COLS; c++) {
        const u = c / GRID_COLS;
        verts.push(u, v);
      }
    }
    const indices: number[] = [];
    const stride = GRID_COLS + 1;
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const i00 = r * stride + c;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        // CW in screen space (+u right, +v down -> +X, -Y)
        indices.push(i00, i10, i11, i00, i11, i01);
      }
    }
    this.printIndexCount = indices.length;

    this.printVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.printVao);

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    // Rail dynamic buffer (x, y, z, kind, fade) = 5 floats per vertex
    this.railVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.railVao);
    this.railVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.railVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);

    gl.bindVertexArray(null);
  }

  private initPrintState(): void {
    const n = this.prints.length;
    this.paper = Array.from({ length: n }, () => ({
      sway: 0,
      swayV: 0,
      flare: 0,
      flareV: 0,
      drawnSway: 0,
      drawnFlare: 0,
      hemLift: 0,
    }));
    this.openRanks = new Array(n).fill(0);
    this.printRoll = new Array(n).fill(0);
    this.printRollStart = new Array(n).fill(0);
    this.numberHidden = new Array(n).fill(0);
    this.ripple = { x: 0, v: 0 };
    this.rippleVals.fill(0);
    this.rippleTimes.fill(0);
    this.rippleHead = 0;
    this.hasRailHistory = false;
  }

  private initPlaceholderTextures(gl: WebGL2RenderingContext): void {
    for (const t of this.textures) gl.deleteTexture(t.tex);
    this.textures = this.prints.map((p) => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      const rgba = new Uint8Array(hexToRgba255(p.placeholder));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return { tex, aspect: p.aspect ?? 2 / 3, isLoaded: false };
    });
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private uploadCanvasTexture(index: number, canvas: HTMLCanvasElement): void {
    const gl = this.gl;
    if (!gl || !this.textures[index]) return;
    const entry = this.textures[index];
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (this.anisoExt && this.maxAniso > 1) {
      gl.texParameterf(gl.TEXTURE_2D, this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, this.maxAniso);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);

    entry.aspect = canvas.width / Math.max(1, canvas.height);
    entry.isLoaded = true;
    this.prints[index].aspect = entry.aspect;
  }

  private loadPhotoSheets(): void {
    const shortSide = Math.min(window.innerWidth, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    for (const sheet of PHOTO_SHEETS) {
      const optUrl = sheetUrlForScreen(sheet, shortSide, dpr);
      this.loadImageWithFallback(optUrl, sheet.original, (img, usedUrl) => {
        if (this.destroyed) return;
        this.sheetLoadedUrls[sheet.id] = usedUrl;

        const sw = img.naturalWidth;
        const sh = img.naturalHeight;
        const cellW = sw / 2;
        const cellH = sh / 2;
        const trim = Math.ceil(sw * 0.004);
        const cw = Math.max(1, Math.floor(cellW - trim * 2));
        const ch = Math.max(1, Math.floor(cellH - trim * 2));

        let anyUploaded = false;
        for (let i = 0; i < this.prints.length; i++) {
          const p = this.prints[i];
          if (p.isCustom || p.sheet !== sheet.id) continue;
          const col = p.cell % 2;
          const row = Math.floor(p.cell / 2);
          const sx = col * cellW + trim;
          const sy = row * cellH + trim;

          const off = document.createElement('canvas');
          off.width = cw;
          off.height = ch;
          const ctx = off.getContext('2d');
          if (!ctx) continue;
          ctx.drawImage(img, sx, sy, cellW - trim * 2, cellH - trim * 2, 0, 0, cw, ch);
          this.uploadCanvasTexture(i, off);
          anyUploaded = true;
        }

        if (anyUploaded) {
          this.updateThumbnailBackgrounds();
          this.requestRender();
        }
      });
    }
  }

  private loadImageWithFallback(
    primary: string,
    fallback: string,
    onLoad: (img: HTMLImageElement, usedUrl: string) => void,
  ): void {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let triedFallback = false;

    img.onload = () => onLoad(img, triedFallback ? fallback : primary);
    img.onerror = () => {
      if (!triedFallback && fallback !== primary) {
        triedFallback = true;
        img.src = fallback;
      }
    };
    img.src = primary;
  }

  private rebuildNumberSpans(): void {
    const layer = this.refs.numbersLayer;
    layer.innerHTML = '';
    this.numberSpans = [];
    for (let i = 0; i < this.prints.length; i++) {
      const span = document.createElement('span');
      span.className = 'ombry-num';
      span.textContent = formatPrintNo(i);
      layer.appendChild(span);
      this.numberSpans.push(span);
    }
  }

  private initRevealDelays(): void {
    // 0.055s per line in DOM order
    const lines = this.refs.projectSection.querySelectorAll<HTMLElement>('.ombry-line-inner');
    lines.forEach((el, idx) => {
      el.style.setProperty('--reveal-delay', `${(idx * 0.055).toFixed(3)}s`);
    });
    // Thumbnails: 0.3s + 0.07s each
    this.refs.thumbBtns.forEach((btn, idx) => {
      btn.style.setProperty('--thumb-delay', `${(0.3 + idx * 0.07).toFixed(3)}s`);
    });
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.boundResize);
    window.addEventListener('wheel', this.boundWheel, { passive: false });
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('dragover', this.boundDragOver);
    window.addEventListener('drop', this.boundDrop);

    const c = this.refs.canvas;
    c.addEventListener('pointerdown', this.boundPointerDown);
    c.addEventListener('pointermove', this.boundPointerMove);
    c.addEventListener('pointerup', this.boundPointerUp);
    c.addEventListener('pointercancel', this.boundPointerUp);
    c.addEventListener('webglcontextlost', this.boundContextLost);
    c.addEventListener('webglcontextrestored', this.boundContextRestored);

    this.refs.themeBtn.addEventListener('click', this.boundThemeClick);
    this.refs.frontBtn.addEventListener('click', this.boundFrontClick);
    this.refs.loadBtn.addEventListener('click', this.boundLoadClick);
    this.refs.backBtn.addEventListener('click', this.boundBackClick);
    this.refs.fileInput.addEventListener('change', this.boundFileChange);

    this.refs.thumbBtns.forEach((btn, slot) => {
      const onEnter = () => {
        if (this.projectState !== 'open' && this.projectState !== 'opening') return;
        if (this.soakHoverTimer !== null) window.clearTimeout(this.soakHoverTimer);
        if (this.reducedMotion) {
          this.selectThumbnail(slot);
          return;
        }
        this.soakHoverTimer = window.setTimeout(() => {
          this.soakHoverTimer = null;
          this.selectThumbnail(slot);
        }, 60);
      };
      const onLeave = () => {
        if (this.soakHoverTimer !== null) {
          window.clearTimeout(this.soakHoverTimer);
          this.soakHoverTimer = null;
        }
      };
      const onClick = (e: MouseEvent) => {
        e.stopPropagation();
        if (this.soakHoverTimer !== null) {
          window.clearTimeout(this.soakHoverTimer);
          this.soakHoverTimer = null;
        }
        this.selectThumbnail(slot);
      };
      btn.addEventListener('pointerenter', onEnter);
      btn.addEventListener('pointerleave', onLeave);
      btn.addEventListener('click', onClick);
      this.thumbCleanup.push(() => {
        btn.removeEventListener('pointerenter', onEnter);
        btn.removeEventListener('pointerleave', onLeave);
        btn.removeEventListener('click', onClick);
      });
    });
  }

  private handleResize(snap = true): void {
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    const canvas = this.refs.canvas;
    const bw = Math.max(1, Math.round(W * this.dpr));
    const bh = Math.max(1, Math.round(H * this.dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }

    this.layout = computeLayout(W, H, this.prints);

    // Resize rail vertex buffer conservatively
    // Each dot: 10 triangles * 3 verts = 30 verts; drawn once normal + up to all for marker overdraw;
    // plus marker: 2 quads = 4 triangles = 12 verts.
    const dotCount = this.layout.dotPositions.length;
    const neededVerts = dotCount * DOT_SIDES * 3 * 2 + 12;
    if (this.railVerts.length < neededVerts * 5) {
      this.railVerts = new Float32Array(neededVerts * 5);
    }

    // Snap camera springs to new goals on resize
    const camGoal = computeCameraTarget(this.pitchTarget, this.layout);
    if (snap) {
      this.pitchSpring.goal = this.pitchTarget;
      this.pitchSpring.x = this.pitchTarget;
      this.pitchSpring.v = 0;
      this.liftSpring.goal = camGoal.lift;
      this.liftSpring.x = camGoal.lift;
      this.liftSpring.v = 0;
      this.distSpring.goal = camGoal.distance;
      this.distSpring.x = camGoal.distance;
      this.distSpring.v = 0;
    } else {
      this.liftSpring.goal = camGoal.lift;
      this.liftSpring.x = camGoal.lift;
      this.liftSpring.v = 0;
      this.distSpring.goal = camGoal.distance;
      this.distSpring.x = camGoal.distance;
      this.distSpring.v = 0;
    }

    // Reset rail position history so resize cannot kick the paper
    const railX = positionToRailX(this.getTotalPos(), this.layout);
    this.prevRailX = railX;
    this.prevPrevRailX = railX;
    this.hasRailHistory = true;

    // Keep open print clamped on screen
    this.clampOpenPanOffset();
    this.refreshUiRects();
    this.updateThumbnailBackgrounds();

    if (this.firstPaintDone) {
      this.requestRender();
    }
  }

  private refreshUiRects(): void {
    this.wordmarkRect = this.refs.wordmark.getBoundingClientRect();
    this.controlsRect = this.refs.controls.getBoundingClientRect();
    this.captionRect = this.refs.caption.getBoundingClientRect();
  }

  private getTotalPos(): number {
    let p = this.ringSpring.x;
    for (const g of this.glides) p += g.prevVal;
    return p;
  }

  private getFutureTargetPos(): number {
    let p = this.ringTarget;
    for (const g of this.glides) p += g.delta;
    return p;
  }

  private addGlide(delta: number, duration: number): void {
    if (Math.abs(delta) < 1e-6) return;
    if (this.reducedMotion) {
      this.ringTarget += delta;
      this.ringSpring.goal = this.ringTarget;
      this.ringSpring.x = this.ringTarget;
      this.ringSpring.v = 0;
      this.requestRender();
      return;
    }
    this.glides.push({ delta, elapsed: 0, duration, prevVal: 0 });
    this.requestRender();
  }

  private handleWheel(e: WheelEvent): void {
    if (e.ctrlKey || e.metaKey) return; // leave browser zoom alone
    e.preventDefault();

    const nowSec = performance.now() * 0.001;
    if (this.projectState === 'open' || this.projectState === 'opening') {
      this.closeProject();
      this.wheelIgnoreUntil = nowSec + 0.9;
      return;
    }
    if (nowSec < this.wheelIgnoreUntil) {
      this.wheelIgnoreUntil = Math.max(this.wheelIgnoreUntil, nowSec + 0.25);
      return;
    }

    let dx = e.deltaX;
    let dy = e.deltaY;
    if (e.deltaMode === 1) {
      dx *= 33;
      dy *= 33;
    } else if (e.deltaMode === 2) {
      dx *= this.layout.H;
      dy *= this.layout.H;
    }
    const raw = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    const stepPx = stepDistanceAt(this.getTotalPos(), this.layout);
    const dPos = raw / stepPx;

    if (this.reducedMotion) {
      this.ringTarget = Math.round(this.ringTarget + (raw > 0 ? 1 : -1));
      this.ringSpring.goal = this.ringTarget;
      this.ringSpring.x = this.ringTarget;
      this.ringSpring.v = 0;
      this.requestRender();
      return;
    }

    this.ringTarget += dPos;
    this.lastWheelSec = this.simTime;
    this.wheelNeedsSnap = true;
    this.requestRender();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const activeEl = document.activeElement;
    const isBtnFocused = activeEl instanceof HTMLButtonElement;

    if (e.key === 'Escape') {
      if (this.projectState === 'open' || this.projectState === 'opening') {
        e.preventDefault();
        this.closeProject();
      }
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      if (isBtnFocused) return; // let focused button activate naturally
      e.preventDefault();
      if (this.projectState === 'open' || this.projectState === 'opening') {
        this.closeProject();
      } else {
        const frontIdx = wrapMod(Math.round(this.getFutureTargetPos()), this.prints.length);
        this.openProject(frontIdx);
      }
      return;
    }

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (this.projectState === 'open' || this.projectState === 'opening') {
        this.closeProject();
        return;
      }
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      this.addGlide(dir, 1.5);
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (this.projectState === 'open' || this.projectState === 'opening') return;
      e.preventDefault();
      const stepRad = (12 * Math.PI) / 180;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      this.pitchTarget = clamp(this.pitchTarget + dir * stepRad, MIN_PITCH_RAD, MAX_PITCH_RAD);
      if (this.reducedMotion) {
        this.snapCameraToGoals();
      }
      this.requestRender();
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.activePointerId = e.pointerId;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
    this.isDragging = false;
    this.dragStartTarget = this.ringTarget;
    this.dragStartPitch = this.pitchTarget;
    this.dragStartOpenPan = this.openPanOffset;
    this.dragStepDist = stepDistanceAt(this.getTotalPos(), this.layout);
    this.refs.canvas.setPointerCapture(e.pointerId);
    this.refs.canvas.focus({ preventScroll: true });
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId) return;
    const dx = e.clientX - this.pointerDownX;
    const dy = e.clientY - this.pointerDownY;

    if (!this.isDragging) {
      if (Math.hypot(dx, dy) < 6) return;
      this.isDragging = true;
      this.refs.canvas.classList.add('is-dragging');
      this.wheelNeedsSnap = false;
      // Fold any in-progress glides cleanly when user grabs the ring
      if (this.projectState === 'closed' || this.projectState === 'closing') {
        this.foldActiveGlides();
        this.dragStartTarget = this.ringSpring.x;
        this.ringTarget = this.ringSpring.x;
        this.ringSpring.goal = this.ringSpring.x;
      }
    }

    if (this.projectState === 'open' || this.projectState === 'opening') {
      this.openPanOffset = this.dragStartOpenPan - dx / Math.max(0.01, this.lastOpenZoom);
      this.clampOpenPanOffset();
      this.requestRender();
      return;
    }

    this.ringTarget = this.dragStartTarget - dx / this.dragStepDist;
    this.ringSpring.goal = this.ringTarget;

    const dPitch = ((dy * 0.28) * Math.PI) / 180;
    this.pitchTarget = clamp(this.dragStartPitch + dPitch, MIN_PITCH_RAD, MAX_PITCH_RAD);

    if (this.reducedMotion) {
      this.ringSpring.x = this.ringTarget;
      this.ringSpring.v = 0;
      this.snapCameraToGoals();
    }
    this.requestRender();
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId) return;
    if (this.refs.canvas.hasPointerCapture(e.pointerId)) {
      this.refs.canvas.releasePointerCapture(e.pointerId);
    }
    const wasDragging = this.isDragging;
    this.activePointerId = null;
    this.isDragging = false;
    this.refs.canvas.classList.remove('is-dragging');

    if (wasDragging) {
      if (this.projectState === 'closed' || this.projectState === 'closing') {
        const speed = this.ringSpring.v;
        if (Math.abs(speed) > 0.4) {
          const dir = Math.sign(speed);
          let carried = this.ringSpring.x + speed * 0.3;
          // Never short of the goal in that direction
          if (dir > 0) carried = Math.max(carried, this.ringSpring.goal);
          else carried = Math.min(carried, this.ringSpring.goal);
          let snapped = Math.round(carried);
          if ((snapped - this.ringSpring.x) * dir < 0.14 * Math.abs(speed)) {
            snapped += dir;
          }
          this.ringTarget = snapped;
        } else {
          this.ringTarget = Math.round(this.ringTarget);
        }
        if (this.reducedMotion) {
          this.ringSpring.goal = this.ringTarget;
          this.ringSpring.x = this.ringTarget;
          this.ringSpring.v = 0;
        }
        this.requestRender();
      }
      return;
    }

    // Click / tap
    if (this.projectState === 'open' || this.projectState === 'opening') {
      this.closeProject();
      return;
    }

    const hit = this.hitTestPrint(e.clientX, e.clientY);
    if (hit !== -1) {
      this.openProject(hit);
    }
  }

  private foldActiveGlides(): void {
    if (this.glides.length === 0) return;
    let sum = 0;
    for (const g of this.glides) sum += g.prevVal;
    this.glides = [];
    this.ringTarget += sum;
    this.ringSpring.goal += sum;
    this.ringSpring.x += sum;
  }

  private hitTestPrint(sx: number, sy: number): number {
    let bestIdx = -1;
    let bestDepth = Infinity;
    for (const o of this.lastOutlines) {
      if (o.cosAngle < 0.15) continue;
      if (pointInPolySignedDist(sx, sy, o.pts) >= 0) {
        if (o.depth < bestDepth) {
          bestDepth = o.depth;
          bestIdx = o.index;
        }
      }
    }
    return bestIdx;
  }

  private openProject(index: number): void {
    const n = this.prints.length;
    if (n === 0) return;
    this.openIndex = wrapMod(index, n);
    this.wheelNeedsSnap = false;
    this.foldActiveGlides();

    // Turn ring to chosen print by shorter way
    const curRound = this.ringTarget;
    const delta = shortestWrappedDelta(curRound, this.openIndex, n);
    if (Math.abs(delta) > 1e-4) {
      const extra = Math.max(0, Math.abs(delta) - 1);
      const dur = Math.min(2.2, 1.5 + extra * 0.2);
      this.addGlide(delta, dur);
    }

    // Rank neighbours nearest first, capped at 8
    for (let i = 0; i < n; i++) {
      const d = Math.abs(shortestWrappedDelta(this.openIndex, i, n));
      this.openRanks[i] = i === this.openIndex ? 0 : Math.min(8, Math.round(d));
      this.printRollStart[i] = this.printRoll[i];
    }

    this.projectState = 'opening';
    this.projectPStart = this.projectP;
    this.projectElapsed = 0;
    this.wordsRevealed = false;
    this.captionLocked = false;
    this.veilAtOpen = this.veil2;
    this.openPanOffset = 0;

    // Populate project text & thumbnails
    this.populateProjectText(this.openIndex);
    this.thumbPrintIndices = [0, 1, 2, 3].map((k) => (this.openIndex + k) % n);
    this.displayedSlot = 0;
    this.wantedSlot = 0;
    this.soakActive = false;
    this.updateThumbnailBackgrounds();
    this.updateThumbnailWantedClasses();

    // Reset reveal classes until 1.5s mark
    this.refs.projectSection.classList.remove('is-words-in', 'is-words-out');
    this.refs.projectSection.inert = true;
    this.refs.thumbsRow.classList.remove('is-thumbs-in', 'is-thumbs-out');
    this.refs.thumbsRow.inert = true;

    document.documentElement.setAttribute('data-project-open', 'true');
    this.updateBodyState();

    if (this.reducedMotion) {
      this.projectP = 1;
      this.projectState = 'open';
      for (let i = 0; i < n; i++) {
        this.printRoll[i] = i === this.openIndex ? 0 : 1;
      }
      this.veil1 = 1;
      this.veil2 = 1;
      this.revealProjectUI();
      this.captionLocked = true;
      this.updateCaption(this.openIndex, false);
    }

    this.requestRender();
  }

  private revealProjectUI(): void {
    if (this.wordsRevealed) return;
    this.wordsRevealed = true;
    this.refs.projectSection.inert = false;
    this.refs.thumbsRow.inert = false;
    // Force reflow before adding transition class so masks reliably rise
    void this.refs.projectSection.offsetHeight;
    this.refs.projectSection.classList.remove('is-words-out');
    this.refs.projectSection.classList.add('is-words-in');
    this.refs.thumbsRow.classList.remove('is-thumbs-out');
    this.refs.thumbsRow.classList.add('is-thumbs-in');
  }

  private closeProject(): void {
    if (this.projectState === 'closed' || this.projectState === 'closing') return;
    if (this.soakHoverTimer !== null) {
      window.clearTimeout(this.soakHoverTimer);
      this.soakHoverTimer = null;
    }

    const wasFullyOpen = this.projectP >= 0.99;

    this.projectState = 'closing';
    this.projectPStart = this.projectP;
    this.projectElapsed = 0;
    this.wordsRevealed = false;
    this.captionLocked = false;
    for (let i = 0; i < this.prints.length; i++) {
      this.printRollStart[i] = this.printRoll[i];
    }

    // Words & thumbnails leave together in 0.28s
    this.refs.projectSection.classList.remove('is-words-in');
    this.refs.projectSection.classList.add('is-words-out');
    this.refs.projectSection.inert = true;
    this.refs.thumbsRow.classList.remove('is-thumbs-in');
    this.refs.thumbsRow.classList.add('is-thumbs-out');
    this.refs.thumbsRow.inert = true;

    document.documentElement.removeAttribute('data-project-open');

    // Return tilt to 0; if fully open, snap ring camera to level immediately
    this.pitchTarget = 0;
    if (wasFullyOpen || this.reducedMotion) {
      this.snapCameraToGoals();
    }

    // Soak back to the print's own photo
    this.selectThumbnail(0);

    // Return focus to canvas
    this.refs.canvas.focus({ preventScroll: true });
    this.updateBodyState();

    if (this.reducedMotion) {
      this.projectP = 0;
      this.projectState = 'closed';
      this.openPanOffset = 0;
      this.printRoll.fill(0);
      this.veil1 = 0;
      this.veil2 = 0;
      this.displayedSlot = 0;
      this.wantedSlot = 0;
      this.soakActive = false;
      this.updateBodyState();
    }

    this.requestRender();
  }

  private populateProjectText(idx: number): void {
    const p = this.prints[idx];
    const total = formatPrintNo(this.prints.length - 1);
    this.refs.projectNo.textContent = `NO ${formatPrintNo(idx)} / ${total}`;
    this.refs.projectTitle.textContent = p.title;
    this.refs.factSeries.textContent = p.series;
    this.refs.factMood.textContent = p.mood;
    this.refs.factShot.textContent = p.shot;
    this.refs.factWork.textContent = p.work;
    this.refs.noteLine1.textContent = p.noteLines[0];
    this.refs.noteLine2.textContent = p.noteLines[1];
    this.refs.noteLine3.textContent = p.noteLines[2];
  }

  private updateThumbnailBackgrounds(): void {
    const { thumbW, thumbH } = this.layout;
    this.refs.thumbBtns.forEach((btn, slot) => {
      const pIdx = this.thumbPrintIndices[slot] ?? 0;
      const p = this.prints[pIdx];
      if (!p) return;
      btn.setAttribute('aria-label', `Show print ${formatPrintNo(pIdx)}: ${p.title}`);
      btn.style.backgroundColor = p.placeholder;
      if (p.isCustom && p.customUrl) {
        btn.style.backgroundImage = `url("${p.customUrl}")`;
        btn.style.backgroundSize = 'cover';
        btn.style.backgroundPosition = 'center';
        return;
      }
      const sheetUrl = this.sheetLoadedUrls[p.sheet];
      if (!sheetUrl) {
        btn.style.backgroundImage = 'none';
        return;
      }
      const col = p.cell % 2;
      const row = Math.floor(p.cell / 2);
      const cellH = thumbW * 1.5;
      const spare = Math.max(0, cellH - thumbH);
      const offY = clamp(0.7 * p.keepY, 0, 1) * spare;
      btn.style.backgroundImage = `url("${sheetUrl}")`;
      btn.style.backgroundSize = `${thumbW * 2}px auto`;
      btn.style.backgroundPosition = `${-col * thumbW}px ${-(row * cellH + offY)}px`;
    });
  }

  private updateThumbnailWantedClasses(): void {
    this.refs.thumbBtns.forEach((btn, slot) => {
      btn.classList.toggle('is-wanted', slot === this.wantedSlot);
      btn.setAttribute('aria-pressed', slot === this.wantedSlot ? 'true' : 'false');
    });
  }

  private selectThumbnail(slot: number): void {
    this.wantedSlot = slot;
    this.updateThumbnailWantedClasses();
    if (this.reducedMotion) {
      this.displayedSlot = slot;
      this.soakActive = false;
      this.requestRender();
      return;
    }
    if (!this.soakActive && this.wantedSlot !== this.displayedSlot) {
      this.startSoak(this.displayedSlot, this.wantedSlot);
    }
  }

  private startSoak(fromSlot: number, toSlot: number): void {
    this.soakActive = true;
    this.soakFromSlot = fromSlot;
    this.soakToSlot = toSlot;
    this.soakElapsed = 0;
    this.requestRender();
  }

  private resetFrontView(): void {
    this.pitchTarget = 0;
    if (this.reducedMotion) {
      this.snapCameraToGoals();
    }
    this.requestRender();
  }

  private toggleTheme(): void {
    if (this.dropActive) return;
    const next: 'light' | 'dark' = this.theme === 'light' ? 'dark' : 'light';
    // Label swaps at once
    this.refs.themeBtn.textContent = next === 'dark' ? 'LIGHT' : 'DARK';

    if (this.reducedMotion) {
      this.theme = next;
      this.applyRootTheme(next);
      this.requestRender();
      return;
    }

    const rect = this.refs.themeBtn.getBoundingClientRect();
    this.dropOriginX = rect.left + rect.width * 0.5;
    this.dropOriginY = rect.top + rect.height * 0.5;
    this.dropMaxR = computeDropMaxRadius(
      this.dropOriginX,
      this.dropOriginY,
      this.layout.W,
      this.layout.H,
    );
    this.dropFrom = this.theme;
    this.dropTo = next;
    this.dropElapsed = 0;
    this.dropActive = true;
    this.collectDropTextElements();
    this.requestRender();
  }

  private applyRootTheme(t: 'light' | 'dark'): void {
    if (t === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = THEMES[t].page;
    this.updateBodyState();
  }

  private collectDropTextElements(): void {
    const r = this.refs;
    const els: Array<{ el: HTMLElement; kind: 'ink' | 'muted' }> = [
      { el: r.wordmark, kind: 'ink' },
      { el: r.themeBtn, kind: 'ink' },
      { el: r.frontBtn, kind: 'ink' },
      { el: r.loadBtn, kind: 'ink' },
      { el: r.captionCounter, kind: 'ink' },
      { el: r.captionTitle, kind: 'ink' },
      { el: r.projectNo, kind: 'muted' },
      { el: r.projectTitle, kind: 'ink' },
      { el: r.factSeries, kind: 'ink' },
      { el: r.factMood, kind: 'ink' },
      { el: r.factShot, kind: 'ink' },
      { el: r.factWork, kind: 'ink' },
      { el: r.noteLine1, kind: 'ink' },
      { el: r.noteLine2, kind: 'ink' },
      { el: r.noteLine3, kind: 'ink' },
      { el: r.backBtn, kind: 'ink' },
    ];
    r.projectSection.querySelectorAll<HTMLElement>('.ombry-fact-label').forEach((el) => {
      els.push({ el, kind: 'muted' });
    });
    for (const span of this.numberSpans) {
      els.push({ el: span, kind: span.classList.contains('is-active') ? 'ink' : 'muted' });
    }
    this.dropElements = els;
  }

  private updateDropTextGradients(e: number): void {
    const oldPal = THEMES[this.dropFrom];
    const newPal = THEMES[this.dropTo];
    const ox = this.dropOriginX;
    const oy = this.dropOriginY;

    for (const item of this.dropElements) {
      const rect = item.el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const isActiveNum = item.el.classList.contains('ombry-num')
        ? item.el.classList.contains('is-active')
        : item.kind === 'ink';
      const oldCol = isActiveNum ? oldPal.ink : oldPal.muted;
      const newCol = isActiveNum ? newPal.ink : newPal.muted;

      const cx = rect.left + rect.width * 0.5 - ox;
      const cy = rect.top + rect.height * 0.5 - oy;
      const ang = Math.atan2(cy, cx);
      const r = computeDropRadiusAtAngle(e, this.dropMaxR, ang, this.dropElapsed);
      const lx = ox - rect.left;
      const ly = oy - rect.top;

      const st = item.el.style;
      st.color = 'transparent';
      st.webkitBackgroundClip = 'text';
      st.backgroundClip = 'text';
      st.backgroundImage = `radial-gradient(circle at ${lx.toFixed(1)}px ${ly.toFixed(1)}px, ${newCol} ${r.toFixed(1)}px, ${oldCol} ${(r + 1.5).toFixed(1)}px)`;
    }
  }

  private clearDropTextGradients(): void {
    for (const item of this.dropElements) {
      const st = item.el.style;
      st.color = '';
      st.webkitBackgroundClip = '';
      st.backgroundClip = '';
      st.backgroundImage = '';
    }
    this.dropElements = [];
  }

  private handleDrop(e: DragEvent): void {
    e.preventDefault();
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    void this.loadVisitorFiles(Array.from(files));
  }

  private revokeCustomUrls(): void {
    for (const u of this.customObjectUrls) {
      URL.revokeObjectURL(u);
    }
    this.customObjectUrls = [];
  }

  private async loadVisitorFiles(files: File[]): Promise<void> {
    const imgs = files.filter((f) => f.type.startsWith('image/')).slice(0, 24);
    if (imgs.length === 0) return;

    const prepared: Array<{
      spec: PrintSpec;
      canvas: HTMLCanvasElement;
      objectUrl: string;
    }> = [];
    const year = String(new Date().getFullYear());

    for (let i = 0; i < imgs.length; i++) {
      const file = imgs[i];
      const objectUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image load failed'));
          el.src = objectUrl;
        });
        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const cw = Math.max(1, Math.round(img.naturalWidth * scale));
        const ch = Math.max(1, Math.round(img.naturalHeight * scale));
        const off = document.createElement('canvas');
        off.width = cw;
        off.height = ch;
        const ctx = off.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          continue;
        }
        ctx.drawImage(img, 0, 0, cw, ch);

        const title = file.name.replace(/\.[^/.]+$/, '') || `Photo ${i + 1}`;
        prepared.push({
          canvas: off,
          objectUrl,
          spec: {
            id: prepared.length + 1,
            title,
            sheet: -1,
            cell: 0,
            baseW: 320,
            baseH: 380,
            baseGap: 32,
            keepX: 0.5,
            keepY: 0.5,
            placeholder: '#3a2f3d',
            series: 'Your photos',
            mood: 'As loaded',
            shot: year,
            work: 'On this device only',
            noteLines: [
              'Your photograph, hung on the ring.',
              'It has not been uploaded anywhere',
              'and is gone when the page closes.',
            ],
            paperBorder: false,
            customUrl: objectUrl,
            isCustom: true,
            aspect: cw / ch,
          },
        });
      } catch {
        URL.revokeObjectURL(objectUrl);
      }
    }

    if (prepared.length === 0 || this.destroyed || !this.gl) return;

    // Close project if open
    if (this.projectState !== 'closed') {
      this.projectState = 'closed';
      this.projectP = 0;
      this.wordsRevealed = false;
      this.captionLocked = false;
      this.refs.projectSection.classList.remove('is-words-in', 'is-words-out');
      this.refs.projectSection.inert = true;
      this.refs.thumbsRow.classList.remove('is-thumbs-in', 'is-thumbs-out');
      this.refs.thumbsRow.inert = true;
      document.documentElement.removeAttribute('data-project-open');
    }

    // Replace all prints atomically and rest on the first
    this.revokeCustomUrls();
    this.customObjectUrls = prepared.map((p) => p.objectUrl);
    this.prints = prepared.map((p) => p.spec);

    this.ringTarget = 0;
    this.ringSpring = { goal: 0, x: 0, v: 0 };
    this.glides = [];
    this.wheelNeedsSnap = false;
    this.pitchTarget = 0;
    this.veil1 = 0;
    this.veil2 = 0;
    this.openPanOffset = 0;

    this.initPrintState();
    this.initPlaceholderTextures(this.gl);
    prepared.forEach((p, idx) => this.uploadCanvasTexture(idx, p.canvas));
    this.rebuildNumberSpans();
    this.handleResize(true);
    this.updateCaption(0, false);
    this.populateProjectText(0);
    this.updateBodyState();
    this.requestRender();
  }

  private clampOpenPanOffset(): void {
    if (this.prints.length === 0 || !this.layout) return;
    const item = this.layout.items[this.openIndex];
    if (!item) return;
    const box = this.getActiveOpenBox();
    const zoom = Math.max(0.01, box.zoom);
    const halfScreenW = item.width * zoom * 0.5;
    const baseCx = box.centreX;
    // screenCx = baseCx - openPanOffset * zoom
    // Keep [screenCx - halfScreenW, screenCx + halfScreenW] within [24, W - 24]
    const minCx = Math.min(this.layout.W * 0.5, 24 + halfScreenW);
    const maxCx = Math.max(this.layout.W * 0.5, this.layout.W - 24 - halfScreenW);
    const curCx = clamp(baseCx - this.openPanOffset * zoom, minCx, maxCx);
    this.openPanOffset = (baseCx - curCx) / zoom;
  }

  private getActiveOpenBox() {
    const item = this.layout.items[this.openIndex] ?? this.layout.items[0];
    let tallTextTop: number | undefined;
    if (this.layout.tier === 'tall') {
      const rect = this.refs.projectCol.getBoundingClientRect();
      if (rect.height > 0) {
        tallTextTop = rect.top;
      }
    }
    return computeOpenBox(this.layout, item.width, item.height, tallTextTop);
  }

  private updateCaption(index: number, animate: boolean): void {
    const n = this.prints.length;
    if (n === 0) return;
    const wrapped = wrapMod(index, n);
    const total = formatPrintNo(n - 1);
    this.refs.captionCounter.textContent = `${formatPrintNo(wrapped)} / ${total}`;

    const title = this.prints[wrapped].title;
    if (this.captionIndex !== wrapped || !this.firstPaintDone) {
      this.captionIndex = wrapped;
      const titleEl = this.refs.captionTitle;
      titleEl.textContent = title;
      if (animate && !this.reducedMotion) {
        titleEl.classList.remove('is-rising');
        void titleEl.offsetWidth;
        titleEl.classList.add('is-rising');
      }
      this.refreshUiRects();
      this.updateBodyState();
    }
  }

  private updateBodyState(): void {
    document.body.dataset.theme = this.theme;
    document.body.dataset.project = this.projectState;
    document.body.dataset.print = formatPrintNo(this.captionIndex);
    document.body.dataset.count = String(this.prints.length);
  }

  private snapCameraToGoals(): void {
    const g = computeCameraTarget(this.pitchTarget, this.layout);
    this.pitchSpring = { goal: this.pitchTarget, x: this.pitchTarget, v: 0 };
    this.liftSpring = { goal: g.lift, x: g.lift, v: 0 };
    this.distSpring = { goal: g.distance, x: g.distance, v: 0 };
  }

  private snapAllToGoals(): void {
    this.foldActiveGlides();
    this.ringTarget = Math.round(this.ringTarget);
    this.ringSpring = { goal: this.ringTarget, x: this.ringTarget, v: 0 };
    this.snapCameraToGoals();
    for (const p of this.paper) {
      p.sway = p.swayV = p.flare = p.flareV = p.drawnSway = p.drawnFlare = p.hemLift = 0;
    }
    this.ripple = { x: 0, v: 0 };
    this.rippleVals.fill(0);
  }

  private requestRender(): void {
    if (this.destroyed || this.rafId !== null) return;
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame((now) => this.tick(now));
  }

  private tick(nowMs: number): void {
    this.rafId = null;
    if (this.destroyed) return;

    const rawDt = (nowMs - this.lastFrameMs) * 0.001;
    this.lastFrameMs = nowMs;
    const dt = clamp(rawDt || 1 / 60, 1 / 240, 1 / 30);

    // Two equal simulation steps per animation frame (Section 11)
    const subDt = dt * 0.5;
    this.stepSimulation(subDt);
    this.stepSimulation(subDt);

    this.renderFrame();

    if (!this.isSettled()) {
      this.rafId = requestAnimationFrame((t) => this.tick(t));
    }
  }

  private stepSimulation(dt: number): void {
    this.simTime += dt;

    // Wheel snap 0.16s after last wheel event
    if (this.wheelNeedsSnap && !this.isDragging && this.simTime - this.lastWheelSec >= 0.16) {
      this.ringTarget = Math.round(this.ringTarget);
      this.wheelNeedsSnap = false;
    }

    // Ring spring
    const stiffness = this.isDragging ? 140 : 30;
    stepWheelSpring(this.ringSpring, this.ringTarget, stiffness, dt, this.isDragging);

    // Glides
    for (let i = this.glides.length - 1; i >= 0; i--) {
      const g = this.glides[i];
      g.elapsed += dt;
      const t = clamp(g.elapsed / g.duration, 0, 1);
      g.prevVal = g.delta * EASE_STEP(t);
      if (t >= 1) {
        this.ringTarget += g.delta;
        this.ringSpring.goal += g.delta;
        this.ringSpring.x += g.delta;
        this.glides.splice(i, 1);
      }
    }

    // Rail X & Paper physics
    const totalPos = this.getTotalPos();
    const railX = positionToRailX(totalPos, this.layout);
    if (!this.hasRailHistory) {
      this.prevRailX = railX;
      this.prevPrevRailX = railX;
      this.hasRailHistory = true;
    }

    const vel = (railX - this.prevRailX) / dt;
    const rawAcc = (railX - 2 * this.prevRailX + this.prevPrevRailX) / (dt * dt);
    const acc = this.reducedMotion ? 0 : clamp(rawAcc, -30000, 30000);
    const spin = this.reducedMotion ? 0 : vel / Math.max(1, this.layout.R);

    this.prevPrevRailX = this.prevRailX;
    this.prevRailX = railX;

    if (!this.reducedMotion) {
      for (let i = 0; i < this.prints.length; i++) {
        stepPaperPhysics(
          this.paper[i],
          acc,
          spin,
          this.layout.items[i].height,
          this.layout.H0,
          this.layout.R,
          dt,
        );
      }
      stepRipple(this.ripple, acc, dt);
    }

    this.rippleHead = (this.rippleHead + 1) % RIPPLE_HISTORY;
    this.rippleVals[this.rippleHead] = this.ripple.x;
    this.rippleTimes[this.rippleHead] = this.simTime;

    // Camera soft springs
    const camGoal = computeCameraTarget(this.pitchTarget, this.layout);
    stepSoftSpring(this.pitchSpring, this.pitchTarget, 5, dt, 5);
    stepSoftSpring(this.liftSpring, camGoal.lift, 3.2, dt, 5);
    stepSoftSpring(this.distSpring, camGoal.distance, 3, dt, 5);

    // Project open / close progression
    if (this.projectState === 'opening') {
      this.projectElapsed += dt;
      const dur = this.reducedMotion ? 0.01 : 2.4;
      const pt = clamp(this.projectElapsed / dur, 0, 1);
      this.projectP = this.projectPStart + (1 - this.projectPStart) * EASE_OPEN(pt);

      for (let i = 0; i < this.prints.length; i++) {
        if (i === this.openIndex) {
          this.printRoll[i] = 0;
          continue;
        }
        const delay = this.reducedMotion ? 0 : 0.06 * this.openRanks[i];
        const rDur = this.reducedMotion ? 0.01 : 1.75;
        const rt = clamp((this.projectElapsed - delay) / rDur, 0, 1);
        this.printRoll[i] =
          this.printRollStart[i] + (1 - this.printRollStart[i]) * EASE_ROLL_UP(rt);
      }

      if (!this.wordsRevealed && this.projectElapsed >= (this.reducedMotion ? 0 : 1.5)) {
        this.revealProjectUI();
      }

      if (this.projectElapsed >= dur) {
        this.projectP = 1;
        this.projectState = 'open';
        this.captionLocked = true;
        this.updateCaption(this.openIndex, true);
        this.updateBodyState();
      }
    } else if (this.projectState === 'closing') {
      this.projectElapsed += dt;
      const delayP = this.reducedMotion ? 0 : 0.15;
      const durP = this.reducedMotion ? 0.01 : 2.8;
      const pt = clamp((this.projectElapsed - delayP) / durP, 0, 1);
      this.projectP = this.projectPStart * (1 - EASE_CLOSE(pt));
      this.openPanOffset *= Math.exp(-6 * dt);

      let allUnrolled = true;
      for (let i = 0; i < this.prints.length; i++) {
        const delay = this.reducedMotion ? 0 : 0.4 + 0.07 * this.openRanks[i];
        const rDur = this.reducedMotion ? 0.01 : 2.0;
        const rt = clamp((this.projectElapsed - delay) / rDur, 0, 1);
        this.printRoll[i] = this.printRollStart[i] * (1 - EASE_CLOSE(rt));
        if (rt < 1) allUnrolled = false;
      }

      if (pt >= 1 && allUnrolled) {
        this.projectP = 0;
        this.openPanOffset = 0;
        this.printRoll.fill(0);
        this.projectState = 'closed';
        this.updateBodyState();
      }
    }

    // Veil cascaded approach
    const flat = this.projectP * this.projectP;
    let veilGoal = 0;
    if (this.projectState === 'opening' || this.projectState === 'open') {
      veilGoal = Math.max(this.veilAtOpen, smoothstep(this.projectElapsed / 1.7));
    } else if (this.projectState === 'closing') {
      veilGoal = clamp(14 * flat, 0, 1);
    }
    const vRate = veilGoal > this.veil1 ? 9 : 2.4;
    this.veil1 = approach(this.veil1, veilGoal, vRate, dt);
    this.veil2 = approach(this.veil2, this.veil1, vRate, dt);

    // Ink-soak progression
    if (this.soakActive) {
      this.soakElapsed += dt;
      const dur = this.reducedMotion ? 0.01 : 2.0;
      if (this.soakElapsed >= dur) {
        this.displayedSlot = this.soakToSlot;
        this.soakActive = false;
        this.soakElapsed = 0;
        if (this.wantedSlot !== this.displayedSlot) {
          this.startSoak(this.displayedSlot, this.wantedSlot);
        }
      }
    }

    // Liquid-drop theme transition
    if (this.dropActive) {
      this.dropElapsed += dt;
      const dur = this.reducedMotion ? 0.01 : 1.9;
      if (this.dropElapsed >= dur) {
        this.dropActive = false;
        this.theme = this.dropTo;
        this.clearDropTextGradients();
        this.applyRootTheme(this.theme);
      }
    }

    // Caption follows round(position) unless locked to opened print
    if (!this.captionLocked) {
      const idx = wrapMod(Math.round(totalPos), this.prints.length);
      if (idx !== this.captionIndex) {
        this.updateCaption(idx, true);
      }
    }
  }

  private sampleDelayedRipple(delaySec: number): number {
    if (delaySec <= 0) return this.rippleVals[this.rippleHead];
    const targetTime = this.simTime - delaySec;
    // Walk backward in ring buffer
    let idx = this.rippleHead;
    for (let step = 0; step < RIPPLE_HISTORY - 1; step++) {
      const prev = (idx - 1 + RIPPLE_HISTORY) % RIPPLE_HISTORY;
      if (this.rippleTimes[prev] <= targetTime) {
        const t0 = this.rippleTimes[prev];
        const t1 = this.rippleTimes[idx];
        const alpha = t1 > t0 ? clamp((targetTime - t0) / (t1 - t0), 0, 1) : 0;
        return this.rippleVals[prev] + (this.rippleVals[idx] - this.rippleVals[prev]) * alpha;
      }
      idx = prev;
    }
    return this.rippleVals[idx];
  }

  private isSettled(): boolean {
    if (this.isDragging) return false;
    if (this.glides.length > 0) return false;
    if (this.wheelNeedsSnap) return false;
    if (this.projectState === 'opening' || this.projectState === 'closing') return false;
    if (this.soakActive || this.wantedSlot !== this.displayedSlot) return false;
    if (this.dropActive) return false;

    const eps = 1e-4;
    if (
      Math.abs(this.ringSpring.x - this.ringTarget) > eps ||
      Math.abs(this.ringSpring.goal - this.ringTarget) > eps ||
      Math.abs(this.ringSpring.v) > eps
    ) {
      return false;
    }

    const camGoal = computeCameraTarget(this.pitchTarget, this.layout);
    if (
      Math.abs(this.pitchSpring.x - this.pitchTarget) > eps ||
      Math.abs(this.pitchSpring.v) > eps ||
      Math.abs(this.liftSpring.x - camGoal.lift) > 0.05 ||
      Math.abs(this.liftSpring.v) > 0.05 ||
      Math.abs(this.distSpring.x - camGoal.distance) > 0.05 ||
      Math.abs(this.distSpring.v) > 0.05
    ) {
      return false;
    }

    const targetVeil = this.projectState === 'open' ? 1 : 0;
    if (Math.abs(this.veil2 - targetVeil) > 1e-3 || Math.abs(this.veil1 - targetVeil) > 1e-3) {
      return false;
    }

    if (Math.abs(this.ripple.x) > 0.02 || Math.abs(this.ripple.v) > 0.02) {
      return false;
    }

    for (const p of this.paper) {
      if (
        Math.abs(p.sway) > 0.05 ||
        Math.abs(p.swayV) > 0.05 ||
        Math.abs(p.flare) > 0.05 ||
        Math.abs(p.flareV) > 0.05
      ) {
        return false;
      }
    }

    if (this.numberFading) return false;

    return true;
  }

  private setDropUniforms(
    gl: WebGL2RenderingContext,
    u: Record<string, WebGLUniformLocation | null>,
  ): void {
    const oldPal = THEMES[this.dropActive ? this.dropFrom : this.theme];
    const newPal = THEMES[this.dropActive ? this.dropTo : this.theme];
    const dropE = this.dropActive
      ? EASE_DROP(clamp(this.dropElapsed / (this.reducedMotion ? 0.01 : 1.9), 0, 1))
      : 0;

    gl.uniform1f(u.uDpr, this.dpr);
    gl.uniform1f(u.uViewportH, this.layout.H);
    gl.uniform1f(u.uDropActive, this.dropActive ? 1 : 0);
    gl.uniform2f(u.uDropOrigin, this.dropOriginX, this.dropOriginY);
    gl.uniform1f(u.uDropE, dropE);
    gl.uniform1f(u.uDropMaxR, this.dropMaxR);
    gl.uniform1f(u.uDropTime, this.dropElapsed);
    gl.uniform3fv(u.uPageOld, oldPal.pageRgb);
    gl.uniform3fv(u.uPageNew, newPal.pageRgb);
  }

  private renderFrame(): void {
    const gl = this.gl;
    if (!gl || !this.layout) return;

    const { W, H, R, D, U, circumference, items } = this.layout;
    gl.viewport(0, 0, this.refs.canvas.width, this.refs.canvas.height);

    // Compute blended camera
    const P = this.projectP;
    const flat = P * P;
    const k = (1 - flat) / R;

    const ringPitch = this.pitchSpring.x;
    const ringSteep = 1 - Math.cos(ringPitch);
    const ringLensShift = 0.0714 * this.layout.H0 * (1 - ringSteep);
    const ringLift = this.liftSpring.x;
    const ringDist = this.distSpring.x;

    const openBox = this.getActiveOpenBox();
    this.lastOpenZoom = openBox.zoom;
    const openDist = R + D / Math.max(0.01, openBox.zoom);
    const openLift = (openBox.top - H * 0.5) / Math.max(0.01, openBox.zoom);
    const openPan = (W * 0.5 - openBox.centreX) / Math.max(0.01, openBox.zoom) + this.openPanOffset;

    const pitch = ringPitch * (1 - P);
    const lensShift = ringLensShift * (1 - P);
    const distance = ringDist + (openDist - ringDist) * P;
    const lift = ringLift + (openLift - ringLift) * P;
    const pan = openPan * P;

    mat4PerspectiveShift(this.projMat, W, H, lensShift);
    mat4ViewPitch(this.viewMat, pan, lift, distance, pitch);
    mat4Mul(this.mvpMat, this.projMat, this.viewMat);

    // 1. Full-screen page colour without depth
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(this.bgProg);
    this.setDropUniforms(gl, this.bgU);
    gl.bindVertexArray(this.bgVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Clear depth for 3D scene
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // 2. Prints
    const totalPos = this.getTotalPos();
    const frontRailX = wrapMod(positionToRailX(totalPos, this.layout), circumference);
    const activeFrontIdx = wrapMod(Math.round(totalPos), this.prints.length);

    gl.useProgram(this.printProg);
    this.setDropUniforms(gl, this.printU);
    gl.uniformMatrix4fv(this.printU.uMVP, false, this.mvpMat);
    gl.uniform1f(this.printU.uK, k);
    gl.uniform1f(this.printU.uR, R);
    gl.uniform3fv(this.printU.uPaperBorder, THEMES.light.paperBorderRgb);
    gl.uniform1i(this.printU.uTexOld, 0);
    gl.uniform1i(this.printU.uTexNew, 1);
    gl.bindVertexArray(this.printVao);

    const outlines: PrintOutline[] = [];
    const printAngles: number[] = new Array(this.prints.length).fill(0);
    const printEffRolls: number[] = new Array(this.prints.length).fill(0);

    for (let i = 0; i < this.prints.length; i++) {
      const item = items[i];
      const spec = this.prints[i];
      const relX = wrapSigned(item.centre - frontRailX, circumference);
      const angle = relX / R;
      printAngles[i] = angle;

      const farAmt = smoothstep((Math.abs(angle) - Math.PI * 0.5) / (0.35 * Math.PI));
      const effRoll = Math.max(this.printRoll[i], this.veil2 * farAmt);
      printEffRolls[i] = effRoll;

      if (effRoll >= 0.993) continue;

      const ps = this.paper[i];
      const isOpenedPrint = i === this.openIndex && this.projectState !== 'closed';

      // Bind textures
      let oldTexIdx = i;
      let newTexIdx = i;
      let soakOn = false;

      if (isOpenedPrint) {
        if (this.soakActive) {
          oldTexIdx = this.thumbPrintIndices[this.soakFromSlot] ?? i;
          newTexIdx = this.thumbPrintIndices[this.soakToSlot] ?? i;
          soakOn = true;
        } else {
          oldTexIdx = this.thumbPrintIndices[this.displayedSlot] ?? i;
          newTexIdx = oldTexIdx;
        }
      }

      const tOld = this.textures[oldTexIdx] ?? this.textures[i];
      const tNew = this.textures[newTexIdx] ?? tOld;
      const sOld = this.prints[oldTexIdx] ?? spec;
      const sNew = this.prints[newTexIdx] ?? sOld;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tOld.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, tNew.tex);

      gl.uniform1f(this.printU.uCentreX, relX);
      gl.uniform1f(this.printU.uWidth, item.width);
      gl.uniform1f(this.printU.uHeight, item.height);
      gl.uniform1f(this.printU.uSway, ps.drawnSway);
      gl.uniform1f(this.printU.uFlare, ps.drawnFlare);
      gl.uniform1f(this.printU.uHemLift, ps.hemLift);
      gl.uniform1f(this.printU.uTexOldAspect, tOld.aspect);
      gl.uniform1f(this.printU.uTexNewAspect, tNew.aspect);
      gl.uniform2f(this.printU.uKeepOld, sOld.keepX, sOld.keepY);
      gl.uniform2f(this.printU.uKeepNew, sNew.keepX, sNew.keepY);
      gl.uniform1f(this.printU.uRoll, effRoll);
      gl.uniform1f(this.printU.uBorder, spec.paperBorder ? 1 : 0);

      if (soakOn) {
        const dur = this.reducedMotion ? 0.01 : 2.0;
        const e = EASE_SOAK(clamp(this.soakElapsed / dur, 0, 1));
        const { thumbW, thumbH, thumbGap, thumbOffsetY } = this.layout;
        const slot = this.soakToSlot;
        const zoom = Math.max(0.01, this.lastOpenZoom);
        const ox = (this.lastThumbShift + slot * (thumbW + thumbGap) + thumbW * 0.5) / zoom / item.height;
        const oy = 1 + (thumbOffsetY + thumbH * 0.5) / zoom / item.height;
        const { nearest, farthest } = computeSoakBounds(ox, oy, item.width / Math.max(1, item.height));
        const startR = nearest - 0.5 * 0.56 - 0.03;
        const endR = farthest + 0.34 + 0.03 + 0.01;
        const front = startR + (endR - startR) * e;

        gl.uniform1f(this.printU.uSoakActive, 1);
        gl.uniform2f(this.printU.uSoakOrigin, ox, oy);
        gl.uniform1f(this.printU.uSoakFront, front);
        gl.uniform1f(this.printU.uSoakE, e);
        gl.uniform1f(this.printU.uSoakTime, this.simTime);
        gl.uniform1f(this.printU.uSoakElapsed, this.soakElapsed);
        gl.uniform1f(this.printU.uPrintScreenH, this.lastOpenPrintScreenH);
      } else {
        gl.uniform1f(this.printU.uSoakActive, 0);
      }

      gl.drawElements(gl.TRIANGLES, this.printIndexCount, gl.UNSIGNED_SHORT, 0);

      // Build projected curved outline for hit testing & number occlusion (sample top & bottom edges)
      const effCos = Math.cos(angle * (1 - flat));
      if (effCos > 0.05) {
        const pts: number[] = [];
        const samples = 5;
        const vMax = 1 - effRoll;
        const loose = Math.pow(Math.max(0, vMax), 1.7);
        let centerDepth = 0;

        for (let s = 0; s <= samples; s++) {
          const u = s / samples;
          const xTop = relX + (u - 0.5) * item.width;
          const cTop = evalCurve(xTop, k, R);
          const pTop = projectPoint(this.mvpMat, cTop.X, 0, cTop.Z, W, H);
          pts.push(pTop.sx, pTop.sy);
          if (s === 2) centerDepth = pTop.depth;
        }
        for (let s = samples; s >= 0; s--) {
          const u = s / samples;
          const xBot = relX + (u - 0.5) * item.width + ps.drawnSway * loose;
          const cBot = evalCurve(xBot, k, R);
          const yBot = -item.height * vMax + ps.hemLift * vMax * vMax;
          const pBot = projectPoint(
            this.mvpMat,
            cBot.X + cBot.nx * ps.drawnFlare * loose,
            yBot,
            cBot.Z + cBot.nz * ps.drawnFlare * loose,
            W,
            H,
          );
          pts.push(pBot.sx, pBot.sy);
        }
        outlines.push({ index: i, cosAngle: effCos, depth: centerDepth, pts });
      }
    }
    this.lastOutlines = outlines;

    // 3. Rail dots & fixed hollow square marker
    this.drawRailAndMarker(gl, frontRailX, k, R, U, circumference);

    // 4. Update DOM print numbers
    this.updatePrintNumbers(frontRailX, k, R, U, W, H, circumference, flat, activeFrontIdx, printAngles, printEffRolls, outlines);

    // 5. Position thumbnail row under opened print's bottom-left corner
    this.updateThumbnailRowPosition(frontRailX, k, R, W, H, circumference);

    // 6. Update DOM text radial gradients once per visual frame during theme drop
    if (this.dropActive) {
      const dur = this.reducedMotion ? 0.01 : 1.9;
      const e = EASE_DROP(clamp(this.dropElapsed / dur, 0, 1));
      this.updateDropTextGradients(e);
    }
  }

  private drawRailAndMarker(
    gl: WebGL2RenderingContext,
    frontRailX: number,
    k: number,
    R: number,
    U: number,
    circumference: number,
  ): void {
    const out = this.railVerts;
    let ptr = 0;
    const dotY = 12.5 * U;
    const dotSize = 6.6 * U;
    const dotRadius = dotSize * 0.5;
    const markerHalf = 8 * U;
    const innerHalf = markerHalf - 3.5 * U;

    const pushDot = (
      relX: number,
      zOffset: number,
      kind: number,
      fade: number,
      shear: number,
    ) => {
      const c = evalCurve(relX, k, R);
      // Tangent along rail is (nz, 0, -nx)
      const tx = c.nz;
      const tz = -c.nx;
      const cx = c.X + c.nx * zOffset;
      const cy = dotY;
      const cz = c.Z + c.nz * zOffset;

      for (let s = 0; s < DOT_SIDES; s++) {
        const a0 = (s / DOT_SIDES) * Math.PI * 2;
        const a1 = ((s + 1) / DOT_SIDES) * Math.PI * 2;
        const dx0 = Math.cos(a0) * dotRadius;
        const dy0 = Math.sin(a0) * dotRadius;
        const dx1 = Math.cos(a1) * dotRadius;
        const dy1 = Math.sin(a1) * dotRadius;

        // Shear at the top (y > 0 relative to bottom of dot)
        const sh0 = ((dy0 + dotRadius) / dotSize) * shear;
        const sh1 = ((dy1 + dotRadius) / dotSize) * shear;

        const px0 = cx + tx * (dx0 + sh0);
        const py0 = cy + dy0;
        const pz0 = cz + tz * (dx0 + sh0);

        const px1 = cx + tx * (dx1 + sh1);
        const py1 = cy + dy1;
        const pz1 = cz + tz * (dx1 + sh1);

        // Centre -> p1 -> p0 (CW)
        out[ptr++] = cx;
        out[ptr++] = cy;
        out[ptr++] = cz;
        out[ptr++] = kind;
        out[ptr++] = fade;

        out[ptr++] = px1;
        out[ptr++] = py1;
        out[ptr++] = pz1;
        out[ptr++] = kind;
        out[ptr++] = fade;

        out[ptr++] = px0;
        out[ptr++] = py0;
        out[ptr++] = pz0;
        out[ptr++] = kind;
        out[ptr++] = fade;
      }
    };

    const nearMarkerDots: Array<{ relX: number; shear: number }> = [];
    for (let i = 0; i < this.layout.dotPositions.length; i++) {
      const dPos = this.layout.dotPositions[i];
      const relX = wrapSigned(dPos - frontRailX, circumference);
      const angle = relX / R;
      const farAmt = smoothstep((Math.abs(angle) - Math.PI * 0.5) / (0.35 * Math.PI));
      const fade = this.veil2 * farAmt;
      const delay = (Math.abs(angle) / Math.PI) * 0.5;
      const rVal = this.reducedMotion ? 0 : this.sampleDelayedRipple(delay);
      const shear = Math.tanh(rVal) * 0.9 * 0.6 * dotSize;

      pushDot(relX, 0, 0, fade, shear);

      if (Math.abs(relX) < markerHalf + dotRadius * 2.5) {
        nearMarkerDots.push({ relX, shear });
      }
    }

    const pushQuad = (half: number, z: number, kind: number) => {
      const y0 = dotY + half;
      const y1 = dotY - half;
      const x0 = -half;
      const x1 = half;
      // CW: (x0,y0)->(x1,y0)->(x1,y1), (x0,y0)->(x1,y1)->(x0,y1)
      const q = [
        x0, y0, z,
        x1, y0, z,
        x1, y1, z,
        x0, y0, z,
        x1, y1, z,
        x0, y1, z,
      ];
      for (let j = 0; j < 18; j += 3) {
        out[ptr++] = q[j];
        out[ptr++] = q[j + 1];
        out[ptr++] = q[j + 2];
        out[ptr++] = kind;
        out[ptr++] = 0;
      }
    };

    // Fixed marker at front centre: 16U ink square at R + 1.5, page-coloured centre at R + 2.5
    pushQuad(markerHalf, R + 1.5, 1);
    pushQuad(innerHalf, R + 2.5, 2);

    // Any part of a dot inside the marker drawn again 3.5 units in front in page colour
    for (const d of nearMarkerDots) {
      pushDot(d.relX, 3.5, 3, 0, d.shear);
    }

    const vertCount = ptr / 5;
    const oldPal = THEMES[this.dropActive ? this.dropFrom : this.theme];
    const newPal = THEMES[this.dropActive ? this.dropTo : this.theme];

    gl.useProgram(this.railProg);
    this.setDropUniforms(gl, this.railU);
    gl.uniformMatrix4fv(this.railU.uMVP, false, this.mvpMat);
    gl.uniform3fv(this.railU.uInkOld, oldPal.inkRgb);
    gl.uniform3fv(this.railU.uInkNew, newPal.inkRgb);
    gl.uniform3fv(this.railU.uDotOld, oldPal.railDotRgb);
    gl.uniform3fv(this.railU.uDotNew, newPal.railDotRgb);
    gl.uniform1f(this.railU.uMarkerHalf, markerHalf);
    gl.uniform1f(this.railU.uMarkerY, dotY);

    gl.bindVertexArray(this.railVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.railVbo);
    gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, ptr), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, vertCount);
  }

  private updatePrintNumbers(
    frontRailX: number,
    k: number,
    R: number,
    U: number,
    W: number,
    H: number,
    circumference: number,
    flat: number,
    activeFrontIdx: number,
    angles: number[],
    effRolls: number[],
    outlines: PrintOutline[],
  ): void {
    const dtApprox = 1 / 60;
    const numW = 18;
    const numH = 16;
    this.numberFading = false;

    for (let i = 0; i < this.prints.length; i++) {
      const span = this.numberSpans[i];
      if (!span) continue;
      const item = this.layout.items[i];
      const relLead = wrapSigned(item.leading + 8 * U - frontRailX, circumference);
      const c = evalCurve(relLead, k, R);
      const proj = projectPoint(this.mvpMat, c.X, 30 * U, c.Z, W, H);

      const sx = proj.sx;
      const sy = proj.sy - 8 - numH;

      const outOfView =
        !proj.visible || sx < -numW || sx > W + numW || sy < -numH || sy > H + numH;
      const touchesChrome =
        rectsOverlap(sx, sy, numW, numH, this.wordmarkRect) ||
        rectsOverlap(sx, sy, numW, numH, this.controlsRect) ||
        rectsOverlap(sx, sy, numW, numH, this.captionRect);

      if (outOfView || touchesChrome || effRolls[i] >= 0.993) {
        span.style.opacity = '0';
        continue;
      }

      // Compute occlusion by nearer front-facing prints
      let targetHide = 0;
      const anchorX = proj.sx + numW * 0.5;
      const anchorY = proj.sy - 8 - numH * 0.5;
      for (const o of outlines) {
        if (o.index === i) continue;
        const depthDiff = proj.depth - o.depth;
        if (depthDiff <= 4) continue;
        const sd = pointInPolySignedDist(anchorX, anchorY, o.pts);
        if (sd <= -6) continue;
        const hVal =
          smoothstepRange(-6, 10, sd) *
          clamp((o.cosAngle - 0.08) / 0.3, 0, 1) *
          clamp((depthDiff - 4) / 60, 0, 1);
        if (hVal > targetHide) targetHide = hVal;
      }

      this.numberHidden[i] = this.reducedMotion
        ? targetHide
        : approach(this.numberHidden[i], targetHide, 11, dtApprox);
      if (Math.abs(this.numberHidden[i] - targetHide) > 0.005) {
        this.numberFading = true;
      }

      const frontTerm = 0.28 + 0.72 * smoothstep((Math.cos(angles[i] * (1 - flat)) + 0.2) / 0.7);
      const opacity = frontTerm * (1 - effRolls[i]) * (1 - this.numberHidden[i]);

      span.classList.toggle('is-active', i === activeFrontIdx);
      span.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
      span.style.opacity = opacity < 0.005 ? '0' : opacity.toFixed(3);
    }
  }

  private updateThumbnailRowPosition(
    frontRailX: number,
    k: number,
    R: number,
    W: number,
    H: number,
    circumference: number,
  ): void {
    const item = this.layout.items[this.openIndex];
    if (!item) return;

    const relX = wrapSigned(item.centre - frontRailX, circumference);
    const ps = this.paper[this.openIndex];
    const xLeft = relX - item.width * 0.5 + ps.drawnSway;
    const cTop = evalCurve(relX - item.width * 0.5, k, R);
    const cBot = evalCurve(xLeft, k, R);

    const pTop = projectPoint(this.mvpMat, cTop.X, 0, cTop.Z, W, H);
    const pBot = projectPoint(
      this.mvpMat,
      cBot.X + cBot.nx * ps.drawnFlare,
      -item.height + ps.hemLift,
      cBot.Z + cBot.nz * ps.drawnFlare,
      W,
      H,
    );

    this.lastOpenPrintScreenH = Math.max(1, Math.abs(pBot.sy - pTop.sy));

    const { thumbW, thumbGap, thumbOffsetY, tier } = this.layout;
    const rowW = thumbW * 4 + thumbGap * 3;
    const rawLeft = pBot.sx;
    let clampedLeft = rawLeft;

    if (tier === 'short') {
      const maxRight = 0.47 * W - 10;
      clampedLeft = clamp(rawLeft, 12, Math.max(12, maxRight - rowW));
    } else if (tier === 'tall') {
      clampedLeft = clamp(rawLeft, 12, Math.max(12, W - 12 - rowW));
    }

    this.lastThumbShift = clampedLeft - rawLeft;
    const top = pBot.sy + thumbOffsetY;
    this.refs.thumbsRow.style.transform = `translate3d(${clampedLeft.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
  }
}
