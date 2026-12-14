import { assetUrl } from '../assetUrl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { IS_LOW_QUALITY } from './quality';
import { AD_BOARD_HEIGHT, PitchAdBoards } from './PitchAdBoards';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CameraMode, LightingPreset } from '../types/game';

export const PITCH_LENGTH = 105;
export const PITCH_WIDTH = 68;
/**
 * The stadium bowl (arena model, seats, spectators, roof flags) is stretched by this much horizontally around the
 * pitch: unscaled, its wall stood ~5.8 m behind the lines and ~2.6 m from the corner flags, so a corner taker ended
 * up in the stands. Scaled: ~12 m behind the touchlines, ~15 m behind the goal lines, ~7 m from the corners.
 */
const BOWL_SCALE = 1.16;
/** Pitch-side ad boards: distance from the touchlines and from the goal lines (m). */
const BOARD_SIDE_GAP = 5.5;
const BOARD_END_GAP = 6.0;
export const GOAL_WIDTH = 7.32;
export const GOAL_HEIGHT = 2.44;
export const GOAL_DEPTH = 2.2;

interface GoalNetMesh {
  mesh: THREE.Mesh;
  basePositions: Float32Array;
  impactPoint: THREE.Vector3 | null;
  impactTime: number;
  /** direction the net is pushed (world = local, the net mesh is not rotated) */
  impactDir: THREE.Vector3;
  /** bulge depth in metres */
  impactAmp: number;
}

type SeatTuple = [number, number, number, number, number, number]; // [x, y, z, yaw, tier, pose]

export class StadiumRenderer {
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  private readonly ballNdc = new THREE.Vector3();
  public renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  /** canvas resolution scale: up to 2x on desktop, at most 1x on phones (and lowered if frames are slow) */
  private pixelRatio = Math.min(window.devicePixelRatio, IS_LOW_QUALITY ? 1 : 2);
  private frameMsAvg = 16;
  private lastFrameAt = 0;
  private nextResolutionCheckAt = 0;
  private bloomPass: UnrealBloomPass;

  private container: HTMLElement;
  private gltfLoader = new GLTFLoader();
  private rgbeLoader = new RGBELoader();
  private texLoader = new THREE.TextureLoader();
  private hdriCache = new Map<string, { envTex: THREE.Texture; bgTex: THREE.Texture }>();

  private floodLights: THREE.DirectionalLight[] = [];
  private lightCones: THREE.Mesh[] = [];
  private hemiLight!: THREE.HemisphereLight;
  private gradePass!: ShaderPass;

  // Smooth TV Broadcast Optical Telephoto Zoom Director (mostly zooms rather than hard cuts!)
  private tvCutKind: 'wide' | 'zoom_follow' | 'goal_zoom' = 'wide';
  private tvCutTimer = 0;
  private tvNextAutoFollowCooldown = 7.5;
  private tvHeroPos = new THREE.Vector3();
  private grassInstanced!: THREE.InstancedMesh;
  private grassUniformTime = { value: 0 };
  private grassBallPos = { value: new THREE.Vector3() };

  // Live Match-Driven Crowd Animation Uniforms & Wave Director State
  private crowdUniforms = {
    uTime: this.grassUniformTime,
    uBallPos: this.grassBallPos,
    uDangerHome: { value: 0.08 },
    uDangerAway: { value: 0.08 },
    uHomeCheer: { value: 0.0 },
    uAwayCheer: { value: 0.0 },
    uClapBurst: { value: 0.06 },
    uReactionGasp: { value: 0.0 },
    uWaveActive: { value: 0.0 },
    uWaveAngle: { value: -Math.PI },
  };
  private waveRemainingRadians = 0;
  private waveAngularSpeed = 1.52;
  private nextAutoWaveCooldown = 16.0;
  private pendingPostGoalWaveTimer = -1;

  private crowdMeshes: THREE.InstancedMesh[] = [];
  private seatInstancedMesh: THREE.InstancedMesh | null = null;
  private goalNets: { left: GoalNetMesh; right: GoalNetMesh } | null = null;
  private readyPromise: Promise<void>;

  // Live Giant Stadium Video Screen (Jumbotron), Roof Digital Scoreboard & Pitch Perimeter LED Canvases
  private jumbotronCanvas!: HTMLCanvasElement;
  private jumbotronTex!: THREE.CanvasTexture;
  private scoreboardCanvas!: HTMLCanvasElement;
  private scoreboardTex!: THREE.CanvasTexture;
  private pitchLedCanvas!: HTMLCanvasElement;
  private pitchLedTex!: THREE.CanvasTexture;
  private lastLedSignature = '';
  private adBoards!: PitchAdBoards;
  private jumbotronGoalBanner = '';
  private jumbotronGoalExpires = 0;

  public activeCursorRing!: THREE.Mesh;
  public voiceTargetRing!: THREE.Mesh;
  public passTargetLine!: THREE.Line;
  private passLineGeom!: THREE.BufferGeometry;

  private camPosTarget = new THREE.Vector3(0, 22, 38);
  private camLookTarget = new THREE.Vector3(0, 0.9, 0);
  private currentLook = new THREE.Vector3(0, 0.9, 0);

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.15, 450);
    this.camera.position.set(0, 22, 39);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this.pixelRatio);
    // phones: no shadow maps (players keep their contact shadows), see quality.ts
    this.renderer.shadowMap.enabled = !IS_LOW_QUALITY;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Draw opaque objects grouped by shader program. The default order (by material id)
    // walks each player's ~10 materials in turn and switched programs on almost every draw.
    const glProps = this.renderer.properties;
    const programId = (m: THREE.Material): number =>
      (glProps.get(m) as { currentProgram?: { id: number } }).currentProgram?.id ?? 0;
    this.renderer.setOpaqueSort(
      (a, b) =>
        a.groupOrder - b.groupOrder ||
        a.renderOrder - b.renderOrder ||
        programId(a.material) - programId(b.material) ||
        a.material.id - b.material.id ||
        a.z - b.z ||
        a.id - b.id
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // Fast 2x MSAA UnsignedByte render target eliminates GPU bandwidth stalls while staying crisp!
    const renderTarget = new THREE.WebGLRenderTarget(w, h, {
      samples: 2,
      type: THREE.UnsignedByteType,
    });
    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.16, 0.42, 0.90);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Broadcast Cinematic Micro-Contrast, Rich Shadow Toe & Subtle Stadium Lens Vignette
    this.gradePass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uContrast: { value: 1.12 },
        uSaturation: { value: 1.08 },
        uVignette: { value: 0.22 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uContrast;
        uniform float uSaturation;
        uniform float uVignette;
        varying vec2 vUv;
        void main() {
          vec4 texel = texture2D(tDiffuse, vUv);
          vec3 col = texel.rgb;
          // Filmic S-curve contrast around mid-grey so shadows deepen and stadium highlights pop naturally
          col = clamp((col - 0.46) * uContrast + 0.46, 0.0, 1.0);
          col = pow(col, vec3(1.03));
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(luma), col, uSaturation);
          vec2 d = vUv - 0.5;
          float vig = 1.0 - dot(d, d) * uVignette * 2.1;
          gl_FragColor = vec4(col * vig, texel.a);
        }
      `,
    });
    this.composer.addPass(this.gradePass);

    this.initLiveStadiumScreenTextures();
    this.buildLights();
    this.applyLightingPreset('floodlight_night');
    this.buildPhotorealPitchTurf();
    this.buildGoals();
    this.buildPitchSideFurniture();
    this.buildWavingStadiumAndCornerFlags();
    this.readyPromise = this.loadCurvedArenaAndHumanCrowd().then(() => {
      // Pre-compile all custom shaders once during boot so ZERO shader-compile freezes happen mid-match!
      this.renderer.compile(this.scene, this.camera);
    });
    this.buildTacticalIndicators();

    window.addEventListener('resize', this.handleResize);
  }

  public waitUntilReady(): Promise<void> {
    return this.readyPromise;
  }

  private initLiveStadiumScreenTextures(): void {
    this.jumbotronCanvas = document.createElement('canvas');
    this.jumbotronCanvas.width = 1024;
    this.jumbotronCanvas.height = 576;
    this.jumbotronTex = new THREE.CanvasTexture(this.jumbotronCanvas);
    this.jumbotronTex.flipY = false;
    this.jumbotronTex.colorSpace = THREE.SRGBColorSpace;

    this.scoreboardCanvas = document.createElement('canvas');
    this.scoreboardCanvas.width = 1024;
    this.scoreboardCanvas.height = 192;
    this.scoreboardTex = new THREE.CanvasTexture(this.scoreboardCanvas);
    this.scoreboardTex.flipY = false;
    this.scoreboardTex.colorSpace = THREE.SRGBColorSpace;

    this.pitchLedCanvas = document.createElement('canvas');
    this.pitchLedCanvas.width = 1024;
    this.pitchLedCanvas.height = 80;
    this.pitchLedTex = new THREE.CanvasTexture(this.pitchLedCanvas);
    this.pitchLedTex.wrapS = THREE.RepeatWrapping;
    this.pitchLedTex.repeat.set(4, 1);
    this.pitchLedTex.colorSpace = THREE.SRGBColorSpace;

    this.updateStadiumScreens('HOM', '#2563eb', 'AWY', '#e11d48', 0, 0, 0, 50, undefined, 'My Dream FC', 'World XI', '#facc15', '#ffffff');
  }

  private drawClubShieldBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    primaryCol: string,
    secondaryCol: string,
    shortCode: string
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    const grad = ctx.createLinearGradient(-radius, -radius, radius, radius);
    grad.addColorStop(0, primaryCol);
    grad.addColorStop(1, secondaryCol);
    ctx.fillStyle = grad;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = Math.max(2, radius * 0.11);

    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.lineTo(radius * 0.88, -radius * 0.62);
    ctx.lineTo(radius * 0.74, radius * 0.42);
    ctx.lineTo(0, radius);
    ctx.lineTo(-radius * 0.74, radius * 0.42);
    ctx.lineTo(-radius * 0.88, -radius * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
    ctx.fillRect(-radius * 0.72, -radius * 0.28, radius * 1.44, radius * 0.56);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.round(radius * 0.56)}px "Rajdhani", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(shortCode.slice(0, 3).toUpperCase(), 0, 1);
    ctx.restore();
  }

  private refreshPitchLedRibbon(
    homeName: string,
    homeCode: string,
    homeCol: string,
    homeSecCol: string,
    awayName: string,
    awayCode: string,
    awayCol: string,
    awaySecCol: string
  ): void {
    const sig = `${homeName}|${homeCode}|${homeCol}|${homeSecCol}|${awayName}|${awayCode}|${awayCol}|${awaySecCol}`;
    this.adBoards?.setTeams(
      { name: homeName, code: homeCode, color: homeCol, secondary: homeSecCol },
      { name: awayName, code: awayCode, color: awayCol, secondary: awaySecCol }
    );
    if (sig === this.lastLedSignature || !this.pitchLedCanvas) return;
    this.lastLedSignature = sig;

    const actx = this.pitchLedCanvas.getContext('2d')!;
    const hUp = homeName.toUpperCase().slice(0, 20);
    const aUp = awayName.toUpperCase().slice(0, 20);

    const panels = [
      { bg: '#070d1c', accent: homeCol, sec: homeSecCol, code: homeCode, text: `★ DERIN FIELD ★` },
      { bg: '#051c14', accent: '#38bdf8', sec: '#facc15', code: 'FPO', text: `${hUp}  VS  ${aUp}` },
      { bg: '#130b24', accent: awayCol, sec: awaySecCol, code: awayCode, text: `⚔ ${aUp} MATCHDAY ⚔` },
      { bg: '#091326', accent: homeCol, sec: awayCol, code: homeCode, text: `${hUp}  •  CHAMPIONS LIVE` },
    ];

    panels.forEach((b, idx) => {
      const x0 = idx * 256;
      actx.fillStyle = b.bg;
      actx.fillRect(x0, 0, 256, 80);
      actx.fillStyle = b.accent;
      actx.fillRect(x0, 0, 256, 7);
      actx.fillRect(x0, 73, 256, 7);

      this.drawClubShieldBadge(actx, x0 + 26, 40, 18, b.accent, b.sec, b.code);

      actx.fillStyle = '#f8fafc';
      actx.font = '800 17px "Rajdhani", sans-serif';
      actx.textAlign = 'center';
      actx.textBaseline = 'middle';
      actx.fillText(b.text, x0 + 146, 41, 198);
    });
    this.pitchLedTex.needsUpdate = true;
  }

  public updateStadiumScreens(
    homeCode: string,
    homeCol: string,
    awayCode: string,
    awayCol: string,
    homeScore: number,
    awayScore: number,
    minute: number,
    possPct: number,
    goalScorerBanner?: string,
    homeFullName?: string,
    awayFullName?: string,
    homeSecCol = '#facc15',
    awaySecCol = '#ffffff'
  ): void {
    const hName = (homeFullName || homeCode).trim();
    const aName = (awayFullName || awayCode).trim();
    this.refreshPitchLedRibbon(hName, homeCode, homeCol, homeSecCol, aName, awayCode, awayCol, awaySecCol);

    if (goalScorerBanner) {
      this.jumbotronGoalBanner = goalScorerBanner;
      this.jumbotronGoalExpires = this.grassUniformTime.value + 5.0;
    }
    const showGoal = this.grassUniformTime.value < this.jumbotronGoalExpires && Boolean(this.jumbotronGoalBanner);
    const clockStr = `${String(minute).padStart(2, '0')}:00`;

    // 1. Giant 16:9 High-Resolution Stadium Video Display (Jumbotron 1024x576)
    const jctx = this.jumbotronCanvas.getContext('2d')!;
    const jg = jctx.createLinearGradient(0, 0, 0, 576);
    jg.addColorStop(0, '#04091a');
    jg.addColorStop(0.5, '#0b1d3a');
    jg.addColorStop(1, '#062019');
    jctx.fillStyle = jg;
    jctx.fillRect(0, 0, 1024, 576);

    // Top broadcast header bar with live club arena branding
    jctx.fillStyle = 'rgba(2, 6, 23, 0.92)';
    jctx.fillRect(0, 0, 1024, 72);
    jctx.fillStyle = '#38bdf8';
    jctx.font = '800 28px "Rajdhani", sans-serif';
    jctx.textAlign = 'center';
    jctx.textBaseline = 'middle';
    jctx.fillText(`★  ${hName.toUpperCase()} STADIUM  •  FPO CHAMPIONS BROADCAST  ★`, 512, 36, 960);

    // Rich Graphical Home & Away Club Banners + Heraldic Shields + Central Score Box
    jctx.fillStyle = homeCol;
    jctx.fillRect(36, 94, 344, 118);
    jctx.fillStyle = 'rgba(2, 6, 23, 0.36)';
    jctx.fillRect(36, 168, 344, 44);

    jctx.fillStyle = awayCol;
    jctx.fillRect(644, 94, 344, 118);
    jctx.fillStyle = 'rgba(2, 6, 23, 0.36)';
    jctx.fillRect(644, 168, 344, 44);

    jctx.fillStyle = '#090f1f';
    jctx.fillRect(380, 94, 264, 118);
    jctx.strokeStyle = '#38bdf8';
    jctx.lineWidth = 4;
    jctx.strokeRect(36, 94, 952, 118);

    this.drawClubShieldBadge(jctx, 88, 153, 38, homeCol, homeSecCol, homeCode);
    this.drawClubShieldBadge(jctx, 936, 153, 38, awayCol, awaySecCol, awayCode);

    jctx.fillStyle = '#ffffff';
    jctx.shadowColor = 'rgba(0,0,0,0.85)';
    jctx.shadowBlur = 6;
    jctx.font = '900 38px "Rajdhani", sans-serif';
    jctx.fillText(hName.toUpperCase(), 252, 138, 224);
    jctx.fillText(aName.toUpperCase(), 772, 138, 224);

    jctx.font = '700 22px "Rajdhani", sans-serif';
    jctx.fillStyle = '#fde047';
    jctx.fillText(`HOME  •  ${homeCode}`, 252, 189);
    jctx.fillText(`${awayCode}  •  OPPONENT`, 772, 189);
    jctx.shadowBlur = 0;

    jctx.fillStyle = '#facc15';
    jctx.font = '900 76px "Rajdhani", sans-serif';
    jctx.fillText(`${homeScore} - ${awayScore}`, 512, 156);

    if (showGoal) {
      jctx.fillStyle = 'rgba(250, 204, 21, 0.20)';
      jctx.fillRect(42, 236, 940, 304);
      jctx.strokeStyle = '#facc15';
      jctx.lineWidth = 4;
      jctx.strokeRect(42, 236, 940, 304);
      jctx.fillStyle = '#facc15';
      jctx.font = '900 116px "Rajdhani", sans-serif';
      jctx.fillText('GOAAAL!!', 512, 358);
      jctx.fillStyle = '#ffffff';
      jctx.font = '800 40px "Rajdhani", sans-serif';
      jctx.fillText(this.jumbotronGoalBanner.slice(0, 44), 512, 466, 880);
    } else {
      // Live Match Telemetry & Tactical Pitch Feed
      jctx.fillStyle = '#14532d';
      jctx.fillRect(64, 246, 440, 280);
      jctx.strokeStyle = 'rgba(255,255,255,0.7)';
      jctx.lineWidth = 3;
      jctx.strokeRect(80, 262, 408, 248);
      jctx.beginPath();
      jctx.moveTo(284, 262);
      jctx.lineTo(284, 510);
      jctx.stroke();
      jctx.beginPath();
      jctx.arc(284, 386, 42, 0, Math.PI * 2);
      jctx.stroke();

      jctx.fillStyle = '#38bdf8';
      jctx.font = '900 84px "Rajdhani", sans-serif';
      jctx.fillText(clockStr, 748, 318);

      jctx.fillStyle = '#e2e8f0';
      jctx.font = '800 32px "Rajdhani", sans-serif';
      jctx.fillText(`${hName.toUpperCase()}  vs  ${aName.toUpperCase()}`, 748, 392, 430);

      jctx.fillStyle = '#94a3b8';
      jctx.font = '700 28px "Rajdhani", sans-serif';
      jctx.fillText(`POSSESSION  ${possPct}%  —  ${100 - possPct}%`, 748, 444);

      jctx.fillStyle = awayCol;
      jctx.fillRect(568, 474, 360, 24);
      jctx.fillStyle = homeCol;
      jctx.fillRect(568, 474, Math.round((360 * possPct) / 100), 24);
      jctx.strokeStyle = '#f8fafc';
      jctx.lineWidth = 2;
      jctx.strokeRect(568, 474, 360, 24);
    }
    this.jumbotronTex.needsUpdate = true;

    // 2. Central Roof-Fascia LED Digital Scoreboard Ribbon (1024x192) with Full Team Names & Shields!
    const sctx = this.scoreboardCanvas.getContext('2d')!;
    sctx.fillStyle = '#050814';
    sctx.fillRect(0, 0, 1024, 192);
    sctx.strokeStyle = '#38bdf8';
    sctx.lineWidth = 6;
    sctx.strokeRect(6, 6, 1012, 180);

    sctx.fillStyle = homeCol;
    sctx.fillRect(16, 16, 18, 160);
    sctx.fillStyle = awayCol;
    sctx.fillRect(990, 16, 18, 160);

    this.drawClubShieldBadge(sctx, 78, 96, 36, homeCol, homeSecCol, homeCode);
    this.drawClubShieldBadge(sctx, 796, 96, 36, awayCol, awaySecCol, awayCode);

    sctx.textAlign = 'center';
    sctx.textBaseline = 'middle';
    if (showGoal) {
      sctx.fillStyle = '#facc15';
      sctx.font = '900 68px "Rajdhani", sans-serif';
      sctx.fillText(`★ GOAL!  ${hName.toUpperCase()} ${homeScore} - ${awayScore} ${aName.toUpperCase()} ★`, 452, 98, 660);
    } else {
      sctx.fillStyle = '#ffffff';
      sctx.font = '800 44px "Rajdhani", sans-serif';
      sctx.fillText(hName.toUpperCase(), 242, 98, 228);
      sctx.fillText(aName.toUpperCase(), 632, 98, 228);

      sctx.fillStyle = '#0f172a';
      sctx.fillRect(366, 44, 142, 104);
      sctx.strokeStyle = '#38bdf8';
      sctx.lineWidth = 3;
      sctx.strokeRect(366, 44, 142, 104);

      sctx.fillStyle = '#facc15';
      sctx.font = '900 58px "Rajdhani", sans-serif';
      sctx.fillText(`${homeScore} - ${awayScore}`, 437, 98);
    }

    sctx.fillStyle = '#38bdf8';
    sctx.font = '900 52px "Rajdhani", sans-serif';
    sctx.fillText(clockStr, 914, 98);
    this.scoreboardTex.needsUpdate = true;
  }

  private handleResize = (): void => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  };

  private buildLights(): void {
    // Low, natural sky-to-turf bounce fill so shadows retain deep 4.5:1 3D sculptural contrast (never flat!)
    this.hemiLight = new THREE.HemisphereLight(0x9ec5ff, 0x102612, 0.30);
    this.hemiLight.position.set(0, 65, 0);
    this.scene.add(this.hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7eb, 3.65);
    keyLight.position.set(52, 60, 42);
    keyLight.castShadow = true;
    // Fast, razor-sharp 2048x2048 pitch & lower-bowl shadow map (~6.4cm/texel, zero GPU stalls!)
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 10;
    keyLight.shadow.camera.far = 210;
    keyLight.shadow.camera.left = -68;
    keyLight.shadow.camera.right = 68;
    keyLight.shadow.camera.top = 52;
    keyLight.shadow.camera.bottom = -52;
    keyLight.shadow.bias = -0.0003;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    // Steep stadium roof-catwalk backlight kicker — carves crisp 3D rim highlights on athletes' shoulders, hair & kits!
    const rimLight = new THREE.DirectionalLight(0xc7e0ff, 1.35);
    rimLight.position.set(-64, 52, -48);
    this.scene.add(rimLight);

    // Subtle warm goal-end stadium cross-kicker for sculptural facial & stadium bowl depth
    const sideKicker = new THREE.DirectionalLight(0xffe7c2, 0.52);
    sideKicker.position.set(-58, 38, 44);
    this.scene.add(sideKicker);

    this.floodLights.push(keyLight, rimLight, sideKicker);

    // 4 Atmospheric Stadium Roof Floodlight Volumetric Glow Beams (visible at night & dusk)
    const coneGeom = new THREE.ConeGeometry(28, 72, 24, 1, true);
    coneGeom.translate(0, -36, 0);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.036,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const corners: [number, number, number][] = [
      [-56, 33, -38],
      [56, 33, -38],
      [-56, 33, 38],
      [56, 33, 38],
    ];
    for (const [cx, cy, cz] of corners) {
      const cone = new THREE.Mesh(coneGeom, coneMat);
      cone.position.set(cx, cy, cz);
      cone.lookAt(cx * 0.22, 0, cz * 0.22);
      cone.rotateX(Math.PI / 2);
      this.scene.add(cone);
      this.lightCones.push(cone);
    }
  }

  public applyLightingPreset(preset: LightingPreset): void {
    const hdrUrl =
      preset === 'sunny_day'
        ? assetUrl('/assets/hdri/stadium_day_2k.hdr')
        : assetUrl('/assets/hdri/stadium_dusk_2k.hdr');

    if (preset === 'sunny_day') {
      this.scene.fog = new THREE.FogExp2(0x9bc4e8, 0.00095);
      this.renderer.toneMappingExposure = 1.02;
      this.bloomPass.strength = 0.11;
      this.floodLights[0].color.setHex(0xfff6e5);
      this.floodLights[0].position.set(58, 66, 44);
      this.floodLights[0].intensity = 3.75;
      this.floodLights[1].color.setHex(0xbad9ff);
      this.floodLights[1].intensity = 0.65;
      if (this.floodLights[2]) this.floodLights[2].intensity = 0.28;
      this.hemiLight.intensity = 0.36;
      for (const c of this.lightCones) c.visible = false;
    } else if (preset === 'golden_dusk') {
      // Dramatic low-angle golden hour raking sunbeams & long sculptural pitch shadows!
      this.scene.fog = new THREE.FogExp2(0x281f33, 0.00145);
      this.renderer.toneMappingExposure = 1.08;
      this.bloomPass.strength = 0.19;
      this.floodLights[0].color.setHex(0xffb473);
      this.floodLights[0].position.set(68, 36, 46);
      this.floodLights[0].intensity = 3.85;
      this.floodLights[1].color.setHex(0x93c5fd);
      this.floodLights[1].intensity = 1.15;
      if (this.floodLights[2]) this.floodLights[2].intensity = 0.45;
      this.hemiLight.intensity = 0.28;
      for (const c of this.lightCones) {
        c.visible = true;
        (c.material as THREE.MeshBasicMaterial).opacity = 0.022;
      }
    } else {
      // Champions Floodlight Night: crisp high-contrast stadium floodlights, deep shadows & atmospheric beams
      this.scene.fog = new THREE.FogExp2(0x070e1d, 0.00165);
      this.renderer.toneMappingExposure = 1.10;
      this.bloomPass.strength = 0.22;
      this.floodLights[0].color.setHex(0xf5f9ff);
      this.floodLights[0].position.set(50, 58, 40);
      this.floodLights[0].intensity = 3.85;
      this.floodLights[1].color.setHex(0xbfdbfe);
      this.floodLights[1].intensity = 1.48;
      if (this.floodLights[2]) this.floodLights[2].intensity = 0.58;
      this.hemiLight.intensity = 0.25;
      for (const c of this.lightCones) {
        c.visible = true;
        (c.material as THREE.MeshBasicMaterial).opacity = 0.038;
      }
    }

    const applyEnv = (entry: { envTex: THREE.Texture; bgTex: THREE.Texture }) => {
      this.scene.environment = entry.envTex;
      // Keep IBL reflection controlled so directional stadium floodlights & shadows sculpt 3D form!
      this.scene.environmentIntensity = preset === 'floodlight_night' ? 0.42 : preset === 'golden_dusk' ? 0.48 : 0.54;
      this.scene.background = entry.bgTex;
      this.scene.backgroundIntensity =
        preset === 'floodlight_night' ? 0.22 : preset === 'golden_dusk' ? 0.76 : 0.96;
    };

    const cached = this.hdriCache.get(hdrUrl);
    if (cached) {
      applyEnv(cached);
      return;
    }

    this.rgbeLoader.load(
      hdrUrl,
      (hdrTex) => {
        hdrTex.mapping = THREE.EquirectangularReflectionMapping;
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        pmrem.compileEquirectangularShader();
        const envRT = pmrem.fromEquirectangular(hdrTex);
        pmrem.dispose();
        const entry = { envTex: envRT.texture, bgTex: hdrTex };
        this.hdriCache.set(hdrUrl, entry);
        applyEnv(entry);
      },
      undefined,
      () => {
        this.scene.background = new THREE.Color(0x0c162c);
      }
    );
  }

  private buildPhotorealPitchTurf(): void {
    const widthPx = 2048;
    const heightPx = 1326;
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#24691d';
    ctx.fillRect(0, 0, widthPx, heightPx);

    const padX = 96;
    const padY = 86;
    const fieldW = widthPx - padX * 2;
    const fieldH = heightPx - padY * 2;

    const numStripes = 18;
    const stripeW = fieldW / numStripes;
    for (let i = 0; i < numStripes; i++) {
      // Classic TV-broadcast soccer field green mowing stripes (authentic UEFA/Premier League lush turf green!)
      ctx.fillStyle = i % 2 === 0 ? '#378f2d' : '#2b7822';
      ctx.fillRect(padX + i * stripeW, padY, stripeW + 0.5, fieldH);
    }

    for (let j = 0; j < 10; j++) {
      ctx.fillStyle = j % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.025)';
      ctx.fillRect(padX, padY + j * (fieldH / 10), fieldW, fieldH / 10);
    }

    // Gentle stadium floodlight pool & subtle perimeter vignette (keeps vibrant soccer green clean across the whole pitch)
    const spotGrad = ctx.createRadialGradient(
      widthPx * 0.5,
      heightPx * 0.5,
      fieldH * 0.18,
      widthPx * 0.5,
      heightPx * 0.5,
      widthPx * 0.58
    );
    spotGrad.addColorStop(0.0, 'rgba(255, 254, 242, 0.06)');
    spotGrad.addColorStop(0.74, 'rgba(0, 0, 0, 0.0)');
    spotGrad.addColorStop(1.0, 'rgba(6, 22, 8, 0.15)');
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, 0, widthPx, heightPx);

    for (const gx of [padX + 28, padX + fieldW - 28, widthPx * 0.5]) {
      const wear = ctx.createRadialGradient(gx, heightPx * 0.5, 6, gx, heightPx * 0.5, gx === widthPx * 0.5 ? 120 : 88);
      wear.addColorStop(0, 'rgba(92, 74, 44, 0.16)');
      wear.addColorStop(1, 'rgba(92, 74, 44, 0.0)');
      ctx.fillStyle = wear;
      ctx.fillRect(gx - 130, heightPx * 0.5 - 130, 260, 260);
    }

    const scaleX = fieldW / PITCH_LENGTH;
    const scaleY = fieldH / PITCH_WIDTH;
    const cx = padX + fieldW / 2;
    const cy = padY + fieldH / 2;

    ctx.strokeStyle = 'rgba(248, 252, 248, 0.94)';
    ctx.fillStyle = 'rgba(248, 252, 248, 0.96)';
    ctx.lineWidth = 4.4;

    ctx.strokeRect(padX, padY, fieldW, fieldH);

    ctx.beginPath();
    ctx.moveTo(cx, padY);
    ctx.lineTo(cx, padY + fieldH);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 9.15 * scaleX, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fill();

    const penW = 16.5 * scaleX;
    const penH = 40.32 * scaleY;
    const sixW = 5.5 * scaleX;
    const sixH = 18.32 * scaleY;

    ctx.strokeRect(padX, cy - penH / 2, penW, penH);
    ctx.strokeRect(padX, cy - sixH / 2, sixW, sixH);
    ctx.beginPath();
    ctx.arc(padX + 11 * scaleX, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(padX + 11 * scaleX, cy, 9.15 * scaleX, -0.93, 0.93);
    ctx.stroke();

    ctx.strokeRect(padX + fieldW - penW, cy - penH / 2, penW, penH);
    ctx.strokeRect(padX + fieldW - sixW, cy - sixH / 2, sixW, sixH);
    ctx.beginPath();
    ctx.arc(padX + fieldW - 11 * scaleX, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(padX + fieldW - 11 * scaleX, cy, 9.15 * scaleX, Math.PI - 0.93, Math.PI + 0.93);
    ctx.stroke();

    const cRad = 1.2 * scaleX;
    const corners: [number, number, number, number][] = [
      [padX, padY, 0, Math.PI / 2],
      [padX + fieldW, padY, Math.PI / 2, Math.PI],
      [padX + fieldW, padY + fieldH, Math.PI, Math.PI * 1.5],
      [padX, padY + fieldH, Math.PI * 1.5, Math.PI * 2],
    ];
    for (const [ax, ay, a0, a1] of corners) {
      ctx.beginPath();
      ctx.arc(ax, ay, cRad, a0, a1);
      ctx.stroke();
    }

    const macroTex = new THREE.CanvasTexture(canvas);
    macroTex.colorSpace = THREE.SRGBColorSpace;
    macroTex.anisotropy = Math.min(IS_LOW_QUALITY ? 4 : 16, this.renderer.capabilities.getMaxAnisotropy());

    const loadTiled = (url: string, srgb: boolean, rx = 44, ry = 28) => {
      const t = this.texLoader.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = Math.min(IS_LOW_QUALITY ? 4 : 16, this.renderer.capabilities.getMaxAnisotropy());
      return t;
    };

    const turfDetailDiff = loadTiled(assetUrl('/assets/textures/turf_diff.jpg'), true, 32, 21);
    const lawnFineDiff = loadTiled(assetUrl('/assets/textures/stadium_lawn_diff.jpg'), true, 195, 126);
    const lawnFineNorm = loadTiled(assetUrl('/assets/textures/stadium_lawn_norm.jpg'), false, 195, 126);
    const lawnFineRough = loadTiled(assetUrl('/assets/textures/stadium_lawn_rough.jpg'), false, 195, 126);

    const totalW = PITCH_LENGTH * (widthPx / fieldW);
    const totalH = PITCH_WIDTH * (heightPx / fieldH);

    const pitchGeom = new THREE.PlaneGeometry(totalW, totalH, 1, 1);
    pitchGeom.rotateX(-Math.PI / 2);

    const pitchMat = new THREE.MeshPhysicalMaterial({
      map: macroTex,
      normalMap: lawnFineNorm,
      normalScale: new THREE.Vector2(0.76, 0.76),
      roughnessMap: lawnFineRough,
      roughness: 0.84,
      metalness: 0.0,
      sheen: 0.14,
      sheenRoughness: 0.62,
      sheenColor: new THREE.Color('#4ca83c'),
    });

    pitchMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTurfMacroPatch = { value: turfDetailDiff };
      shader.uniforms.uLawnFine = { value: lawnFineDiff };
      shader.fragmentShader =
        `uniform sampler2D uTurfMacroPatch;\nuniform sampler2D uLawnFine;\n` +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
          #include <map_fragment>
          // Energy-preserving multi-scale soccer pitch green: preserves true #378f2d / #2b7822 mowing-stripe albedo in linear space while adding crisp close-up grass blades!
          vec3 medPatch = texture2D(uTurfMacroPatch, vMapUv * vec2(32.0, 21.0)).rgb;
          vec3 fineBladesA = texture2D(uLawnFine, vMapUv * vec2(195.0, 126.0)).rgb;
          vec3 fineBladesB = texture2D(uLawnFine, vMapUv * vec2(83.0, 54.0) + vec2(0.37, 0.19)).rgb;
          vec3 fineLawn = mix(fineBladesA, fineBladesB, 0.38);

          float isChalk = smoothstep(0.62, 0.82, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
          float patchLuma = dot(medPatch, vec3(0.3333));
          float macroMod = mix(0.93, 1.07, clamp(patchLuma * 1.65, 0.0, 1.0));
          vec3 baseSoccerGreen = mix(diffuseColor.rgb, fineLawn * 1.05, 0.36) * macroMod;
          float bladeContrast = mix(0.80, 1.22, clamp(fineLawn.g * 2.4, 0.0, 1.0));
          vec3 multiScaleLawn = baseSoccerGreen * bladeContrast;
          // darker green (x0.5: the pitch sits in the bright, compressed end of ACES tone mapping, so
          // smaller cuts barely show) so the white ball stands out; the chalk lines keep their white
          // A touch darker again and more saturated (vivid broadcast green rather than olive)
          vec3 lawnTone = multiScaleLawn * 0.34;
          float lawnLuma = dot(lawnTone, vec3(0.2126, 0.7152, 0.0722));
          lawnTone = max(vec3(0.0), mix(vec3(lawnLuma), lawnTone, 1.45)) * vec3(0.86, 1.0, 0.92);
          diffuseColor.rgb = mix(lawnTone, diffuseColor.rgb, isChalk);
          `
        );
    };

    const pitchMesh = new THREE.Mesh(pitchGeom, pitchMat);
    pitchMesh.receiveShadow = true;
    this.scene.add(pitchMesh);

    // Outer Technical Apron with Scanned 2K Concrete PBR Maps
    const concDiff = loadTiled(assetUrl('/assets/textures/concrete_diff.jpg'), true, 32, 24);
    const concNorm = loadTiled(assetUrl('/assets/textures/concrete_norm.jpg'), false, 32, 24);
    const concRough = loadTiled(assetUrl('/assets/textures/concrete_rough.jpg'), false, 32, 24);

    const apronGeom = new THREE.PlaneGeometry(240, 190);
    apronGeom.rotateX(-Math.PI / 2);
    const apronMat = new THREE.MeshStandardMaterial({
      map: concDiff,
      normalMap: concNorm,
      roughnessMap: concRough,
      color: 0x334155,
      roughness: 0.88,
    });
    const apron = new THREE.Mesh(apronGeom, apronMat);
    apron.position.y = -0.025;
    apron.receiveShadow = true;
    this.scene.add(apron);
  }

  private buildInstancedGrassBlades(): void {
    const bladeCount = IS_LOW_QUALITY ? 6000 : 22000;
    const bladeGeom = new THREE.ConeGeometry(0.033, 0.12, 3, 1);
    bladeGeom.translate(0, 0.06, 0);

    const grassMat = new THREE.MeshStandardMaterial({
      color: 0x3d8b35,
      roughness: 0.65,
      metalness: 0.0,
    });

    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.grassUniformTime;
      shader.uniforms.uBallPos = this.grassBallPos;
      shader.vertexShader =
        `uniform float uTime;\nuniform vec3 uBallPos;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
          vec3 transformed = vec3( position );
          vec4 worldInst = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float tipFactor = clamp(position.y / 0.12, 0.0, 1.0);
          float breeze = sin(uTime * 2.1 + worldInst.x * 0.22 + worldInst.z * 0.24) * 0.022;
          transformed.x += breeze * tipFactor;
          transformed.z += cos(uTime * 1.6 + worldInst.z * 0.28) * 0.015 * tipFactor;
          vec2 toBall = worldInst.xz - uBallPos.xz;
          float dist = length(toBall);
          if (dist < 0.65 && dist > 0.001) {
            vec2 push = normalize(toBall) * (1.0 - dist / 0.65) * 0.06 * tipFactor;
            transformed.x += push.x;
            transformed.z += push.y;
          }
          `
        );
    };

    this.grassInstanced = new THREE.InstancedMesh(bladeGeom, grassMat, bladeCount);
    this.grassInstanced.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let s = 4242;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    for (let i = 0; i < bladeCount; i++) {
      const x = (rand() - 0.5) * PITCH_LENGTH;
      const z = (rand() - 0.5) * PITCH_WIDTH;
      dummy.position.set(x, 0, z);
      dummy.rotation.y = rand() * Math.PI * 2;
      dummy.scale.set(1, 0.75 + rand() * 0.55, 1);
      dummy.updateMatrix();
      this.grassInstanced.setMatrixAt(i, dummy.matrix);

      const stripeIdx = Math.floor(((x + PITCH_LENGTH / 2) / PITCH_LENGTH) * 18);
      // grass blades follow the darker pitch green
      color.setHSL(0.315, 0.64, (stripeIdx % 2 === 0 ? 0.17 : 0.14) + rand() * 0.03);
      this.grassInstanced.setColorAt(i, color);
    }
    this.grassInstanced.instanceMatrix.needsUpdate = true;
    if (this.grassInstanced.instanceColor) {
      this.grassInstanced.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.grassInstanced);
  }

  private buildGoals(): void {
    const postMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.14,
      metalness: 0.35,
      clearcoat: 0.85,
    });
    const stanchionMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.35,
      metalness: 0.8,
    });

    const netCanvas = document.createElement('canvas');
    netCanvas.width = 128;
    netCanvas.height = 128;
    const nctx = netCanvas.getContext('2d')!;
    nctx.clearRect(0, 0, 128, 128);
    nctx.strokeStyle = 'rgba(241, 245, 249, 0.82)';
    nctx.lineWidth = 2.6;
    for (let i = 0; i <= 128; i += 16) {
      nctx.beginPath();
      nctx.moveTo(i, 0);
      nctx.lineTo(i, 128);
      nctx.stroke();
      nctx.beginPath();
      nctx.moveTo(0, i);
      nctx.lineTo(128, i);
      nctx.stroke();
    }
    const netTex = new THREE.CanvasTexture(netCanvas);
    netTex.wrapS = THREE.RepeatWrapping;
    netTex.wrapT = THREE.RepeatWrapping;
    netTex.repeat.set(24, 10);

    const netMat = new THREE.MeshStandardMaterial({
      map: netTex,
      transparent: true,
      alphaTest: 0.12,
      side: THREE.DoubleSide,
      roughness: 0.55,
    });

    const createSingleGoal = (side: -1 | 1): GoalNetMesh => {
      const group = new THREE.Group();
      const goalX = side * (PITCH_LENGTH / 2);
      const postRadius = 0.062;

      const postGeom = new THREE.CylinderGeometry(postRadius, postRadius, GOAL_HEIGHT, 20);
      const p1 = new THREE.Mesh(postGeom, postMat);
      p1.position.set(goalX, GOAL_HEIGHT / 2, -GOAL_WIDTH / 2);
      p1.castShadow = true;

      const p2 = new THREE.Mesh(postGeom, postMat);
      p2.position.set(goalX, GOAL_HEIGHT / 2, GOAL_WIDTH / 2);
      p2.castShadow = true;

      const barGeom = new THREE.CylinderGeometry(postRadius, postRadius, GOAL_WIDTH + postRadius * 2, 20);
      barGeom.rotateX(Math.PI / 2);
      const bar = new THREE.Mesh(barGeom, postMat);
      bar.position.set(goalX, GOAL_HEIGHT, 0);
      bar.castShadow = true;

      const backX = goalX + side * GOAL_DEPTH;
      const rearBar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, GOAL_WIDTH, 10).rotateX(Math.PI / 2),
        stanchionMat
      );
      rearBar.position.set(backX, 0.04, 0);

      for (const zSign of [-1, 1]) {
        const zPos = zSign * (GOAL_WIDTH / 2);
        const sideGround = new THREE.Mesh(
          new THREE.CylinderGeometry(0.04, 0.04, GOAL_DEPTH, 10).rotateZ(Math.PI / 2),
          stanchionMat
        );
        sideGround.position.set(goalX + (side * GOAL_DEPTH) / 2, 0.04, zPos);

        const strut = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.035, Math.hypot(GOAL_DEPTH, GOAL_HEIGHT), 10),
          stanchionMat
        );
        strut.position.set(goalX + (side * GOAL_DEPTH) / 2, GOAL_HEIGHT / 2, zPos);
        strut.rotation.z = side * Math.atan2(GOAL_DEPTH, GOAL_HEIGHT);
        group.add(sideGround, strut);
      }

      group.add(p1, p2, bar, rearBar);

      const netGeom = new THREE.BoxGeometry(GOAL_DEPTH, GOAL_HEIGHT, GOAL_WIDTH, 8, 8, 16);
      const nonFrontIndices: number[] = [];
      const indexAttr = netGeom.getIndex()!;
      const posAttr = netGeom.getAttribute('position');
      for (let i = 0; i < indexAttr.count; i += 3) {
        const a = indexAttr.getX(i);
        const b = indexAttr.getX(i + 1);
        const c = indexAttr.getX(i + 2);
        const avgX = (posAttr.getX(a) + posAttr.getX(b) + posAttr.getX(c)) / 3;
        const avgY = (posAttr.getY(a) + posAttr.getY(b) + posAttr.getY(c)) / 3;
        const isFront = side === -1 ? avgX > GOAL_DEPTH * 0.49 : avgX < -GOAL_DEPTH * 0.49;
        const isBottom = avgY < -GOAL_HEIGHT * 0.49;
        if (!isFront && !isBottom) {
          nonFrontIndices.push(a, b, c);
        }
      }
      netGeom.setIndex(nonFrontIndices);

      const netMesh = new THREE.Mesh(netGeom, netMat);
      netMesh.position.set(goalX + (side * GOAL_DEPTH) / 2, GOAL_HEIGHT / 2, 0);
      group.add(netMesh);
      this.scene.add(group);

      // (corner flags: buildWavingStadiumAndCornerFlags)

      return {
        mesh: netMesh,
        basePositions: new Float32Array(posAttr.array),
        impactPoint: null,
        impactTime: -10,
        impactDir: new THREE.Vector3(side, 0, 0),
        impactAmp: 0.3,
      };
    };

    this.goalNets = {
      left: createSingleGoal(-1),
      right: createSingleGoal(1),
    };
  }

  /**
   * Bulges the net where the ball hit it, along `outward` (default: straight back), deeper for faster balls,
   * then lets it swing back.
   */
  public triggerGoalNetRipple(
    side: 'left' | 'right',
    worldImpactPos: THREE.Vector3,
    outward?: THREE.Vector3,
    speed = 8
  ): void {
    if (!this.goalNets) return;
    const net = this.goalNets[side];
    net.impactPoint = net.mesh.worldToLocal(worldImpactPos.clone());
    net.impactTime = this.grassUniformTime.value;
    net.impactDir.copy(outward ?? new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0));
    net.impactAmp = Math.max(0.1, Math.min(0.55, speed * 0.035));
    this.crowdUniforms.uClapBurst.value = 1.0;
  }

  private createLedBannerTexture(): THREE.CanvasTexture {
    const adCanvas = document.createElement('canvas');
    adCanvas.width = 1024;
    adCanvas.height = 64;
    const actx = adCanvas.getContext('2d')!;
    const banners = [
      { bg: '#090d16', fg: '#38bdf8', text: 'FPO PRO 3D  •  LIVE VOICE COACHING' },
      { bg: '#052e16', fg: '#4ade80', text: 'PHOTOREAL ATHLETES  •  SKILL EVOLUTION' },
      { bg: '#451a03', fg: '#fbbf24', text: '540+ SCOUTING POOL  •  CUSTOM CLUBS' },
      { bg: '#1e1b4b', fg: '#e879f9', text: 'CHAMPIONS ARENA  •  MAGNUS PHYSICS' },
    ];
    banners.forEach((b, idx) => {
      actx.fillStyle = b.bg;
      actx.fillRect(idx * 256, 0, 256, 64);
      actx.fillStyle = b.fg;
      actx.font = 'bold 19px "Rajdhani", sans-serif';
      actx.textAlign = 'center';
      actx.fillText(b.text, idx * 256 + 128, 40);
    });
    const adTex = new THREE.CanvasTexture(adCanvas);
    adTex.wrapS = THREE.RepeatWrapping;
    adTex.repeat.set(5, 1);
    adTex.colorSpace = THREE.SRGBColorSpace;
    return adTex;
  }

  private createVipGlassWindowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d')!;

    // Warm golden executive hospitality interior glow + dark aluminum mullions & silhouettes
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.18, '#784818');
    grad.addColorStop(0.55, '#d99b43');
    grad.addColorStop(0.88, '#292524');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 128);

    // Dark vertical glass window mullions every 32px
    ctx.fillStyle = '#090d16';
    for (let x = 0; x < 512; x += 32) {
      ctx.fillRect(x, 0, 5, 128);
    }
    ctx.fillRect(0, 0, 512, 10);
    ctx.fillRect(0, 116, 512, 12);

    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private buildPitchSideFurniture(): void {
    // Rotating LED advertising boards (DERIN FIELD + fictional sponsors), 1.25 m tall, with room to run behind
    // the lines (a corner or throw-in taker stands there); angled boards close the corners inside the bowl.
    this.adBoards = new PitchAdBoards();
    const y = AD_BOARD_HEIGHT / 2;
    const bz = PITCH_WIDTH / 2 + BOARD_SIDE_GAP; // side boards (z = ±bz)
    const bx = PITCH_LENGTH / 2 + BOARD_END_GAP; // end boards (x = ±bx)
    const sideEndX = PITCH_LENGTH / 2 + 2.5; // side boards stop here...
    const endEndZ = PITCH_WIDTH / 2 + 1.5; // ...end boards here, and a corner board joins the two
    const gap = 3.6; // half of the walk-out opening in front of the players' tunnel (north side)
    const northLen = sideEndX - gap;
    const nbLeft = this.adBoards.createBoard(northLen, '+z');
    nbLeft.position.set(-(gap + northLen / 2), y, -bz);
    const nbRight = this.adBoards.createBoard(northLen, '+z');
    nbRight.position.set(gap + northLen / 2, y, -bz);
    const sb = this.adBoards.createBoard(sideEndX * 2, '-z');
    sb.position.set(0, y, bz);
    const wb = this.adBoards.createBoard(endEndZ * 2, '+x');
    wb.position.set(-bx, y, 0);
    const eb = this.adBoards.createBoard(endEndZ * 2, '-x');
    eb.position.set(bx, y, 0);
    this.scene.add(nbLeft, nbRight, sb, wb, eb);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const ax = sx * sideEndX, az = sz * bz; // end of the side board
        const cx = sx * bx, cz = sz * endEndZ; // end of the end board
        const len = Math.hypot(cx - ax, cz - az);
        const corner = this.adBoards.createBoard(len + 0.2, '+z');
        corner.position.set((ax + cx) / 2, y, (az + cz) / 2);
        // its screen (+z) turned to face the pitch: the normal of the joining line that points inwards
        let nx = -(cz - az), nz = cx - ax;
        if (nx * corner.position.x + nz * corner.position.z > 0) {
          nx = -nx;
          nz = -nz;
        }
        corner.rotation.y = Math.atan2(nx, nz);
        this.scene.add(corner);
      }
    }

    // Dark rubberized walk-out mat from the North Players' Tunnel (in the bowl wall) to the touchline
    const tunnelZ = (PITCH_WIDTH / 2 + 5.8) * BOWL_SCALE;
    const carpetLen = tunnelZ - PITCH_WIDTH / 2 - 0.3;
    const carpetGeom = new THREE.PlaneGeometry(4.2, carpetLen);
    carpetGeom.rotateX(-Math.PI / 2);
    const carpetMat = new THREE.MeshStandardMaterial({
      color: 0x1e2430,
      roughness: 0.90,
    });
    const tunnelCarpet = new THREE.Mesh(carpetGeom, carpetMat);
    tunnelCarpet.position.set(0, 0.012, -(PITCH_WIDTH / 2 + 0.3 + carpetLen / 2));
    tunnelCarpet.receiveShadow = true;
    this.scene.add(tunnelCarpet);

    // Polycarbonate team dugouts on either side of the tunnel, behind the boards (nothing between the boards and
    // the touchline for a player to run through)
    const polyGlass = new THREE.MeshPhysicalMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.36,
      roughness: 0.06,
      clearcoat: 1.0,
    });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.25 });
    const homeBenchSeatMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.42 });
    const awayBenchSeatMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42 });

    for (const xPos of [-13.5, 13.5]) {
      const shelter = new THREE.Group();
      shelter.position.set(xPos, 0, -(bz + 1.45));
      // Face +Z toward the pitch!
      shelter.rotation.y = Math.PI;
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(8.4, 2.15, 1.8), polyGlass);
      canopy.position.y = 1.08;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.12, 1.9), steelMat);
      frame.position.y = 2.16;
      shelter.add(canopy, frame);
      const sMat = xPos < 0 ? homeBenchSeatMat : awayBenchSeatMat;
      for (let s = -3.4; s <= 3.4; s += 0.85) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.92, 0.54), sMat);
        seat.position.set(s, 0.48, 0.22);
        seat.castShadow = true;
        shelter.add(seat);
      }
      this.scene.add(shelter);
    }

    // 4th Official VAR Monitor Stand & Technical Table beside the tunnel opening, behind the boards
    const varStand = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.15, 0.45), steelMat);
    varStand.position.set(gap + 2.0, 0.58, -(bz + 0.8));
    varStand.castShadow = true;
    this.scene.add(varStand);
  }

  private buildWavingStadiumAndCornerFlags(): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.72, roughness: 0.28 });

    const makeFlagMat = (hex: number, map: THREE.Texture | null = null) => {
      const m = new THREE.MeshStandardMaterial({
        color: hex,
        map,
        roughness: 0.55,
        side: THREE.DoubleSide,
      });
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = this.grassUniformTime;
        shader.vertexShader =
          `uniform float uTime;\n` +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `
            vec3 transformed = vec3( position );
            float span = clamp(uv.x, 0.0, 1.0);
            float wave = sin(uTime * 6.2 - span * 7.0 + position.y * 1.8) * 0.22 * span;
            float flutter = cos(uTime * 10.5 - span * 12.0) * 0.07 * span * span;
            transformed.z += wave + flutter;
            transformed.y += sin(uTime * 4.5 - span * 5.0) * 0.05 * span;
            `
          );
      };
      return m;
    };

    // 1. 4 corner flags: 1.8 m red/white striped poles, 0.62 x 0.46 m yellow DERIN FIELD flags
    // (big enough to read from the broadcast camera; the old 4 cm grey pole was invisible there)
    const stripeCanvas = document.createElement('canvas');
    stripeCanvas.width = 8;
    stripeCanvas.height = 64;
    const sctx = stripeCanvas.getContext('2d')!;
    for (let i = 0; i < 8; i++) {
      sctx.fillStyle = i % 2 === 0 ? '#e11d48' : '#f8fafc';
      sctx.fillRect(0, i * 8, 8, 8);
    }
    const stripeTex = new THREE.CanvasTexture(stripeCanvas);
    stripeTex.colorSpace = THREE.SRGBColorSpace;
    const cornerPoleMat = new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.45 });
    const cornerPoleGeom = new THREE.CylinderGeometry(0.035, 0.035, 1.8, 10);
    cornerPoleGeom.translate(0, 0.9, 0);
    const cornerClothGeom = new THREE.PlaneGeometry(0.62, 0.46, 8, 3);
    cornerClothGeom.translate(0.31, 1.55, 0);

    const flagCanvas = document.createElement('canvas');
    flagCanvas.width = 128;
    flagCanvas.height = 96;
    const fctx = flagCanvas.getContext('2d')!;
    fctx.fillStyle = '#ffd60a';
    fctx.fillRect(0, 0, 128, 96);
    const flagTex = new THREE.CanvasTexture(flagCanvas);
    flagTex.colorSpace = THREE.SRGBColorSpace;
    const logo = new Image();
    logo.onload = () => {
      fctx.drawImage(logo, 64 - 38, 48 - 38, 76, 76);
      flagTex.needsUpdate = true;
    };
    logo.src = assetUrl('/assets/branding/derin_field_logo.svg');
    const cornerFlagMat = makeFlagMat(0xffffff, flagTex);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(cornerPoleGeom, cornerPoleMat);
        pole.position.set(sx * (PITCH_LENGTH / 2), 0, sz * (PITCH_WIDTH / 2));
        pole.castShadow = true;
        const flag = new THREE.Mesh(cornerClothGeom, cornerFlagMat);
        flag.position.copy(pole.position);
        // fly the flag away from the pitch so it is not hidden behind the pole
        flag.rotation.y = sx > 0 ? 0 : Math.PI;
        this.scene.add(pole, flag);
      }
    }

    // 2. 16 Towering UEFA Stadium Roof-Crown Protocol Flagpoles & Wind-Rippling Flags!
    const roofPoleGeom = new THREE.CylinderGeometry(0.08, 0.11, 7.6, 8);
    roofPoleGeom.translate(0, 3.8, 0);
    const roofClothGeom = new THREE.PlaneGeometry(3.1, 1.85, 10, 4);
    roofClothGeom.translate(1.55, 6.5, 0);

    const protocolColors = [
      0x1d4ed8, // Club Royal Blue
      0xe11d48, // Crimson Red Banner
      0xfacc15, // Championship Gold
      0x0284c7, // UEFA Cyan-Navy
      0x16a34a, // Fair-Play Emerald
      0xf8fafc, // Federation White
    ];
    const flagMats = protocolColors.map((c) => makeFlagMat(c));

    const numRoofFlags = 16;
    for (let i = 0; i < numRoofFlags; i++) {
      const ang = (i / numRoofFlags) * Math.PI * 2;
      const rx = Math.cos(ang) * 82.0 * BOWL_SCALE;
      const rz = Math.sin(ang) * 64.0 * BOWL_SCALE;
      const ry = 25.8;

      const rPole = new THREE.Mesh(roofPoleGeom, poleMat);
      rPole.position.set(rx, ry, rz);
      const rCloth = new THREE.Mesh(roofClothGeom, flagMats[i % flagMats.length]);
      rCloth.position.set(rx, ry, rz);
      rCloth.rotation.y = -ang * 0.25;
      this.scene.add(rPole, rCloth);
    }
  }

  private async loadCurvedArenaAndHumanCrowd(): Promise<void> {
    try {
      // 1. Load Curved 360-Degree Architectural Stadium Bowl GLB + Terrace Shadow/AO Map
      const [arenaGltf, terraceAoTex] = await Promise.all([
        this.gltfLoader.loadAsync(assetUrl('/assets/models/stadium_arena.glb')),
        this.texLoader.loadAsync(assetUrl('/assets/textures/stadium_terrace_ao.jpg')),
      ]);
      terraceAoTex.flipY = false;
      terraceAoTex.wrapS = THREE.RepeatWrapping;
      terraceAoTex.wrapT = THREE.RepeatWrapping;
      terraceAoTex.colorSpace = THREE.NoColorSpace;

      const ledTex = this.pitchLedTex;
      const vipTex = this.createVipGlassWindowTexture();

      arenaGltf.scene.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.receiveShadow = true;
          mesh.castShadow = true;
          if (mesh.geometry.attributes.uv && !mesh.geometry.attributes.uv1) {
            mesh.geometry.setAttribute('uv1', mesh.geometry.attributes.uv);
          }

          const upgradeMat = (m: THREE.Material): THREE.Material => {
            const std = m as THREE.MeshStandardMaterial;
            if (std.name.includes('GlassVIP')) {
              return new THREE.MeshPhysicalMaterial({
                map: vipTex,
                emissive: new THREE.Color('#ffcf87'),
                emissiveMap: vipTex,
                emissiveIntensity: 0.65,
                roughness: 0.08,
                metalness: 0.2,
                clearcoat: 1.0,
                envMapIntensity: 1.6,
              });
            }
            if (std.name.includes('LED')) {
              return new THREE.MeshStandardMaterial({
                map: ledTex,
                emissive: new THREE.Color('#ffffff'),
                emissiveMap: ledTex,
                emissiveIntensity: 0.85,
                roughness: 0.22,
              });
            }
            if (std.name.includes('Jumbotron')) {
              return new THREE.MeshStandardMaterial({
                map: this.jumbotronTex,
                emissive: new THREE.Color('#ffffff'),
                emissiveMap: this.jumbotronTex,
                emissiveIntensity: 0.95,
                roughness: 0.18,
              });
            }
            if (std.name.includes('Scoreboard')) {
              return new THREE.MeshStandardMaterial({
                map: this.scoreboardTex,
                emissive: new THREE.Color('#ffffff'),
                emissiveMap: this.scoreboardTex,
                emissiveIntensity: 0.98,
                roughness: 0.16,
              });
            }
            if (std.name.includes('TunnelPBR')) {
              std.roughness = 0.88;
              std.normalScale = new THREE.Vector2(0.95, 0.95);
              std.color = new THREE.Color(0x9ca3af);
            }
            if (std.name.includes('TunnelDeep')) {
              std.roughness = 0.95;
              std.color = new THREE.Color(0x1f242d);
            }
            if (std.name.includes('Concrete')) {
              std.color = new THREE.Color(0x525a66);
              std.roughness = 0.88;
            }
            if (std.name.includes('Floodlights')) {
              return new THREE.MeshBasicMaterial({ color: 0xfffdf2 });
            }
            if (std.name.includes('Terraces')) {
              std.aoMap = terraceAoTex;
              std.aoMapIntensity = 1.0;
              std.roughness = 0.85;
              std.normalScale = new THREE.Vector2(0.9, 0.9);
            }
            if (std.map) {
              std.map.wrapS = THREE.RepeatWrapping;
              std.map.wrapT = THREE.RepeatWrapping;
              std.map.anisotropy = 8;
            }
            if (std.normalMap) {
              std.normalMap.wrapS = THREE.RepeatWrapping;
              std.normalMap.wrapT = THREE.RepeatWrapping;
            }
            return std;
          };

          if (Array.isArray(mesh.material)) {
            mesh.material = mesh.material.map(upgradeMat);
          } else if (mesh.material) {
            mesh.material = upgradeMat(mesh.material);
          }
        }
      });
      arenaGltf.scene.scale.set(BOWL_SCALE, 1, BOWL_SCALE);
      this.scene.add(arenaGltf.scene);

      // 2. Load Sculpted 3D UEFA Stadium Bucket Seats (14,975 physical 3D chairs casting & receiving real shadows!)
      const loadGltfTex = async (url: string, srgb: boolean): Promise<THREE.Texture> => {
        const t = await this.texLoader.loadAsync(url);
        t.flipY = false;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 8;
        return t;
      };

      const [
        seatGltf,
        allChairsRes,
        seatDiffTex,
        seatNormTex,
        seatRoughTex,
        seatAoTex,
      ] = await Promise.all([
        this.gltfLoader.loadAsync(assetUrl('/assets/models/stadium_seat.glb')),
        fetch(assetUrl('/assets/models/stadium_all_seats.json')),
        loadGltfTex(assetUrl('/assets/textures/stadium_seat_shell_diff.jpg'), true),
        loadGltfTex(assetUrl('/assets/textures/stadium_seat_shell_norm.jpg'), false),
        loadGltfTex(assetUrl('/assets/textures/stadium_seat_shell_rough.jpg'), false),
        loadGltfTex(assetUrl('/assets/textures/stadium_seat_shell_ao.jpg'), false),
      ]);

      const allChairs = (await allChairsRes.json()) as SeatTuple[];
      for (const c of allChairs) {
        c[0] *= BOWL_SCALE;
        c[2] *= BOWL_SCALE;
      }
      let seatGeom: THREE.BufferGeometry | null = null;
      seatGltf.scene.traverse((ch) => {
        if ((ch as THREE.Mesh).isMesh && !seatGeom) {
          seatGeom = (ch as THREE.Mesh).geometry.clone();
        }
      });

      if (seatGeom && allChairs.length > 0) {
        const sg = seatGeom as THREE.BufferGeometry;
        if (sg.attributes.uv && !sg.attributes.uv1) {
          sg.setAttribute('uv1', sg.attributes.uv);
        }
        const seatMat = new THREE.MeshPhysicalMaterial({
          map: seatDiffTex,
          normalMap: seatNormTex,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap: seatRoughTex,
          roughness: 0.88,
          aoMap: seatAoTex,
          aoMapIntensity: 1.0,
          clearcoat: 0.36,
          clearcoatRoughness: 0.28,
        });

        // Phones: each sculpted chair is ~160 triangles (2 M for the bowl); a plain box in the
        // same per-seat colour reads the same from the broadcast camera.
        let seatGeomUsed: THREE.BufferGeometry = sg;
        let seatMatUsed: THREE.Material = seatMat;
        if (IS_LOW_QUALITY) {
          sg.computeBoundingBox();
          const bb = sg.boundingBox!;
          const size = bb.getSize(new THREE.Vector3());
          const center = bb.getCenter(new THREE.Vector3());
          seatGeomUsed = new THREE.BoxGeometry(size.x, size.y, size.z).translate(center.x, center.y, center.z);
          seatMatUsed = new THREE.MeshLambertMaterial({ color: 0xffffff });
        }
        const seatInst = new THREE.InstancedMesh(seatGeomUsed, seatMatUsed, allChairs.length);
        // Seats receive real roof/truss shadows & have baked under-seat terrace AO; skipping shadow-pass rasterization prevents GPU stalls!
        seatInst.castShadow = false;
        seatInst.receiveShadow = true;

        const chairDummy = new THREE.Object3D();
        const chairColor = new THREE.Color();
        const seatPalette = [
          0x163a7a, // Deep UEFA Royal Navy
          0x2458ad, // Club Cobalt Blue
          0xe2e8f0, // Architectural Mosaic White
          0x881337, // VIP Executive Burgundy
        ];
        let cSeed = 44129;
        const nextChairRand = () => {
          cSeed = (cSeed * 16807) % 2147483647;
          return (cSeed - 1) / 2147483646;
        };

        allChairs.forEach(([cx, cy, cz, cyaw, , cCode], idx) => {
          chairDummy.position.set(cx, cy, cz);
          chairDummy.rotation.set(0, cyaw, 0);
          chairDummy.scale.set(1, 1, 1);
          chairDummy.updateMatrix();
          seatInst.setMatrixAt(idx, chairDummy.matrix);

          chairColor.setHex(seatPalette[cCode % seatPalette.length]);
          const fade = 0.94 + nextChairRand() * 0.11;
          chairColor.multiplyScalar(fade);
          seatInst.setColorAt(idx, chairColor);
        });
        seatInst.instanceMatrix.needsUpdate = true;
        if (seatInst.instanceColor) seatInst.instanceColor.needsUpdate = true;
        seatInst.computeBoundingSphere();
        this.scene.add(seatInst);
        this.seatInstancedMesh = seatInst;
      }

      // 3. Load 12 Multi-Map Clothed Male & Female 3D Human Spectator Archetypes with 4-Pose Skeletal Morphs!
      interface PartTexSpec {
        map: string;
        normalMap?: string | null;
        aoMap?: string | null;
      }
      interface ArchetypeSpec {
        id: string;
        gender: string;
        pose: string;
        tintable: boolean;
        hairColor: string;
        parts: {
          Skin: PartTexSpec;
          Outfit: PartTexSpec;
          Shoes: PartTexSpec;
          Hair: PartTexSpec;
          Eyes: PartTexSpec;
        };
      }

      const [crowdGltf, manifestRes, seatsRes] = await Promise.all([
        this.gltfLoader.loadAsync(assetUrl('/assets/models/crowd_humans.glb')),
        fetch(assetUrl('/assets/models/crowd_manifest.json')),
        fetch(assetUrl('/assets/models/stadium_seats.json')),
      ]);

      const manifest = (await manifestRes.json()) as { archetypes: ArchetypeSpec[] };
      const seats = (await seatsRes.json()) as SeatTuple[];
      for (const c of seats) {
        c[0] *= BOWL_SCALE;
        c[2] *= BOWL_SCALE;
      }

      // Shared deduplicated texture cache across all multi-map PBR textures
      const crowdTexCache = new Map<string, Promise<THREE.Texture>>();
      const getCrowdTex = (url: string, isSrgb: boolean, repeat = 1): Promise<THREE.Texture> => {
        const key = `${url}|${repeat}`;
        let p = crowdTexCache.get(key);
        if (!p) {
          // crowd_manifest.json lists site-absolute paths ('/assets/...'); make them relative to the game
          p = this.texLoader.loadAsync(url.startsWith('/') ? assetUrl(url) : url).then((t) => {
            t.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            t.flipY = false;
            if (repeat > 1) {
              t.wrapS = THREE.RepeatWrapping;
              t.wrapT = THREE.RepeatWrapping;
              t.repeat.set(repeat, repeat);
            }
            t.anisotropy = 4;
            return t;
          });
          crowdTexCache.set(key, p);
        }
        return p;
      };

      // Extract relative 3D skeletal morph deltas (StandWave, CheerClap, IdleLook) onto clean vertex attributes
      const extractRelativeMorph = (
        g: THREE.BufferGeometry,
        morphIdx: number
      ): THREE.BufferAttribute => {
        const pos = g.attributes.position as THREE.BufferAttribute;
        const mList = g.morphAttributes.position;
        const mAttr = mList && mList[morphIdx] ? (mList[morphIdx] as THREE.BufferAttribute) : null;
        const out = new Float32Array(pos.count * 3);
        if (!mAttr) return new THREE.BufferAttribute(out, 3);

        if (g.morphTargetsRelative) {
          for (let i = 0; i < pos.count; i++) {
            out[i * 3] = mAttr.getX(i);
            out[i * 3 + 1] = mAttr.getY(i);
            out[i * 3 + 2] = mAttr.getZ(i);
          }
        } else {
          for (let i = 0; i < pos.count; i++) {
            out[i * 3] = mAttr.getX(i) - pos.getX(i);
            out[i * 3 + 1] = mAttr.getY(i) - pos.getY(i);
            out[i * 3 + 2] = mAttr.getZ(i) - pos.getZ(i);
          }
        }
        return new THREE.BufferAttribute(out, 3);
      };

      const partGeoms = new Map<string, THREE.BufferGeometry>();
      crowdGltf.scene.traverse((ch) => {
        if ((ch as THREE.Mesh).isMesh) {
          const m = ch as THREE.Mesh;
          const g = m.geometry.clone();
          if (g.attributes.uv && !g.attributes.uv1) {
            g.setAttribute('uv1', g.attributes.uv);
          }
          g.setAttribute('aMorphStand', extractRelativeMorph(g, 0));
          g.setAttribute('aMorphClap', extractRelativeMorph(g, 1));
          g.setAttribute('aMorphLook', extractRelativeMorph(g, 2));
          // Clear built-in morphAttributes so Three.js doesn't allocate 60 morph textures on top of our fast attribute shader!
          g.morphAttributes = {};
          partGeoms.set(m.name, g);
        }
      });

      // Shared GLSL vertex animation snippet for BOTH PBR materials AND real-time shadow-casting depth materials!
      const fanVertexHeader = `
        attribute vec4 aFanMeta;
        attribute vec3 aMorphStand;
        attribute vec3 aMorphClap;
        attribute vec3 aMorphLook;
        uniform float uTime;
        uniform vec3 uBallPos;
        uniform float uDangerHome;
        uniform float uDangerAway;
        uniform float uHomeCheer;
        uniform float uAwayCheer;
        uniform float uClapBurst;
        uniform float uReactionGasp;
        uniform float uWaveActive;
        uniform float uWaveAngle;
      `;

      const fanVertexTransform = `
        vec3 transformed = vec3( position );
        float phase = aFanMeta.x;
        float theta = aFanMeta.y;
        float sector = floor(aFanMeta.z + 0.01);
        float liveliness = fract(aFanMeta.z) * 2.0;
        float rate = aFanMeta.w;

        bool isAway = sector > 1.5;
        bool isUltra = (sector > 0.5 && sector < 1.5);

        // 1. 360-Degree Travelling Mexican Wave around the curved stadium bowl!
        float dWave = atan(sin(theta - uWaveAngle), cos(theta - uWaveAngle));
        float waveJitter = (fract(phase * 0.3183) - 0.5) * 0.12;
        float wWave = exp(-pow((dWave + waveJitter) / 0.29, 2.0)) * uWaveActive;

        // 2. Match-Progress Team Cheer, Attacking Tension, Clapping & Close-Call Reactions
        float teamCheer = isAway ? uAwayCheer : uHomeCheer;
        float teamDanger = isAway ? uDangerAway : uDangerHome;
        float ballAng = atan(uBallPos.z, uBallPos.x);
        float nearAction = 0.72 + 0.28 * cos(theta - ballAng);

        // 3. Continuous Subtle Idle Micro-Motions (even during quiet midfield play!)
        //    - Asynchronous head/shoulder turns, live ball-tracking gaze, occasional posture shifts & rare solo stand-ups
        float idleTurnOsc = sin(uTime * 0.52 * rate + phase) * 0.34 + sin(uTime * 0.21 + phase * 2.3) * 0.24;
        float ballGaze = clamp(uBallPos.x / 50.0, -1.0, 1.0) * sin(theta) * 0.28;
        float fidgetPulse = pow(0.5 + 0.5 * sin(uTime * 0.33 * rate + phase * 4.1), 10.0);
        float soloStand = pow(0.5 + 0.5 * sin(uTime * 0.17 * rate + phase * 6.7), 28.0) * (0.35 + liveliness * 0.55);
        float ultraBounce = isUltra ? (0.14 + 0.14 * abs(sin(uTime * 3.8 * rate + phase))) : 0.0;

        // 4. Blend Anatomical Skeletal Poses (Seated Basis -> StandWave + CheerClap + IdleLook)
        float cheerPump = 0.74 + 0.26 * sin(uTime * 8.6 * rate + phase);
        float gaspJump = uReactionGasp * nearAction * (0.45 + 0.45 * liveliness);
        float wStand = clamp(max(wWave, max(teamCheer * cheerPump, max(soloStand, gaspJump * 0.72))), 0.0, 1.08);

        float clapOsc = 0.42 + 0.58 * abs(sin(uTime * 9.6 * rate + phase * 1.7));
        float activeClap = (uClapBurst * clapOsc + teamDanger * nearAction * (0.38 + 0.32 * clapOsc) + ultraBounce + fidgetPulse * 0.30);
        float wClap = clamp(activeClap, 0.0, 1.0) * (1.0 - 0.82 * clamp(wStand, 0.0, 1.0));

        float wLook = clamp(idleTurnOsc + ballGaze + (fidgetPulse - 0.2) * 0.28 * cos(phase), -0.95, 0.95) * (1.0 - 0.85 * clamp(wStand, 0.0, 1.0));

        transformed += aMorphStand * wStand + aMorphClap * wClap + aMorphLook * wLook;

        // Subtle rhythmic breathing when seated + celebratory hop during goals!
        float breath = sin(uTime * 1.65 * rate + phase) * 0.008 * smoothstep(0.35, 0.95, position.y);
        float goalHop = max(0.0, sin(uTime * 9.0 * rate + phase)) * 0.07 * teamCheer * smoothstep(0.04, 0.35, position.y);
        transformed.y += breath + goalHop;
      `;

      const attachFanMotionShader = (mat: THREE.Material) => {
        mat.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, this.crowdUniforms);
          shader.vertexShader =
            fanVertexHeader +
            shader.vertexShader.replace('#include <begin_vertex>', fanVertexTransform);
        };
      };

      // Shared shadow-map depth material so standing, cheering & Mexican-wave fans cast dynamically moving 3D shadows!
      const fanShadowDepthMat = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
      });
      attachFanMotionShader(fanShadowDepthMat);

      // Distribute all 7,130 occupied seats evenly across all 12 diverse male & female archetypes!
      const seatsByArch = new Map<string, SeatTuple[]>();
      for (const a of manifest.archetypes) seatsByArch.set(a.id, []);

      let rSeed = 918273;
      const nextRand = () => {
        rSeed = (rSeed * 16807) % 2147483647;
        return (rSeed - 1) / 2147483646;
      };

      seats.forEach((seat, idx) => {
        const archPick = manifest.archetypes[(idx + Math.floor(nextRand() * 3)) % manifest.archetypes.length];
        seatsByArch.get(archPick.id)!.push(seat);
      });

      const dummy = new THREE.Object3D();
      const tintColor = new THREE.Color();
      const homeGarmentVariations = [
        0xffffff,
        0xffffff,
        0xdbeafe,
        0x93c5fd,
        0x60a5fa,
        0xfef08a,
        0xe2e8f0,
        0xcbd5e1,
      ];
      const awayGarmentVariations = [
        0xfecaca,
        0xfca5a5,
        0xfef08a,
        0xffffff,
      ];

      await Promise.all(
        manifest.archetypes.map(async (arch) => {
          const assignedSeats = seatsByArch.get(arch.id) || [];
          if (assignedSeats.length === 0) return;

          if (IS_LOW_QUALITY) {
            this.addSimpleFans(arch.id, arch.tintable, assignedSeats, partGeoms, nextRand, homeGarmentVariations, awayGarmentVariations);
            return;
          }

          const [
            skinMap,
            skinNorm,
            outfitMap,
            outfitNorm,
            outfitAo,
            shoeMap,
            shoeNorm,
            hairMap,
            hairNorm,
            eyeMap,
          ] = await Promise.all([
            getCrowdTex(arch.parts.Skin.map, true),
            arch.parts.Skin.normalMap ? getCrowdTex(arch.parts.Skin.normalMap, false, 14) : Promise.resolve(null),
            getCrowdTex(arch.parts.Outfit.map, true),
            arch.parts.Outfit.normalMap ? getCrowdTex(arch.parts.Outfit.normalMap, false) : Promise.resolve(null),
            arch.parts.Outfit.aoMap ? getCrowdTex(arch.parts.Outfit.aoMap, false) : Promise.resolve(null),
            getCrowdTex(arch.parts.Shoes.map, true),
            arch.parts.Shoes.normalMap ? getCrowdTex(arch.parts.Shoes.normalMap, false) : Promise.resolve(null),
            getCrowdTex(arch.parts.Hair.map, true),
            arch.parts.Hair.normalMap ? getCrowdTex(arch.parts.Hair.normalMap, false) : Promise.resolve(null),
            getCrowdTex(arch.parts.Eyes.map, true),
          ]);

          const partMats: Record<string, THREE.Material> = {
            Skin: new THREE.MeshPhysicalMaterial({
              map: skinMap,
              normalMap: skinNorm,
              normalScale: new THREE.Vector2(0.28, 0.28),
              roughness: 0.50,
              sheen: 0.35,
              sheenRoughness: 0.65,
              sheenColor: new THREE.Color('#e07a5f'),
              clearcoat: 0.06,
            }),
            Outfit: new THREE.MeshStandardMaterial({
              map: outfitMap,
              normalMap: outfitNorm,
              normalScale: new THREE.Vector2(0.75, 0.75),
              aoMap: outfitAo,
              aoMapIntensity: 0.85,
              roughness: 0.76,
              metalness: 0.04,
            }),
            Shoes: new THREE.MeshStandardMaterial({
              map: shoeMap,
              normalMap: shoeNorm,
              roughness: 0.42,
            }),
            Hair: new THREE.MeshStandardMaterial({
              map: hairMap,
              normalMap: hairNorm,
              color: new THREE.Color(arch.hairColor).lerp(new THREE.Color('#ffffff'), 0.25),
              alphaTest: 0.22,
              transparent: true,
              side: THREE.DoubleSide,
              roughness: 0.68,
            }),
            Eyes: new THREE.MeshPhysicalMaterial({
              map: eyeMap,
              roughness: 0.05,
              clearcoat: 1.0,
              ior: 1.4,
            }),
          };

          for (const mat of Object.values(partMats)) {
            attachFanMotionShader(mat);
          }

          const n = assignedSeats.length;
          const sharedMatrices = new Float32Array(n * 16);
          const sharedFanMeta = new Float32Array(n * 4);
          const outfitColors = new Float32Array(n * 3);

          assignedSeats.forEach(([tx, ty, tz, yaw, tierNum, sectorCode], idx) => {
            dummy.position.set(tx, ty, tz);
            dummy.rotation.set(0, yaw + (nextRand() - 0.5) * 0.12, 0);
            const stature = 0.94 + nextRand() * 0.11;
            dummy.scale.set(stature, stature, stature);
            dummy.updateMatrix();
            dummy.matrix.toArray(sharedMatrices, idx * 16);

            const phase = nextRand() * Math.PI * 2;
            // Polar stadium angle theta (-PI..PI), with tiny upper-tier lag so Mexican waves sweep organically up the tiers!
            const theta = Math.atan2(tz, tx) - (tierNum === 2 ? 0.055 : 0.0);
            const encodedRole = (sectorCode % 3) + nextRand() * 0.48;
            const tempoRate = 0.82 + nextRand() * 0.40;

            sharedFanMeta[idx * 4] = phase;
            sharedFanMeta[idx * 4 + 1] = theta;
            sharedFanMeta[idx * 4 + 2] = encodedRole;
            sharedFanMeta[idx * 4 + 3] = tempoRate;

            const palette = sectorCode === 2 ? awayGarmentVariations : homeGarmentVariations;
            const hex = arch.tintable
              ? palette[Math.floor(nextRand() * palette.length)]
              : 0xffffff;
            tintColor.setHex(hex);
            outfitColors[idx * 3] = tintColor.r;
            outfitColors[idx * 3 + 1] = tintColor.g;
            outfitColors[idx * 3 + 2] = tintColor.b;
          });

          const fanMetaAttr = new THREE.InstancedBufferAttribute(sharedFanMeta, 4);

          for (const partKind of ['Skin', 'Outfit', 'Shoes', 'Hair', 'Eyes'] as const) {
            const baseG = partGeoms.get(`${arch.id}_${partKind}`);
            if (!baseG) continue;

            const instG = baseG.clone();
            instG.setAttribute('aFanMeta', fanMetaAttr);

            const instM = new THREE.InstancedMesh(instG, partMats[partKind], n);
            instM.instanceMatrix.array.set(sharedMatrices);
            instM.instanceMatrix.needsUpdate = true;
            instM.castShadow = false;
            instM.receiveShadow = true;
            instM.computeBoundingSphere();
            if (instM.boundingSphere) {
              // Pad radius slightly for standing Mexican-wave vertex displacement
              instM.boundingSphere.radius += 2.0;
            }

            if (partKind === 'Outfit' && arch.tintable) {
              instM.instanceColor = new THREE.InstancedBufferAttribute(outfitColors, 3);
              instM.instanceColor.needsUpdate = true;
            }

            this.scene.add(instM);
            this.crowdMeshes.push(instM);
          }
        })
      );
    } catch (err) {
      console.warn('Arena or 3D human crowd load warning:', err);
    }
  }

  /**
   * Phone crowd: the sculpted spectators are ~3,000 triangles each (about 15 M for a full
   * stadium), far beyond a phone GPU. Each fan becomes a body box and a low-poly head (~32
   * triangles), sized and placed from the archetype's own mesh bounds so they still sit in
   * the seats, in the same shirt colours. No textures are loaded and the crowd does not move.
   */
  private addSimpleFans(
    archId: string,
    tintable: boolean,
    seats: SeatTuple[],
    partGeoms: Map<string, THREE.BufferGeometry>,
    nextRand: () => number,
    homeColors: number[],
    awayColors: number[]
  ): void {
    const outfit = partGeoms.get(`${archId}_Outfit`);
    if (!outfit || seats.length === 0) return;
    outfit.computeBoundingBox();
    const body = outfit.boundingBox!.clone();
    const hair = partGeoms.get(`${archId}_Hair`) ?? partGeoms.get(`${archId}_Skin`);
    hair?.computeBoundingBox();
    const headBox = hair?.boundingBox ?? body;

    const bodySize = body.getSize(new THREE.Vector3());
    const bodyCenter = body.getCenter(new THREE.Vector3());
    // the outfit box spans the shoulders and arms; a fan reads better a little narrower
    const bodyGeom = new THREE.BoxGeometry(bodySize.x * 0.7, bodySize.y, bodySize.z * 0.8).translate(
      bodyCenter.x,
      bodyCenter.y,
      bodyCenter.z
    );
    const headR = 0.11;
    const headCenter = headBox.getCenter(new THREE.Vector3());
    const headGeom = new THREE.IcosahedronGeometry(headR, 0).translate(
      headCenter.x,
      Math.max(body.max.y, headBox.max.y - headR),
      headCenter.z
    );

    const n = seats.length;
    const bodies = new THREE.InstancedMesh(bodyGeom, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const heads = new THREE.InstancedMesh(headGeom, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const skinTones = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x5c3a21];
    const plainShirts = [0x1e293b, 0x334155, 0x7f1d1d, 0x1e3a8a, 0x14532d, 0xf8fafc];
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    seats.forEach(([tx, ty, tz, yaw, , sectorCode], i) => {
      dummy.position.set(tx, ty, tz);
      dummy.rotation.set(0, yaw + (nextRand() - 0.5) * 0.12, 0);
      const stature = 0.94 + nextRand() * 0.11;
      dummy.scale.set(stature, stature, stature);
      dummy.updateMatrix();
      bodies.setMatrixAt(i, dummy.matrix);
      heads.setMatrixAt(i, dummy.matrix);
      const palette = tintable ? (sectorCode === 2 ? awayColors : homeColors) : plainShirts;
      bodies.setColorAt(i, color.setHex(palette[Math.floor(nextRand() * palette.length)]));
      heads.setColorAt(i, color.setHex(skinTones[Math.floor(nextRand() * skinTones.length)]));
    });
    for (const m of [bodies, heads]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.castShadow = false;
      m.receiveShadow = false;
      m.computeBoundingSphere();
      this.scene.add(m);
      this.crowdMeshes.push(m);
    }
  }

  private sprayBallRing!: THREE.Mesh;
  private sprayWallLine!: THREE.Mesh;

  private buildTacticalIndicators(): void {
    const ringGeom = new THREE.RingGeometry(0.58, 0.76, 32);
    ringGeom.rotateX(-Math.PI / 2);
    this.activeCursorRing = new THREE.Mesh(
      ringGeom,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
      })
    );
    this.activeCursorRing.position.y = 0.03;
    this.activeCursorRing.visible = false;
    this.scene.add(this.activeCursorRing);

    const vRingGeom = new THREE.RingGeometry(0.75, 0.98, 32);
    vRingGeom.rotateX(-Math.PI / 2);
    this.voiceTargetRing = new THREE.Mesh(
      vRingGeom,
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
      })
    );
    this.voiceTargetRing.position.y = 0.035;
    this.voiceTargetRing.visible = false;
    this.scene.add(this.voiceTargetRing);

    this.passLineGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(1, 0.05, 1),
    ]);
    this.passTargetLine = new THREE.Line(
      this.passLineGeom,
      new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.75 })
    );
    this.passTargetLine.visible = false;
    this.scene.add(this.passTargetLine);

    // FIFA Referee Vanishing-Foam Spray Ring (around free-kick ball) & 9.15m Wall Line!
    const sprayMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.90,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ballSprayGeom = new THREE.RingGeometry(0.28, 0.36, 24, 1, 0, Math.PI * 1.35);
    ballSprayGeom.rotateX(-Math.PI / 2);
    this.sprayBallRing = new THREE.Mesh(ballSprayGeom, sprayMat);
    this.sprayBallRing.position.y = 0.022;
    this.sprayBallRing.visible = false;
    this.sprayBallRing.userData.prewarmShader = true;
    this.scene.add(this.sprayBallRing);

    const wallSprayGeom = new THREE.PlaneGeometry(3.4, 0.11);
    wallSprayGeom.rotateX(-Math.PI / 2);
    this.sprayWallLine = new THREE.Mesh(wallSprayGeom, sprayMat);
    this.sprayWallLine.position.y = 0.022;
    this.sprayWallLine.visible = false;
    this.sprayWallLine.userData.prewarmShader = true;
    this.scene.add(this.sprayWallLine);
  }

  public prewarmMatchShaders(): void {
    const toggled: THREE.Object3D[] = [];
    const revealIfHidden = (obj?: THREE.Object3D | null) => {
      if (obj && !obj.visible) {
        obj.visible = true;
        toggled.push(obj);
      }
    };

    revealIfHidden(this.sprayBallRing);
    revealIfHidden(this.sprayWallLine);
    revealIfHidden(this.passTargetLine);
    revealIfHidden(this.voiceTargetRing);
    revealIfHidden(this.activeCursorRing);

    this.scene.traverse((obj) => {
      if (obj.userData?.prewarmShader && !obj.visible) {
        obj.visible = true;
        toggled.push(obj);
      }
    });

    this.scene.updateMatrixWorld(true);
    this.renderer.compile(this.scene, this.camera);

    for (const obj of toggled) {
      obj.visible = false;
    }
  }

  public showVanishingSpray(
    ballPos: THREE.Vector3,
    wallCenterPos?: THREE.Vector3,
    wallNormalYaw?: number
  ): void {
    this.sprayBallRing.position.set(ballPos.x, 0.022, ballPos.z);
    this.sprayBallRing.visible = true;
    if (wallCenterPos && wallNormalYaw !== undefined) {
      this.sprayWallLine.position.set(wallCenterPos.x, 0.022, wallCenterPos.z);
      this.sprayWallLine.rotation.set(0, wallNormalYaw, 0);
      this.sprayWallLine.visible = true;
    } else {
      this.sprayWallLine.visible = false;
    }
  }

  public hideVanishingSpray(): void {
    if (this.sprayBallRing) this.sprayBallRing.visible = false;
    if (this.sprayWallLine) this.sprayWallLine.visible = false;
  }

  public updateTacticalLine(from: THREE.Vector3, to: THREE.Vector3, visible: boolean): void {
    this.passTargetLine.visible = visible;
    if (!visible) return;
    const arr = this.passLineGeom.attributes.position.array as Float32Array;
    arr[0] = from.x;
    arr[1] = 0.06;
    arr[2] = from.z;
    arr[3] = to.x;
    arr[4] = 0.06;
    arr[5] = to.z;
    this.passLineGeom.attributes.position.needsUpdate = true;
  }

  public notifyCameraMoment(
    kind: 'goal' | 'voice' | 'gk_action' | 'set_piece' | 'penalty',
    focusWorldPos: THREE.Vector3
  ): void {
    this.tvHeroPos.copy(focusWorldPos);
    if (kind === 'goal') {
      this.tvCutKind = 'goal_zoom';
      this.tvCutTimer = 3.4;
      this.tvNextAutoFollowCooldown = 12.0;
    } else if (kind === 'penalty') {
      this.tvCutKind = 'goal_zoom';
      this.tvCutTimer = 4.6;
      this.tvNextAutoFollowCooldown = 11.0;
    } else if (kind === 'set_piece') {
      this.tvCutKind = 'zoom_follow';
      this.tvCutTimer = 4.2;
      this.tvNextAutoFollowCooldown = 9.0;
    } else if (kind === 'voice') {
      this.tvCutKind = 'zoom_follow';
      this.tvCutTimer = 3.6;
      this.tvNextAutoFollowCooldown = 11.0;
    } else if (kind === 'gk_action' && this.tvCutKind === 'wide') {
      this.tvCutKind = 'zoom_follow';
      this.tvCutTimer = 2.8;
      this.tvNextAutoFollowCooldown = 10.0;
    }
  }

  public updateCamera(
    dt: number,
    mode: CameraMode,
    ballPos: THREE.Vector3,
    controlledPos: THREE.Vector3 | null,
    controlledFacingYaw = 0
  ): void {
    const absBallX = Math.abs(ballPos.x);
    // Symmetric goal-zone proximity (0 in midfield |x| <= 12m, smoothly 1.0 by |x| >= 30m on BOTH attacking +X and defending -X user sides!)
    const goalProx = THREE.MathUtils.smoothstep(absBallX, 12, 30);
    const goalSign: 1 | -1 = ballPos.x >= 0 ? 1 : -1;
    const nearGoalX = goalSign * (PITCH_LENGTH / 2);

    // TV Broadcast Optical Zoom Director: zooms on midfield action, but ALWAYS widens to frame ball + goalkeeper + goalpost near EITHER goal!
    if (mode === 'broadcast') {
      if (this.tvCutKind === 'zoom_follow' && absBallX > 18) {
        // Pull back smoothly as soon as play approaches either goal box so goalkeeper & goalposts are never cut off!
        this.tvCutKind = 'wide';
        this.tvCutTimer = 0;
        this.tvNextAutoFollowCooldown = 8.0;
      }

      if (this.tvCutTimer > 0) {
        this.tvCutTimer -= dt;
        if (this.tvCutTimer <= 0) {
          this.tvCutKind = 'wide';
          this.tvNextAutoFollowCooldown = 9.5 + Math.random() * 6.5;
        }
      } else if (absBallX <= 18) {
        this.tvNextAutoFollowCooldown -= dt;
        if (
          this.tvNextAutoFollowCooldown <= 0 &&
          controlledPos &&
          controlledPos.distanceTo(ballPos) < 7.0
        ) {
          this.tvCutKind = 'zoom_follow';
          this.tvCutTimer = 4.2;
        }
      }
    } else {
      this.tvCutKind = 'wide';
      this.tvCutTimer = 0;
    }

    // Telephoto cuts are kept at >= 25° FOV: at 17.5-19.5° they filled the screen with faces, which the
    // real-time head textures do not hold up to.
    let desiredFov = mode === 'closeup' ? 34 : mode === 'follow' ? 46 : 39;
    if (mode === 'broadcast') {
      if (this.tvCutKind === 'goal_zoom') desiredFov = 25;
      else if (this.tvCutKind === 'zoom_follow') desiredFov = 25;
      else desiredFov = 39.0 + goalProx * 3.8; // Widen to 42.8° near either goal so shooter, ball, goalkeeper & posts all fit!
    }

    // Smooth continuous optical zoom interpolation (faster pull-out when entering goal zone so keeper enters frame immediately!)
    const fovRate = mode === 'broadcast' ? (goalProx > 0.25 && desiredFov > this.camera.fov ? 4.8 : 2.5) : 7.5;
    if (Math.abs(this.camera.fov - desiredFov) > 0.05) {
      this.camera.fov += (desiredFov - this.camera.fov) * (1 - Math.exp(-fovRate * dt));
      this.camera.updateProjectionMatrix();
    }

    if (mode === 'broadcast') {
      if (this.tvCutKind === 'goal_zoom') {
        // Smooth low crane glide + telephoto zoom onto celebrating scorer / penalty duel while keeping goal mouth visible
        const lookX = THREE.MathUtils.lerp(this.tvHeroPos.x, nearGoalX * 0.92, 0.28);
        this.camPosTarget.set(
          lookX * 0.84,
          8.6,
          Math.min(PITCH_WIDTH / 2 + 17, this.tvHeroPos.z * 0.45 + 23)
        );
        this.camLookTarget.set(lookX, 1.25, this.tvHeroPos.z * 0.65);
      } else if (this.tvCutKind === 'zoom_follow' && controlledPos) {
        // Midfield optical zoom onto active player & ball
        // weighted to the ball: at 25° FOV a 0.65 player weight let the ball leave the frame
        const focusX = controlledPos.x * 0.35 + ballPos.x * 0.65;
        const focusZ = controlledPos.z * 0.35 + ballPos.z * 0.65;
        this.camPosTarget.set(focusX * 0.80, 14.2, 28.0 + focusZ * 0.42);
        this.camLookTarget.set(focusX, 1.08, focusZ);
      } else {
        // Symmetric Dual-Goal Framing: centers frustum across [ballPos <-> nearGoalX + net] & pulls Z toward goal mouth (z = 0)!
        const midBallX = ballPos.x * 0.94;
        // the near touchline (+z) is under the camera: look further toward it or the ball drops out of the bottom
        const midBallZ = ballPos.z * (ballPos.z > 0 ? 0.8 : 0.58);
        const goalMidX = THREE.MathUtils.clamp(
          (ballPos.x + nearGoalX + goalSign * 2.2) * 0.5,
          -47.5,
          47.5
        );
        const goalMidZ = ballPos.z * (ballPos.z > 0 ? 0.5 : 0.28);

        const lookX = THREE.MathUtils.lerp(midBallX, goalMidX, goalProx);
        const lookZ = THREE.MathUtils.lerp(midBallZ, goalMidZ, goalProx);
        const camX = lookX * (0.80 + goalProx * 0.08);
        const camY = 19.5 + goalProx * 2.2;
        const camZ = 33.8 + ballPos.z * 0.28 + goalProx * 3.2;

        this.camPosTarget.set(camX, camY, camZ);
        this.camLookTarget.set(lookX, 0.95 + goalProx * 0.25, lookZ);
      }
    } else if (mode === 'closeup' && controlledPos) {
      const fx = Math.sin(controlledFacingYaw);
      const fz = Math.cos(controlledFacingYaw);
      // Mid shot (waist-up to full body) from ~5 m instead of a 1.5 m face portrait.
      this.camPosTarget.set(
        controlledPos.x + fx * 5.0 + fz * 1.1,
        2.1,
        controlledPos.z + fz * 5.0 - fx * 1.1
      );
      this.camLookTarget.set(controlledPos.x, 1.15, controlledPos.z);
    } else if (mode === 'follow') {
      const anchor = controlledPos || ballPos;
      // Frame from behind the action looking toward whichever goalpost & goalkeeper are being attacked/defended!
      const lookGoalWeight = goalProx * 0.45;
      const lookX = THREE.MathUtils.lerp((anchor.x + ballPos.x) * 0.5, nearGoalX, lookGoalWeight);
      const lookZ = THREE.MathUtils.lerp((anchor.z + ballPos.z) * 0.5, 0, lookGoalWeight);
      const behindSign = absBallX > 10 ? -goalSign : -1;
      this.camPosTarget.set(ballPos.x + behindSign * 10.5, 6.4, ballPos.z + 9.5);
      this.camLookTarget.set(lookX, 1.25, lookZ);
    } else if (mode === 'tactical') {
      this.camPosTarget.set(ballPos.x * 0.42, 58, 12);
      this.camLookTarget.set(ballPos.x * 0.48, 0, 0);
    } else {
      this.camPosTarget.set(ballPos.x * 0.55, 2.2, PITCH_WIDTH / 2 + 1.8);
      this.camLookTarget.set(
        THREE.MathUtils.lerp(ballPos.x * 0.9, (ballPos.x + nearGoalX) * 0.5, goalProx),
        1.2,
        ballPos.z * 0.72
      );
    }

    // Safety net: whatever the shot, the ball stays in frame. Near the edge the aim is pulled toward the ball
    // (and a telephoto follow cut is dropped); well outside it the aim catches up faster.
    let ballEdge = 0;
    if (mode !== 'closeup') {
      this.ballNdc.copy(ballPos).project(this.camera);
      ballEdge = this.ballNdc.z > 1 ? 2 : Math.max(Math.abs(this.ballNdc.x), Math.abs(this.ballNdc.y));
      if (ballEdge > 0.7) {
        if (this.tvCutKind === 'zoom_follow') {
          this.tvCutKind = 'wide';
          this.tvCutTimer = 0;
          this.tvNextAutoFollowCooldown = 6.0;
        }
        this.camLookTarget.lerp(ballPos, 0.6 * Math.min(1, (ballEdge - 0.7) / 0.25));
      }
    }

    const lerpRate = mode === 'closeup' ? 11.0 : 7.2;
    const lerpFactor = 1 - Math.exp(-lerpRate * dt);
    this.camera.position.lerp(this.camPosTarget, lerpFactor);
    this.currentLook.lerp(this.camLookTarget, Math.min(1, lerpFactor * (ballEdge > 0.85 ? 2.5 : 1.25)));
    this.camera.lookAt(this.currentLook);
  }

  public resetCrowdForMatch(): void {
    this.crowdUniforms.uHomeCheer.value = 0.18;
    this.crowdUniforms.uAwayCheer.value = 0.12;
    this.crowdUniforms.uClapBurst.value = 0.45;
    this.crowdUniforms.uReactionGasp.value = 0.0;
    this.crowdUniforms.uWaveActive.value = 0.0;
    this.waveRemainingRadians = 0;
    this.nextAutoWaveCooldown = 15.0;
    this.pendingPostGoalWaveTimer = -1;
  }

  public triggerMexicanWave(laps = 1.65): void {
    if (this.waveRemainingRadians <= 0.3) {
      this.crowdUniforms.uWaveAngle.value = -Math.PI;
    }
    this.waveRemainingRadians = Math.PI * 2 * laps;
    this.nextAutoWaveCooldown = 44.0;
  }

  public triggerCrowdEvent(
    event: 'GOAL' | 'SHOT' | 'NEAR_MISS' | 'CORNER' | 'TACKLE_WON' | 'VOICE_RALLY',
    side: 'home' | 'away' = 'home'
  ): void {
    if (event === 'GOAL') {
      if (side === 'home') {
        this.crowdUniforms.uHomeCheer.value = 1.0;
        this.pendingPostGoalWaveTimer = 5.2;
      } else {
        this.crowdUniforms.uAwayCheer.value = 1.0;
      }
      this.crowdUniforms.uClapBurst.value = 1.0;
      // Pause any mid-flight Mexican wave during immediate goal eruption
      this.waveRemainingRadians = 0;
    } else if (event === 'SHOT') {
      this.crowdUniforms.uReactionGasp.value = Math.max(this.crowdUniforms.uReactionGasp.value, 0.78);
      this.crowdUniforms.uClapBurst.value = Math.max(this.crowdUniforms.uClapBurst.value, 0.65);
    } else if (event === 'NEAR_MISS') {
      this.crowdUniforms.uReactionGasp.value = 1.0;
      this.crowdUniforms.uClapBurst.value = Math.max(this.crowdUniforms.uClapBurst.value, 0.75);
    } else if (event === 'CORNER') {
      this.crowdUniforms.uClapBurst.value = Math.max(this.crowdUniforms.uClapBurst.value, 0.88);
      if (side === 'home') {
        this.crowdUniforms.uHomeCheer.value = Math.max(this.crowdUniforms.uHomeCheer.value, 0.32);
      } else {
        this.crowdUniforms.uAwayCheer.value = Math.max(this.crowdUniforms.uAwayCheer.value, 0.32);
      }
    } else if (event === 'TACKLE_WON') {
      this.crowdUniforms.uClapBurst.value = Math.max(this.crowdUniforms.uClapBurst.value, 0.56);
    } else if (event === 'VOICE_RALLY') {
      this.crowdUniforms.uClapBurst.value = Math.max(this.crowdUniforms.uClapBurst.value, 0.62);
      this.crowdUniforms.uHomeCheer.value = Math.max(this.crowdUniforms.uHomeCheer.value, 0.28);
    }
  }

  public updateCrowdMatchProgress(
    dt: number,
    ballPos: THREE.Vector3,
    matchProgress01: number,
    homeScore: number,
    awayScore: number,
    onAutoWaveStarted?: () => void
  ): void {
    // Late-match & tight-game excitement multiplier (ramps up in final 25% of match!)
    const lateDrama = 1.0 + Math.max(0, (matchProgress01 - 0.68) / 0.32) * (Math.abs(homeScore - awayScore) <= 1 ? 0.45 : 0.22);

    // Attacking build-up tension as ball enters either final third / penalty box
    const targetDangerHome = Math.max(0.05, Math.min(1.0, ((ballPos.x - 16) / 34) * lateDrama));
    const targetDangerAway = Math.max(0.05, Math.min(1.0, ((-ballPos.x - 16) / 34) * lateDrama));

    const smooth = Math.min(1, dt * 3.5);
    this.crowdUniforms.uDangerHome.value += (targetDangerHome - this.crowdUniforms.uDangerHome.value) * smooth;
    this.crowdUniforms.uDangerAway.value += (targetDangerAway - this.crowdUniforms.uDangerAway.value) * smooth;

    // Celebratory post-goal Mexican Wave trigger once kickoff resumes!
    if (this.pendingPostGoalWaveTimer > 0) {
      this.pendingPostGoalWaveTimer -= dt;
      if (this.pendingPostGoalWaveTimer <= 0) {
        this.pendingPostGoalWaveTimer = -1;
        this.triggerMexicanWave(1.8);
        onAutoWaveStarted?.();
      }
    }

    // Periodic organic match-progress Mexican Waves during open play / festive stretches!
    if (this.waveRemainingRadians <= 0 && this.crowdUniforms.uHomeCheer.value < 0.35) {
      this.nextAutoWaveCooldown -= dt * (homeScore >= awayScore ? 1.15 : 0.85);
      if (this.nextAutoWaveCooldown <= 0 && Math.abs(ballPos.x) < 34) {
        this.triggerMexicanWave(1.55);
        onAutoWaveStarted?.();
      }
    }
  }

  public updateAndRender(dt: number, ballPos: THREE.Vector3): void {
    this.grassUniformTime.value += dt;
    this.grassBallPos.value.copy(ballPos);
    this.adBoards?.update(dt);

    // Smoothly decay transient cheer, clap & reaction envelopes
    this.crowdUniforms.uHomeCheer.value = Math.max(0, this.crowdUniforms.uHomeCheer.value - dt * 0.20);
    this.crowdUniforms.uAwayCheer.value = Math.max(0, this.crowdUniforms.uAwayCheer.value - dt * 0.20);
    this.crowdUniforms.uClapBurst.value = Math.max(0.04, this.crowdUniforms.uClapBurst.value - dt * 0.28);
    this.crowdUniforms.uReactionGasp.value = Math.max(0, this.crowdUniforms.uReactionGasp.value - dt * 0.52);

    // Advance 360-degree travelling Mexican Wave around the curved arena
    if (this.waveRemainingRadians > 0) {
      const stepAng = this.waveAngularSpeed * dt;
      this.waveRemainingRadians = Math.max(0, this.waveRemainingRadians - stepAng);
      let ang = this.crowdUniforms.uWaveAngle.value + stepAng;
      if (ang > Math.PI) ang -= Math.PI * 2;
      this.crowdUniforms.uWaveAngle.value = ang;

      const targetWaveEnv = this.waveRemainingRadians < 0.9 ? this.waveRemainingRadians / 0.9 : 1.0;
      this.crowdUniforms.uWaveActive.value +=
        (targetWaveEnv - this.crowdUniforms.uWaveActive.value) * Math.min(1, dt * 6.0);
    } else {
      this.crowdUniforms.uWaveActive.value = Math.max(0, this.crowdUniforms.uWaveActive.value - dt * 2.5);
    }

    if (this.voiceTargetRing.visible) {
      const s = 1 + Math.sin(this.grassUniformTime.value * 8) * 0.14;
      this.voiceTargetRing.scale.set(s, 1, s);
    }

    if (this.goalNets) {
      for (const side of ['left', 'right'] as const) {
        const net = this.goalNets[side];
        if (!net.impactPoint) continue;
        const elapsed = this.grassUniformTime.value - net.impactTime;
        const posAttr = net.mesh.geometry.getAttribute('position');
        if (elapsed > 1.8) {
          (posAttr.array as Float32Array).set(net.basePositions);
          posAttr.needsUpdate = true;
          net.impactPoint = null;
          continue;
        }
        // fast bulge out (first ~0.1 s), then a damped swing back
        const attack = Math.min(1, elapsed / 0.09);
        const wave = attack * Math.exp(-elapsed * 2.6) * Math.cos(Math.max(0, elapsed - 0.09) * 11);
        const dir = net.impactDir;
        const arr = posAttr.array as Float32Array;
        for (let i = 0; i < arr.length; i += 3) {
          const bx = net.basePositions[i];
          const by = net.basePositions[i + 1];
          const bz = net.basePositions[i + 2];
          const d = Math.hypot(bx - net.impactPoint.x, by - net.impactPoint.y, bz - net.impactPoint.z);
          const f = Math.max(0, 1 - d / 1.9);
          const push = f * f * net.impactAmp * wave;
          arr[i] = bx + dir.x * push;
          arr[i + 1] = by + dir.y * push;
          arr[i + 2] = bz + dir.z * push;
        }
        posAttr.needsUpdate = true;
      }
    }

    if (IS_LOW_QUALITY) {
      // phones: straight to the canvas, no bloom / grade passes; lower the resolution while frames stay slow
      this.renderer.render(this.scene, this.camera);
      this.adaptResolution();
    } else {
      this.composer.render();
    }
  }

  /**
   * three draws transparent double-sided materials (hair, eyebrows, some stadium props)
   * in two passes and flags the material for an update before each one, so their shader
   * program is looked up again on every draw: about 55 per frame in a match. On phones
   * they are drawn in one pass instead. Players spawn over time, so this re-runs.
   */
  private singlePassTransparents(): void {
    this.scene.traverse((obj) => {
      const mat = (obj as THREE.Mesh).material;
      if (!mat) return;
      for (const m of Array.isArray(mat) ? mat : [mat]) {
        if (m.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true;
      }
    });
  }

  private fpsEl: HTMLElement | null = null;
  private nextFpsLabelAt = 0;

  /** Phones: a small frame-rate readout, so a player can report how the game runs on their device. */
  private updateFpsLabel(now: number): void {
    if (now < this.nextFpsLabelAt) return;
    this.nextFpsLabelAt = now + 500;
    if (!this.fpsEl) {
      const el = document.createElement('div');
      el.id = 'fps-label';
      el.style.cssText =
        'position:fixed;bottom:2px;left:4px;z-index:1000;pointer-events:none;' +
        'font:600 10px/1.3 ui-monospace,monospace;color:#bbf7d0;background:rgba(0,0,0,0.45);padding:1px 6px;border-radius:4px';
      document.body.appendChild(el);
      this.fpsEl = el;
    }
    this.fpsEl.textContent = `${Math.round(1000 / this.frameMsAvg)} fps · ${this.pixelRatio.toFixed(2)}x`;
  }

  private adaptResolution(): void {
    const now = performance.now();
    const dt = now - this.lastFrameAt;
    this.lastFrameAt = now;
    if (dt <= 0 || dt > 500) return; // tab switch, loading hitch
    this.frameMsAvg += (dt - this.frameMsAvg) * 0.05;
    this.updateFpsLabel(now);
    if (now < this.nextResolutionCheckAt) return;
    this.nextResolutionCheckAt = now + 2500;
    this.singlePassTransparents();
    if (this.frameMsAvg > 1000 / 26 && this.pixelRatio > 0.75) {
      this.pixelRatio = Math.max(0.75, +(this.pixelRatio - 0.15).toFixed(2));
      this.renderer.setPixelRatio(this.pixelRatio);
    }
  }
}
