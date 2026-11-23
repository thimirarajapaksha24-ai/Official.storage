import * as THREE from 'three';
import { Water } from 'Engines/examples/jsm/objects/Water.js';
import { Sky } from 'Engines/examples/jsm/objects/Sky.js';
import { GLTFLoader } from 'Engines/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'Engines/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'Engines/examples/jsm/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'Engines/examples/jsm/geometries/RoundedBoxGeometry.js';

const BOAT_MODEL_PATH = '';

/* --- Boat model tuning --- */
const BOAT_LENGTH   = 9;  
const BOAT_YAW_DEG  = 0;   
const BOAT_Y_OFFSET = 0;    

/* --- Device --- */
const IS_TOUCH = ('ontouchstart' in window) || navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
const LOW = IS_TOUCH;                       // mobile = lighter settings
document.body.classList.add(IS_TOUCH ? 'touch' : 'desk', 'drive');

/* --- Game tuning --- */
const MAX_SPEED = 30, REV_SPEED = 7, BOARD_DIST = 14;
const ROCK_COUNT = LOW ? 55 : 80, BUOY_COUNT = 28, MTN_COUNT = LOW ? 8 : 11, CHUNK_COUNT = LOW ? 24 : 36;

const NORMALS_URL = 'Assest/Normals/seamless_3d_stylized_ocean_surface_water_pbr_texture_with_soft_waves_and_glossy_highlights_8k_tile.png';

/* ---------------- helpers ---------------- */
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const lerp = (a, b, t) => a + (b - a) * t;
const rad = d => THREE.MathUtils.degToRad(d);
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
function toast(msg, ms = 3500) { const t = $('toast'); t.textContent = msg; t.style.opacity = 1; clearTimeout(toast._t); toast._t = setTimeout(() => t.style.opacity = 0, ms); }

/* environment state (smoothly animated) */
const ENV = { night: 0, rain: 0, tNight: 0, tRain: 0, dirty: true, light: 1 };
const L = { active: false, t: 0, v: 0, next: 6 };     // lightning

/* ================================================================
   AUDIO – everything synthesized
   ================================================================ */
const Sound = (() => {
  let ctx, master, brown, white, engGain, o1, o2, engLfo, windGain, hullGain, rainGain, rainLow, muted = false, on = false;
  function mkBuf(type) {
    const len = ctx.sampleRate * 6, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; if (type === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
    const f = 2000; for (let i = 0; i < f; i++) { const k = i / f; d[len - f + i] = d[len - f + i] * (1 - k) + d[i] * k; }
    return b;
  }
  function loop(buf) { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.loopEnd = buf.duration - 2000 / ctx.sampleRate; s.start(0, Math.random() * 3); return s; }
  function lfo(freq, depth, target) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = freq; g.gain.value = depth; o.connect(g).connect(target); o.start(); return { o, g }; }
  function bq(type, freq, q = 0.7) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; }
  function start() {
    if (on) { ctx.resume(); return; }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.9;
    master.connect(comp).connect(ctx.destination);
    brown = mkBuf('brown'); white = mkBuf('white');
    let g = ctx.createGain(); g.gain.value = 0.5;                                  // ocean swell
    loop(brown).connect(bq('lowpass', 650)).connect(g).connect(master); lfo(0.09, 0.22, g.gain);
    g = ctx.createGain(); g.gain.value = 0.03;                                     // foam hiss
    loop(white).connect(bq('bandpass', 2600, 0.4)).connect(g).connect(master); lfo(0.13, 0.022, g.gain);
    windGain = ctx.createGain(); windGain.gain.value = 0.02;                       // wind
    loop(white).connect(bq('bandpass', 520, 0.6)).connect(windGain).connect(master); lfo(0.2, 0.012, windGain.gain);
    hullGain = ctx.createGain(); hullGain.gain.value = 0;                          // hull splash
    loop(white).connect(bq('bandpass', 950, 0.8)).connect(hullGain).connect(master);
    rainGain = ctx.createGain(); rainGain.gain.value = 0;                          // rain
    loop(white).connect(bq('highpass', 1100)).connect(bq('lowpass', 9000)).connect(rainGain).connect(master);
    rainLow = ctx.createGain(); rainLow.gain.value = 0;
    loop(brown).connect(bq('bandpass', 380, 0.5)).connect(rainLow).connect(master);
    engGain = ctx.createGain(); engGain.gain.value = 0.05;                         // engine
    const ef = bq('lowpass', 420);
    o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 45;
    o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 22.5;
    const og = ctx.createGain(); og.gain.value = 0.6;
    o1.connect(ef); o2.connect(og).connect(ef); ef.connect(engGain).connect(master);
    o1.start(); o2.start();
    const l = lfo(10, 0.02, engGain.gain); engLfo = l.o;
    on = true;
    waveWash(); setTimeout(gull, 5000 + Math.random() * 5000);
  }
  function waveWash() {
    if (!on) return;
    const t = ctx.currentTime, s = ctx.createBufferSource(); s.buffer = brown;
    const f = bq('lowpass', 250, 0.7);
    f.frequency.setValueAtTime(250, t); f.frequency.linearRampToValueAtTime(1500, t + 1.8); f.frequency.linearRampToValueAtTime(300, t + 5.5);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.38, t + 1.8); g.gain.linearRampToValueAtTime(0.0001, t + 5.8);
    const p = ctx.createStereoPanner(); p.pan.value = rand(-0.7, 0.7);
    s.connect(f).connect(g).connect(p).connect(master); s.start(t, Math.random() * 3); s.stop(t + 6);
    setTimeout(waveWash, 2500 + Math.random() * 4500);
  }
  function gull() {
    if (!on) return;
    if (ENV.night < 0.5 && ENV.rain < 0.4) {
      const t0 = ctx.currentTime, n = 1 + Math.floor(Math.random() * 3), pan = ctx.createStereoPanner(); pan.pan.value = rand(-0.9, 0.9);
      const lp = bq('lowpass', 3800); lp.connect(pan).connect(master);
      for (let i = 0; i < n; i++) {
        const st = t0 + i * 0.5, o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle';
        o.frequency.setValueAtTime(1400, st); o.frequency.exponentialRampToValueAtTime(2400, st + 0.12); o.frequency.exponentialRampToValueAtTime(1250, st + 0.4);
        g.gain.setValueAtTime(0.0001, st); g.gain.linearRampToValueAtTime(0.045, st + 0.06); g.gain.exponentialRampToValueAtTime(0.0001, st + 0.45);
        o.connect(g).connect(lp); o.start(st); o.stop(st + 0.5);
      }
    }
    setTimeout(gull, 9000 + Math.random() * 14000);
  }
  function update(sp01, throttle, engineOn = true) {
    if (!on) return; const t = ctx.currentTime, e = engineOn ? 1 : 0;
    const rpm = 42 + sp01 * 70 + throttle * 12;
    o1.frequency.setTargetAtTime(rpm, t, 0.15); o2.frequency.setTargetAtTime(rpm / 2, t, 0.15);
    engLfo.frequency.setTargetAtTime(8 + sp01 * 14, t, 0.2);
    engGain.gain.setTargetAtTime(e * (0.05 + sp01 * 0.07 + throttle * 0.03), t, 0.2);
    windGain.gain.setTargetAtTime(0.02 + sp01 * 0.09 + ENV.rain * 0.03, t, 0.3);
    hullGain.gain.setTargetAtTime(e * sp01 * sp01 * 0.2, t, 0.25);
    rainGain.gain.setTargetAtTime(ENV.rain * 0.15, t, 0.4);
    rainLow.gain.setTargetAtTime(ENV.rain * 0.5, t, 0.4);
  }
  function crash(power = 1) {
    if (!on) return; const t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = white; const f = bq('lowpass', 1800); f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(150, t + 0.7);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.9 * power, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + 0.9);
    const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.5);
    og.gain.setValueAtTime(1.0 * power, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.6); o.connect(og).connect(master); o.start(t); o.stop(t + 0.7);
  }
  function collect() {
    if (!on) return; const t = ctx.currentTime;
    [880, 1320].forEach((fq, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = fq; const st = t + i * 0.09;
      g.gain.setValueAtTime(0.0001, st); g.gain.linearRampToValueAtTime(0.18, st + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, st + 0.3); o.connect(g).connect(master); o.start(st); o.stop(st + 0.35); });
  }
  function thunder(delay = 1, power = 1) {
    if (!on) return; const t = ctx.currentTime + delay, s = ctx.createBufferSource(); s.buffer = brown;
    const f = bq('lowpass', 500, 0.8); f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(70, t + 4);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1.8 * power, t + 0.12);
    for (let i = 1; i < 6; i++) g.gain.linearRampToValueAtTime((0.5 + Math.random() * 1.2) * power * (1 - i / 7), t + 0.12 + i * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4.6);
    s.connect(f).connect(g).connect(master); s.start(t, Math.random() * 3); s.stop(t + 5);
  }
  function step(kind) {
    if (!on) return; const t = ctx.currentTime, s = ctx.createBufferSource(); s.buffer = white;
    let f, lvl, dec;
    if (kind === 'swim') { f = bq('bandpass', 700, 0.5); lvl = 0.22; dec = 0.55; }
    else if (kind === 'deck') { f = bq('lowpass', 420); lvl = 0.55; dec = 0.12; }
    else { f = bq('bandpass', 1900, 1); lvl = 0.3; dec = 0.09; }
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(lvl, t + (kind === 'swim' ? 0.08 : 0.005)); g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    s.connect(f).connect(g).connect(master); s.start(t, Math.random() * 3); s.stop(t + dec + 0.05);
    if (kind === 'deck') { const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.1); og.gain.setValueAtTime(0.35, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.12); o.connect(og).connect(master); o.start(t); o.stop(t + 0.15); }
  }
  function creak(vol = 0.08) {
    if (!on) return; const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(), f = bq('bandpass', rand(500, 900), 18);
    o.type = 'sawtooth'; o.frequency.setValueAtTime(rand(120, 260), t); o.frequency.exponentialRampToValueAtTime(rand(60, 140), t + 1.4);
    f.frequency.exponentialRampToValueAtTime(rand(250, 480), t + 1.4);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + 1.6);
  }
  function toggle() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.9; $('bSound').firstChild.textContent = muted ? '🔇' : '🔊'; toast(muted ? '🔇 Sound off' : '🔊 Sound on', 1200); }
  return { start, update, crash, collect, thunder, step, creak, toggle };
})();

/* ================================================================
   RENDERER / SCENE / CAMERA
   ================================================================ */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, LOW ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xb4c0c8, 0.00055);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 20000);
camera.position.set(0, 8, -20);
scene.add(camera);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

/* ---------------- Sky, sun, moon, stars, clouds ---------------- */
const sky = new Sky(); sky.scale.setScalar(450000);
const su = sky.material.uniforms;
su.turbidity.value = 6; su.rayleigh.value = 1.6; su.mieCoefficient.value = 0.004; su.mieDirectionalG.value = 0.86;
const vecAE = (el, az) => new THREE.Vector3().setFromSphericalCoords(1, rad(90 - el), rad(az));
const sunDay = vecAE(12, 150), moonVec = vecAE(38, 205);
su.sunPosition.value.copy(sunDay);
scene.add(sky);

let envRT = null;
function regenEnv() {
  const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene(), s = new Sky(); s.scale.setScalar(450000);
  Object.keys(su).forEach(k => { const v = su[k].value; s.material.uniforms[k].value = (v && v.clone) ? v.clone() : v; });
  es.add(s); const rt = pm.fromScene(es);
  if (envRT) envRT.dispose(); envRT = rt; scene.environment = rt.texture;
  pm.dispose(); s.material.dispose(); s.geometry.dispose();
}

const sunLight = new THREE.DirectionalLight(0xffe2b8, 2.4); sunLight.position.copy(sunDay).multiplyScalar(100); scene.add(sunLight);
const moonLight = new THREE.DirectionalLight(0x9bb5ff, 0); moonLight.position.copy(moonVec).multiplyScalar(100); scene.add(moonLight);
const hemi = new THREE.HemisphereLight(0x9fc4ff, 0x203040, 0.5); scene.add(hemi);

const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const glows = [];
function glow(color, size, group) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false }));
  s.scale.setScalar(size); if (group) group.add(s); glows.push(s); return s;
}

// stars
const stars = (() => {
  const N = 1700, p = new Float32Array(N * 3), c = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const a = rand(0, 6.283), y = Math.pow(Math.random(), 0.7) * 0.98 + 0.02, r = Math.sqrt(1 - y * y), b = rand(0.4, 1);
    p.set([Math.cos(a) * r * 12000, y * 12000, Math.sin(a) * r * 12000], i * 3); c.set([b, b, b * rand(0.9, 1)], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ size: LOW ? 1.7 : 2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false }));
  m.frustumCulled = false; scene.add(m); return m;
})();
// moon
const moon = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  let gr = g.createRadialGradient(128, 128, 20, 128, 128, 128); gr.addColorStop(0, 'rgba(210,225,255,.55)'); gr.addColorStop(1, 'rgba(210,225,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#eef0e6'; g.beginPath(); g.arc(128, 128, 54, 0, 6.283); g.fill();
  g.fillStyle = 'rgba(150,155,150,.35)'; [[110, 112, 14], [146, 124, 18], [124, 150, 11], [100, 138, 8], [150, 98, 9]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill(); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false }));
  s.scale.setScalar(1500); scene.add(s); return s;
})();
// procedural clouds
const cloudMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(1.9, 1.9, 1.95) }, uCover: { value: 0.45 }, uFlash: { value: 0 } },
  transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: `
    uniform float uTime, uCover, uFlash; uniform vec3 uColor; varying vec3 vW;
    float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1.,0.)), f.x), mix(h(i+vec2(0.,1.)), h(i+vec2(1.,1.)), f.x), f.y); }
    float fbm(vec2 p){ float a = .5, s = 0.; for(int i=0;i<5;i++){ s += a*vn(p); p = p*2.03 + vec2(1.7, 9.2); a *= .5; } return s; }
    void main(){
      vec2 p = vW.xz * 0.00042 + vec2(uTime*0.006, uTime*0.002);
      float n = fbm(p);
      float t = mix(0.72, 0.28, uCover);
      float c = smoothstep(t, t + 0.22, n);
      float thick = smoothstep(t, t + 0.45, n);
      float shade = 0.7 + 0.5 * fbm(p*3.1 + vec2(4., 2.));
      vec3 col = uColor * (1.15 - 0.45*thick) * shade;
      col += vec3(0.9, 0.95, 1.2) * uFlash * (0.3 + thick) * 3.0;
      float d = length(vW.xz - cameraPosition.xz) / 7000.0;
      float fade = 1.0 - smoothstep(0.45, 1.0, d);
      gl_FragColor = vec4(col, c * fade * 0.92);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
});
const clouds = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2), cloudMat);
clouds.position.y = 650; clouds.frustumCulled = false; clouds.renderOrder = 1; scene.add(clouds);

/* ---------------- Rain ---------------- */
const RAIN_N = LOW ? 2200 : 4500;
const rain = (() => {
  const rp = new Float32Array(RAIN_N * 6), re = new Float32Array(RAIN_N * 2);
  for (let i = 0; i < RAIN_N; i++) { const x = Math.random(), y = Math.random(), z = Math.random(); for (let k = 0; k < 2; k++) { rp.set([x, y, z], (i * 2 + k) * 3); re[i * 2 + k] = k; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(rp, 3)); g.setAttribute('aEnd', new THREE.BufferAttribute(re, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uOpacity: { value: 0 }, uTint: { value: new THREE.Color(.78, .84, .92) } },
    transparent: true, depthWrite: false, fog: false,
    vertexShader: `uniform float uTime; uniform vec3 uCenter; uniform float uOpacity; attribute float aEnd; varying float vA;
      void main(){
        const float W = 70.0; const float H = 46.0;
        vec3 s = position; float fall = 24.0 + s.x * 8.0;
        float x = uCenter.x + mod(s.x*W - uCenter.x + W*0.5, W) - W*0.5;
        float z = uCenter.z + mod(s.z*W - uCenter.z + W*0.5, W) - W*0.5;
        float y = mod(s.y*H - uTime*fall, H);
        vec3 p = vec3(x, y, z) + vec3(-3.0, fall, -1.5) * 0.035 * aEnd;
        float d = distance(p.xz, uCenter.xz);
        vA = uOpacity * (0.35 + 0.65*s.z) * (1.0 - smoothstep(16.0, 34.0, d));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: 'uniform vec3 uTint; varying float vA; void main(){ gl_FragColor = vec4(uTint, vA); }'
  });
  const l = new THREE.LineSegments(g, m); l.frustumCulled = false; l.visible = false; scene.add(l); return l;
})();

/* ---------------- Lightning bolt ---------------- */
const boltGroup = new THREE.Group(); boltGroup.visible = false; scene.add(boltGroup);
const boltLines = [0, 1, 2].map(() => { const l = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xdfe9ff, fog: false, toneMapped: false, transparent: true, depthWrite: false })); l.frustumCulled = false; boltGroup.add(l); return l; });
function strike() {
  L.active = true; L.t = 0; L.next = rand(5, 16);
  const dir = camera.getWorldDirection(new THREE.Vector3()), a = Math.atan2(dir.x, dir.z) + rand(-0.9, 0.9), D = rand(600, 1500);
  let x = camera.position.x + Math.sin(a) * D, z = camera.position.z + Math.cos(a) * D; const pts = [], N = 18;
  for (let i = 0; i <= N; i++) { pts.push(new THREE.Vector3(x, 640 * (1 - i / N), z)); x += rand(-26, 26) * (D / 900); z += rand(-26, 26) * (D / 900); }
  boltLines.forEach((l, k) => l.geometry.setFromPoints(pts.map(p => new THREE.Vector3(p.x + (k - 1) * 2.4, p.y, p.z))));
  Sound.thunder(clamp(D / 343 * 0.8, 0.8, 4), 0.7 + Math.random() * 0.5);
}

/* ---------------- Water ---------------- */
function makeProceduralNormals() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), img = g.createImageData(S, S), h = new Float32Array(S * S), W = [];
  for (let i = 0; i < 18; i++) { let kx, ky; do { const a = Math.random() * 6.283, k = 1 + Math.floor(Math.random() * 7); kx = Math.round(Math.cos(a) * k); ky = Math.round(Math.sin(a) * k); } while (!kx && !ky); W.push({ kx, ky, ph: Math.random() * 6.283, a: 1 / Math.hypot(kx, ky) }); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let v = 0; for (const w of W) v += w.a * Math.sin(6.2832 * (w.kx * x + w.ky * y) / S + w.ph); h[y * S + x] = v; }
  const H = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * 3, dy = (H(x, y + 1) - H(x, y - 1)) * 3, l = Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    img.data[i] = (-dx / l * .5 + .5) * 255; img.data[i + 1] = (-dy / l * .5 + .5) * 255; img.data[i + 2] = (1 / l * .5 + .5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function loadNormals() {
  return new Promise(res => new THREE.TextureLoader().load(NORMALS_URL, t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; res(t); }, undefined, () => res(makeProceduralNormals())));
}
let water;
loadNormals().then(tex => {
  water = new Water(new THREE.PlaneGeometry(20000, 20000), {
    textureWidth: LOW ? 256 : 512, textureHeight: LOW ? 256 : 512, waterNormals: tex,
    sunDirection: sunDay.clone().normalize(), sunColor: 0xfff0d8, waterColor: 0x00202b,
    distortionScale: 3.4, fog: false
  });
  water.material.uniforms.size.value = 1.4;
  water.rotation.x = -Math.PI / 2;
  scene.add(water);
});

/* ================================================================
   BOAT  (procedural photoreal motor yacht – replaced by your GLB when it loads)
   ================================================================ */
const boat = new THREE.Group(), boatModel = new THREE.Group(), rig = new THREE.Group();
boat.add(boatModel, rig); scene.add(boat);
boat.rotation.order = 'YXZ';
let boatRadius = 2.0, boatWidth = 3.3, deckY = 0.98, boatBob = 0;

const gelMat = new THREE.MeshPhysicalMaterial({ color: 0xf3f4f5, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
const hullMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe8ecef, metalness: 1, roughness: 0.1 });
const darkMat = new THREE.MeshPhysicalMaterial({ color: 0x23272d, roughness: 0.4, metalness: 0.6, clearcoat: 0.6 });
const leatherMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc4, roughness: 0.6 });
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1b26, roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.82, clearcoat: 1, emissive: 0xffc070, emissiveIntensity: 0 });
const teakTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#b8895a'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 16; i++) { g.fillStyle = `rgba(${70 + Math.random() * 30},${40 + Math.random() * 20},20,${0.08 + Math.random() * 0.1})`; g.fillRect(0, i * 16, 256, 16); }
  g.strokeStyle = 'rgba(40,22,10,.75)'; g.lineWidth = 1.5; for (let i = 0; i <= 16; i++) { g.beginPath(); g.moveTo(0, i * 16); g.lineTo(256, i * 16); g.stroke(); }
  g.strokeStyle = 'rgba(60,35,15,.18)'; for (let i = 0; i < 160; i++) { const y = Math.random() * 256; g.beginPath(); g.moveTo(0, y); g.lineTo(256, y + rand(-2, 2)); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.35, 0.35); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
})();
const teakMat = new THREE.MeshStandardMaterial({ map: teakTex, roughness: 0.65, side: THREE.DoubleSide });

let flagGeo, flagBase;
function buildBoat() {
  const g = new THREE.Group(), HB = 1.6, HL = 9, HP = 2.6, DECK = 0.98;
  const topY = t => 1.05 + 0.5 * Math.pow(t, 2.5), keelY = t => -0.5 + 0.95 * Math.pow(t, 2.4);
  const halfB = t => HB * (0.9 + 0.1 * Math.min(1, t / 0.25)) * (t < 0.5 ? 1 : Math.pow(Math.cos((t - 0.5) / 0.5 * Math.PI / 2), 0.7));
  const sm = THREE.MathUtils.smoothstep;
  // hull loft
  { const ST = 48, SC = 22, pos = [], col = [], idx = [], white = [0.94, 0.95, 0.96], navy = [0.07, 0.14, 0.28], red = [0.5, 0.07, 0.06];
    const colAt = y => { const k1 = sm(y, -0.02, 0.06), k2 = sm(y, 0.1, 0.2); return [0, 1, 2].map(i => lerp(lerp(red[i], navy[i], k1), white[i], k2)); };
    for (let i = 0; i <= ST; i++) { const t = i / ST, z = -HL / 2 + HL * t, b = halfB(t), ty = topY(t), ky = keelY(t);
      for (let j = 0; j <= SC; j++) { const u = (j / SC) * 2 - 1, y = ty - (ty - ky) * (1 - Math.pow(Math.abs(u), HP)); pos.push(b * u, y, z); col.push(...colAt(y)); } }
    for (let i = 0; i < ST; i++) for (let j = 0; j < SC; j++) { const a = i * (SC + 1) + j; idx.push(a, a + SC + 1, a + 1, a + 1, a + SC + 1, a + SC + 2); }
    // transom (duplicated verts so normals stay flat)
    const c0 = pos.length / 3; { const t = 0, ty = topY(t), ky = keelY(t), z = -HL / 2;
      for (let j = 0; j <= SC; j++) { const u = (j / SC) * 2 - 1, y = ty - (ty - ky) * (1 - Math.pow(Math.abs(u), HP)); pos.push(halfB(t) * u, y, z); col.push(...white); }
      pos.push(0, (ty + ky) / 2 + 0.2, z); col.push(...white);
      for (let j = 0; j < SC; j++) idx.push(c0 + SC + 1, c0 + j, c0 + j + 1); }
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); hg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); hg.setIndex(idx); hg.computeVertexNormals();
    g.add(new THREE.Mesh(hg, hullMat)); }
  // deck
  { const dh = t => { const ty = topY(t), ky = keelY(t); return halfB(t) * Math.pow(clamp(1 - (ty - DECK) / (ty - ky), 0, 1), 1 / HP) * 0.97; };
    const sh = new THREE.Shape(), N = 40;
    for (let i = 0; i <= N; i++) { const t = i / N, p = [dh(t), -(-HL / 2 + HL * t)]; i ? sh.lineTo(...p) : sh.moveTo(...p); }
    for (let i = N; i >= 0; i--) { const t = i / N; sh.lineTo(-dh(t), -(-HL / 2 + HL * t)); }
    const dg = new THREE.ShapeGeometry(sh); dg.rotateX(-Math.PI / 2); const m = new THREE.Mesh(dg, teakMat); m.position.y = DECK; g.add(m); }
  // cabin + windows + roof
  const cabin = new THREE.Mesh(new RoundedBoxGeometry(2.2, 1.0, 2.8, 4, 0.16), gelMat); cabin.position.set(0, DECK + 0.5, -0.6); g.add(cabin);
  const band = new THREE.Mesh(new RoundedBoxGeometry(2.24, 0.4, 2.3, 3, 0.05), glassMat); band.position.set(0, 1.62, -0.7); g.add(band);
  const ws = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.72, 0.05), glassMat); ws.position.set(0, 1.72, 0.8); ws.rotation.x = -0.45; g.add(ws);
  const roof = new THREE.Mesh(new RoundedBoxGeometry(2.4, 0.14, 3.1, 3, 0.06), gelMat); roof.position.set(0, 2.08, -0.55); g.add(roof);
  // mast, radar, flag
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.6, 10), chromeMat); mast.position.set(0, 2.9, -0.9); g.add(mast);
  const radar = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.07, 0.14, 2, 0.02), darkMat); radar.position.set(0, 3.45, -0.9); g.add(radar);
  const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.2, 8), chromeMat); staff.position.set(0, 1.55, -4.3); g.add(staff);
  flagGeo = new THREE.PlaneGeometry(0.6, 0.36, 10, 4); flagGeo.translate(0.3, 0, 0); flagBase = flagGeo.attributes.position.array.slice();
  const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: 0xb3141b, side: THREE.DoubleSide, roughness: 0.8 })); flag.position.set(0.02, 1.95, -4.3); g.add(flag);
  // seating
  const bench = new THREE.Mesh(new RoundedBoxGeometry(2.1, 0.3, 0.7, 3, 0.08), leatherMat); bench.position.set(0, DECK + 0.3, -3.1); g.add(bench);
  const back = new THREE.Mesh(new RoundedBoxGeometry(2.1, 0.5, 0.14, 3, 0.05), leatherMat); back.position.set(0, DECK + 0.65, -3.45); g.add(back);
  // bow rail
  { const rp = [], R = 0.42; for (let i = 0; i <= 16; i++) { const t = 0.42 + 0.56 * i / 16; rp.push(new THREE.Vector3(-halfB(t) * 0.96, topY(t) + R, -HL / 2 + HL * t)); }
    for (let i = 16; i >= 0; i--) { const t = 0.42 + 0.56 * i / 16; rp.push(new THREE.Vector3(halfB(t) * 0.96, topY(t) + R, -HL / 2 + HL * t)); }
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rp), 96, 0.025, 8), chromeMat));
    for (let i = 0; i <= 16; i += 4) for (const s of [-1, 1]) { const t = 0.42 + 0.56 * i / 16, ty = topY(t), p = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, R, 6), chromeMat); p.position.set(s * halfB(t) * 0.96, ty + R / 2, -HL / 2 + HL * t); g.add(p); } }
  // outboards
  for (const sx of [-0.65, 0.65]) {
    const cowl = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.78, 0.56, 3, 0.1), darkMat); cowl.position.set(sx, 1.0, -4.8); g.add(cowl);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1.0, 10), darkMat); leg.position.set(sx, 0.1, -4.82); g.add(leg);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.04, 0.5), darkMat); fin.position.set(sx, -0.3, -4.85); g.add(fin);
  }
  g.traverse(o => { if (o.isMesh) o.frustumCulled = true; });
  return g;
}

/* nav lights + headlight rig */
const navPort = glow(0xff2a1a, 1.5, rig), navStbd = glow(0x2aff6a, 1.5, rig), navMast = glow(0xffffff, 2.0, rig), navStern = glow(0xffffff, 1.3, rig);
const deckLight = new THREE.PointLight(0xffc880, 0, 26, 1.6); rig.add(deckLight);
const head = new THREE.SpotLight(0xfff0d0, 0, 140, 0.45, 0.6, 1.5); rig.add(head, head.target);
const beam = (() => {
  const geo = new THREE.CylinderGeometry(7, 0.15, 55, 24, 1, true), p = geo.attributes.position, c = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) { const a = p.getY(i) > 0 ? 0 : 0.8; c.set([1, 0.95, 0.8, a], i * 4); }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 4)); geo.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  m.frustumCulled = false; rig.add(m); return m;
})();
// foam apron around the hull
const apronMat = new THREE.MeshBasicMaterial({ map: (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 20, 128, 128, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.35})`; const a = rand(0, 6.283), r = rand(40, 120); g.beginPath(); g.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, rand(1, 4), 0, 6.283); g.fill(); }
  return new THREE.CanvasTexture(c); })(), transparent: true, depthWrite: false, opacity: 0.3, fog: false });
const apron = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), apronMat); apron.position.y = 0.1; scene.add(apron);

function layoutRig() {
  const bz = BOAT_LENGTH * 0.5 - 0.4, w = boatWidth * 0.5;
  navPort.position.set(-w * 0.8, deckY + 0.6, bz - 1.6); navStbd.position.set(w * 0.8, deckY + 0.6, bz - 1.6);
  navMast.position.set(0, deckY + 2.65, -0.9); navStern.position.set(0, deckY + 0.9, -BOAT_LENGTH * 0.5 + 0.2);
  deckLight.position.set(0, deckY + 2.5, -0.3);
  head.position.set(0, deckY + 0.8, bz); head.target.position.set(0, 0, bz + 30);
  beam.position.set(0, deckY + 0.8, bz + 27.5);
  apron.scale.set(boatWidth * 2.0, 1, BOAT_LENGTH * 1.45);
}
function fitModel(obj, procedural = false) {
  boatModel.clear(); boatModel.add(obj);
  if (procedural) { boatWidth = 3.3; boatRadius = 2.0; deckY = 0.98; layoutRig(); return; }
  obj.rotation.y = rad(BOAT_YAW_DEG);
  let box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
  const k = BOAT_LENGTH / Math.max(size.x, size.z); obj.scale.multiplyScalar(k);
  box.setFromObject(obj); size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
  obj.position.x -= c.x; obj.position.z -= c.z;
  obj.position.y -= box.min.y; obj.position.y += -size.y * 0.22 + BOAT_Y_OFFSET;
  boatWidth = Math.min(size.x, size.z); boatRadius = clamp(boatWidth * 0.5 + 0.3, 1.4, 4);
  deckY = clamp(size.y * 0.3, 0.8, 3);
  obj.traverse(o => { if (o.isMesh && o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.envMapIntensity = 1.3; }); });
  layoutRig();
}
fitModel(buildBoat(), true);
{
  const loader = new GLTFLoader(), draco = new DRACOLoader(); draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
  loader.setDRACOLoader(draco); loader.setMeshoptDecoder(MeshoptDecoder);
  loader.load(BOAT_MODEL_PATH, gltf => { fitModel(gltf.scene); toast('✅ Boat model loaded: ' + BOAT_MODEL_PATH, 2500); }, undefined,
    err => { console.warn('GLB load failed', err); });
}

/* ================================================================
   ROCKS, ICE MOUNTAINS, ICE CHUNKS, BUOYS
   ================================================================ */
function makeRockGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position, col = new Float32Array(p.count * 3);
  const s = [rand(0, 9), rand(0, 9), rand(0, 9), rand(0, 9)], base = rand(0.38, 0.55);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + 0.28 * Math.sin(2.9 * x + s[0]) * Math.sin(2.4 * y + s[1]) + 0.18 * Math.sin(5.1 * z + s[2]) * Math.cos(4.3 * x + s[3]) + 0.07 * Math.sin(11 * x + 7 * y + 9 * z);
    x *= d; y *= d * 0.8; z *= d; p.setXYZ(i, x, y, z);
    const shade = base * (y < -0.1 ? 0.55 : 1) * rand(0.92, 1.08), tint = Math.sin(x * 3 + z * 2) * 0.03;
    col[i * 3] = shade + 0.02 + tint; col[i * 3 + 1] = shade + tint * 0.5; col[i * 3 + 2] = shade - 0.02;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
function mkNoise(f0, f1) {
  const P = Array.from({ length: 6 }, () => ({ a: [0, 0, 0].map(() => (Math.random() < 0.5 ? -1 : 1) * rand(f0, f1)), ph: rand(0, 6.28) }));
  return (x, y, z) => { let v = 0; for (const p of P) v += Math.sin(p.a[0] * x + p.a[1] * y + p.a[2] * z + p.ph); return v / P.length; };
}
function makeIceGeometry(detail, peak) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, col = new Float32Array(p.count * 3);
  const n1 = mkNoise(1.2, 3.2), n2 = mkNoise(3.5, 8), n3 = mkNoise(9, 16);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let rid = 1 - Math.min(1, Math.abs(n1(x, y, z)) * 2.4); rid *= rid;
    const crag = n2(x, y, z) * 0.07 + n3(x, y, z) * 0.025, up = Math.max(y, 0);
    const rd = (1 - 0.45 * peak * up) * (1 + 0.28 * rid + crag);
    const hh = y > 0 ? y * (1 + peak * 1.3 * rid * up + crag * 0.5) : y * 0.55;
    p.setXYZ(i, x * rd, hh, z * rd);
    const k = THREE.MathUtils.smoothstep(hh, -0.05, 0.45), dark = 1 - 0.18 * rid + n2(x, y, z) * 0.05;
    col[i * 3] = (0.42 + 0.53 * k) * dark; col[i * 3 + 1] = (0.76 + 0.22 * k) * dark; col[i * 3 + 2] = Math.min(1, (0.95 + 0.05 * k) * (dark + 0.1));
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
const rockGeos = Array.from({ length: 6 }, makeRockGeometry);
const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0, flatShading: true });
const iceMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.16, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.15, flatShading: true, envMapIntensity: 1.4, emissive: 0x1a6a9a, emissiveIntensity: 0.1 });
const mtnGeos = Array.from({ length: 4 }, () => makeIceGeometry(LOW ? 9 : 12, 1));
const chunkGeos = Array.from({ length: 4 }, () => makeIceGeometry(2, 0.35));
const foamTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(0.72, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
const foamGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
const foamMat = new THREE.MeshBasicMaterial({ map: foamTex, transparent: true, depthWrite: false, opacity: 0.7, fog: false });

const obstacles = [], buoys = [];
function addFoam(grp, size) { const foam = new THREE.Mesh(foamGeo, foamMat); foam.scale.setScalar(size); foam.position.y = 0.12; foam.userData.s = size; grp.add(foam); return foam; }
for (let i = 0; i < ROCK_COUNT; i++) {          // rocks
  const grp = new THREE.Group(), m = new THREE.Mesh(rockGeos[i % rockGeos.length], rockMat);
  const sx = 1.8 + Math.pow(Math.random(), 2.2) * 9, sy = sx * rand(0.55, 1.1), sz = sx * rand(0.8, 1.2);
  m.scale.set(sx, sy, sz); m.rotation.y = rand(0, 6.28); m.position.y = sy * 0.12; grp.add(m);
  const foam = addFoam(grp, Math.max(sx, sz) * 1.5);
  grp.userData = { kind: 'rock', climb: true, far: 560, r: Math.max(sx, sz) * 0.82, rr: Math.max(sx, sz) * 0.95, h: sy * 0.85, foam };
  scene.add(grp); obstacles.push(grp);
}
for (let i = 0; i < CHUNK_COUNT; i++) {         // floating ice chunks
  const grp = new THREE.Group(), m = new THREE.Mesh(chunkGeos[i % chunkGeos.length], iceMat);
  const sx = rand(2.5, 9), sy = sx * rand(0.6, 1.1), sz = sx * rand(0.8, 1.2);
  m.scale.set(sx, sy, sz); m.rotation.y = rand(0, 6.28); m.position.y = sy * 0.05; grp.add(m);
  const foam = addFoam(grp, Math.max(sx, sz) * 1.5);
  grp.userData = { kind: 'chunk', climb: true, far: 560, r: Math.max(sx, sz) * 0.85, rr: Math.max(sx, sz) * 1.0, h: sy * 0.9, foam };
  scene.add(grp); obstacles.push(grp);
}
for (let i = 0; i < MTN_COUNT; i++) {           // huge ice mountains
  const grp = new THREE.Group(), m = new THREE.Mesh(mtnGeos[i % mtnGeos.length], iceMat);
  const R = rand(32, 80), H = R * rand(0.9, 1.7), sz = R * rand(0.8, 1.1);
  m.scale.set(R, H / 1.6, sz); m.rotation.y = rand(0, 6.28); grp.add(m);
  const foam = addFoam(grp, Math.max(R, sz) * 2.7);
  grp.userData = { kind: 'ice', climb: false, far: 1500, r: Math.max(R, sz) * 0.92, appear: 1, foam };
  scene.add(grp); obstacles.push(grp);
}
const buoyMatR = new THREE.MeshStandardMaterial({ color: 0xd8281c, roughness: 0.45 }), buoyMatW = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.5 });
const lampMat = new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffa500, emissiveIntensity: 2 });
for (let i = 0; i < BUOY_COUNT; i++) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.85, 1.5, 16), buoyMatR); body.position.y = 0.3; g.add(body);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.7, 0.35, 16), buoyMatW); band.position.y = 0.4; g.add(band);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 8), buoyMatW); mast.position.y = 1.7; g.add(mast);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), lampMat); lamp.position.y = 2.6; g.add(lamp);
  const gl = glow(0xffb347, 5); gl.position.y = 2.6; g.add(gl);
  g.userData = { r: 3.6, phase: rand(0, 6.28), glow: gl }; scene.add(g); buoys.push(g);
}

/* ================================================================
   PARTICLES (wake, spray, smoke, rain splashes)
   ================================================================ */
const PN = LOW ? 900 : 1500, pPos = new Float32Array(PN * 3), pAlpha = new Float32Array(PN), pSize = new Float32Array(PN), pTint = new Float32Array(PN);
const pVel = new Float32Array(PN * 3), pAge = new Float32Array(PN).fill(99), pLife = new Float32Array(PN).fill(1);
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pGeo.setAttribute('aAlpha', new THREE.BufferAttribute(pAlpha, 1)); pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1)); pGeo.setAttribute('aTint', new THREE.BufferAttribute(pTint, 1));
const pSoft = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const pMat = new THREE.ShaderMaterial({
  uniforms: { map: { value: pSoft }, uLight: { value: 1 } }, transparent: true, depthWrite: false,
  vertexShader: 'attribute float aAlpha; attribute float aSize; attribute float aTint; varying float vA; varying float vT; void main(){ vA=aAlpha; vT=aTint; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=aSize*(400.0/-mv.z); gl_Position=projectionMatrix*mv; }',
  fragmentShader: 'uniform sampler2D map; uniform float uLight; varying float vA; varying float vT; void main(){ vec4 t=texture2D(map,gl_PointCoord); gl_FragColor=vec4(vec3(vT*uLight),t.a*vA); }'
});
const particles = new THREE.Points(pGeo, pMat); particles.frustumCulled = false; scene.add(particles);
let pIdx = 0;
function spawnP(x, y, z, vx, vy, vz, size, life, tint = 1) {
  const i = pIdx++ % PN; pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z; pVel[i * 3] = vx; pVel[i * 3 + 1] = vy; pVel[i * 3 + 2] = vz; pSize[i] = size; pAge[i] = 0; pLife[i] = life; pTint[i] = tint;
}
function updateParticles(dt) {
  for (let i = 0; i < PN; i++) {
    if (pAge[i] >= pLife[i]) { pAlpha[i] = 0; continue; }
    pAge[i] += dt; const t = pAge[i] / pLife[i];
    pVel[i * 3 + 1] -= 9 * dt;
    pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    if (pPos[i * 3 + 1] < 0.12) { pPos[i * 3 + 1] = 0.12; pVel[i * 3 + 1] = 0; pVel[i * 3] *= 0.92; pVel[i * 3 + 2] *= 0.92; }
    pAlpha[i] = (1 - t) * 0.55; pSize[i] += dt * 1.2;
  }
  pGeo.attributes.position.needsUpdate = pGeo.attributes.aAlpha.needsUpdate = pGeo.attributes.aSize.needsUpdate = pGeo.attributes.aTint.needsUpdate = true;
}

/* ================================================================
   GAME STATE + INPUT
   ================================================================ */
const keys = { up: false, down: false, left: false, right: false };
const touchK = { up: false, down: false, left: false, right: false };
const held = new Set(), stick = { x: 0, y: 0, id: null };
const S = { x: 0, z: 0, heading: 0, speed: 0, steer: 0, health: 100, dist: 0, buoys: 0, over: false, running: false, invul: 0, shake: 0, sink: 0, mode: 'drive', best: 0 };
try { S.best = +(localStorage.getItem('seaBest') || 0); } catch (e) {}
const P = { x: 0, z: 0, yaw: 0, pitch: 0, eye: 2.5, gh: 0, stride: 0, tether: false };
let camHeading = 0, t = 0, spawnAcc = 0, smokeAcc = 0, rainAcc = 0, camSnap = 0, creakT = 6;
const camPos = new THREE.Vector3(0, 8, -18), tmp = new THREE.Vector3();

function placeAhead(o, minD, maxD, spread) {
  const a = S.heading + rand(-spread, spread), d = rand(minD, maxD);
  o.position.x = S.x + Math.sin(a) * d; o.position.z = S.z + Math.cos(a) * d;
}
function setMode(m) {
  S.mode = m; document.body.classList.toggle('walk', m === 'walk'); document.body.classList.toggle('drive', m === 'drive');
  $('act').textContent = m === 'drive' ? (IS_TOUCH ? '🚶 Get off' : '🚶 Get off  [E]') : (IS_TOUCH ? '⚓ Board boat' : '⚓ Board boat  [E]');
  if (m === 'drive') $('act').classList.remove('ready');
}
function resetGame() {
  Object.assign(S, { x: 0, z: 0, heading: 0, speed: 0, steer: 0, health: 100, dist: 0, buoys: 0, over: false, invul: 0, shake: 0, sink: 0 });
  camHeading = 0; boat.position.set(0, 0, 0);
  obstacles.forEach(o => {
    const u = o.userData, a = rand(0, 6.283), d = u.kind === 'ice' ? rand(280, 1200) : rand(90, 520);
    o.position.set(Math.sin(a) * d, 0, Math.cos(a) * d);
    if (u.kind === 'ice') { u.appear = 1; o.scale.y = 1; }
    else if (Math.abs(o.position.x) < u.r + 8 && o.position.z > -20 && o.position.z < 140) o.position.x += (o.position.x >= 0 ? 1 : -1) * (u.r + 14);
  });
  const mt = obstacles.filter(o => o.userData.kind === 'ice');           // keep mountains from overlapping each other
  for (let i = 0; i < mt.length; i++) for (let j = i + 1; j < mt.length; j++) {
    const dx = mt[j].position.x - mt[i].position.x, dz = mt[j].position.z - mt[i].position.z, d = Math.hypot(dx, dz) || 1, min = (mt[i].userData.r + mt[j].userData.r) * 1.1;
    if (d < min) { mt[j].position.x += dx / d * (min - d); mt[j].position.z += dz / d * (min - d); }
  }
  buoys.forEach(b => { const a = rand(0, 6.283), d = rand(60, 480); b.position.set(Math.sin(a) * d, 0, Math.cos(a) * d); });
  document.body.classList.remove('over'); $('over').classList.add('hidden'); setMode('drive');
}
resetGame();

/* keyboard */
const dirKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
addEventListener('keydown', e => {
  if (dirKeys.has(e.code)) e.preventDefault();
  held.add(e.code);
  if (e.repeat) return;
  if (e.code === 'KeyR' && S.running) resetGame();
  else if (e.code === 'KeyM') Sound.toggle();
  else if (e.code === 'KeyE' || e.code === 'KeyF') toggleAct();
  else if (e.code === 'Digit1') setNight(false);
  else if (e.code === 'Digit2') setNight(true);
  else if (e.code === 'Digit3') toggleRain();
  else if (e.code === 'Enter' && !S.running) startGame();
});
addEventListener('keyup', e => { held.delete(e.code); if (dirKeys.has(e.code)) e.preventDefault(); });
addEventListener('blur', () => { held.clear(); Object.keys(touchK).forEach(k => touchK[k] = false); });
addEventListener('contextmenu', e => e.preventDefault());
function readKeys() {
  keys.up = held.has('ArrowUp') || held.has('KeyW') || touchK.up; keys.down = held.has('ArrowDown') || held.has('KeyS') || touchK.down;
  keys.left = held.has('ArrowLeft') || held.has('KeyA') || touchK.left; keys.right = held.has('ArrowRight') || held.has('KeyD') || touchK.right;
}
/* touch pad buttons */
document.querySelectorAll('.pbtn').forEach(b => {
  const k = b.dataset.k;
  b.addEventListener('pointerdown', e => { e.preventDefault(); touchK[k] = true; b.classList.add('on'); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => { touchK[k] = false; b.classList.remove('on'); }));
});
/* joystick */
{
  const sz = $('stick'), knob = $('knob');
  const upd = e => { const r = sz.getBoundingClientRect(); let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2); const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    stick.x = dx; stick.y = dy; knob.style.transform = `translate(calc(-50% + ${dx * r.width * 0.3}px), calc(-50% + ${dy * r.height * 0.3}px))`; };
  sz.addEventListener('pointerdown', e => { e.preventDefault(); stick.id = e.pointerId; sz.setPointerCapture(e.pointerId); upd(e); });
  sz.addEventListener('pointermove', e => { if (e.pointerId === stick.id) upd(e); });
  ['pointerup', 'pointercancel'].forEach(ev => sz.addEventListener(ev, e => { if (e.pointerId === stick.id) { stick.id = null; stick.x = stick.y = 0; knob.style.transform = 'translate(-50%,-50%)'; } }));
}
/* look (mouse drag / pointer-lock / touch drag) */
{
  const cv = renderer.domElement, look = { id: null, x: 0, y: 0 };
  cv.addEventListener('pointerdown', e => {
    if (S.mode !== 'walk' || !S.running) return;
    if (e.pointerType === 'mouse' && !document.pointerLockElement) { try { const r = cv.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (err) {} }
    look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; try { cv.setPointerCapture(e.pointerId); } catch (err) {}
  });
  cv.addEventListener('pointermove', e => {
    if (S.mode !== 'walk') return; let dx, dy;
    if (document.pointerLockElement) { dx = e.movementX; dy = e.movementY; }
    else if (e.pointerId === look.id) { dx = e.clientX - look.x; dy = e.clientY - look.y; look.x = e.clientX; look.y = e.clientY; }
    else return;
    const k = e.pointerType === 'touch' ? 0.0055 : 0.0035;
    P.yaw -= dx * k; P.pitch = clamp(P.pitch - dy * k, -1.25, 1.25);
  });
  ['pointerup', 'pointercancel'].forEach(ev => cv.addEventListener(ev, e => { if (e.pointerId === look.id) look.id = null; }));
}
function startGame() { Sound.start(); S.running = true; document.body.classList.add('playing'); $('start').classList.add('hidden'); }
$('startBtn').onclick = startGame;
$('restartBtn').onclick = resetGame;
$('act').onclick = () => toggleAct();

/* environment buttons */
function syncEnvBtns() { $('bDay').classList.toggle('on', !ENV.tNight); $('bNight').classList.toggle('on', !!ENV.tNight); $('bRain').classList.toggle('on', !!ENV.tRain); }
function setNight(v) { ENV.tNight = v ? 1 : 0; ENV.dirty = true; syncEnvBtns(); toast(v ? '🌙 Night mode' : '☀️ Day mode', 1500); }
function toggleRain() { ENV.tRain = ENV.tRain ? 0 : 1; ENV.dirty = true; L.next = 2; syncEnvBtns(); toast(ENV.tRain ? '🌧️ Rain mode – thunder & lightning!' : '🌤️ Rain stopped', 1800); }
$('bDay').onclick = () => setNight(false); $('bNight').onclick = () => setNight(true); $('bRain').onclick = toggleRain; $('bSound').onclick = () => Sound.toggle();
$('bFull').onclick = () => { try { const d = document.documentElement; if (!document.fullscreenElement) (d.requestFullscreen || d.webkitRequestFullscreen).call(d); else (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (e) {} };

/* ---------------- get off / board ---------------- */
function groundH(x, z) {
  let h = 0, kind = 'water';
  const dx = x - S.x, dz = z - S.z, c = Math.cos(S.heading), s = Math.sin(S.heading), lx = dx * c - dz * s, lz = dx * s + dz * c;
  if (Math.abs(lx) < boatWidth * 0.4 && Math.abs(lz) < BOAT_LENGTH * 0.42) { h = deckY + boatBob; kind = 'deck'; }
  for (const o of obstacles) {
    const u = o.userData; if (!u.climb) continue;
    const ddx = x - o.position.x, ddz = z - o.position.z, d2 = ddx * ddx + ddz * ddz, r2 = u.rr * u.rr; if (d2 > r2) continue;
    const hh = u.h * (1 - d2 / r2); if (hh > h) { h = hh; kind = 'rock'; }
  }
  return { h, kind };
}
function toggleAct() {
  if (!S.running || S.over) return;
  if (S.mode === 'drive') {
    if (Math.abs(S.speed) > 5) { toast('⚓ Stop The Boat (↓ brake), Then get out door'); return; }
    P.x = S.x - Math.sin(S.heading) * 0.8; P.z = S.z - Math.cos(S.heading) * 0.8; P.yaw = S.heading; P.pitch = -0.12; P.gh = deckY; P.eye = camPos.y; P.stride = 0; P.tether = false;
    camSnap = 1.2; setMode('walk'); toast(IS_TOUCH ? '🚶 Joystick = Walk, screen one drag = Look' : '🚶 WASD = Walk, mouse drag = Look, Shift = Run', 5000);
  } else {
    if (Math.hypot(P.x - S.x, P.z - S.z) > BOARD_DIST) { toast('🚤 Boat one to get out'); return; }
    S.speed = 0; camSnap = 1.2; setMode('drive'); toast('⚓ Boat one to board', 1500);
  }
}

/* ================================================================
   ENVIRONMENT UPDATE (day / night / rain blending)
   ================================================================ */
const C = h => new THREE.Color(h);
const col = { fogD: C(0xb4c0c8), fogN: C(0x070b12), fogRD: C(0x6c767d), fogRN: C(0x040608), hSkyD: C(0x9fc4ff), hSkyN: C(0x2a3f6a), hSkyR: C(0x8795a3), hGD: C(0x203040), hGN: C(0x070a10),
  waterD: C(0x00202b), waterN: C(0x020b13), waterRD: C(0x16303a), waterRN: C(0x02080c), sunD: C(0xffe2b8), sunSet: C(0xff9a5a), glintD: C(0xfff0d8), glintN: C(0xaac4ff),
  cloudD: new THREE.Color(1.9, 1.9, 1.95), cloudN: new THREE.Color(0.06, 0.08, 0.14), cloudRD: new THREE.Color(0.62, 0.65, 0.7), cloudRN: new THREE.Color(0.025, 0.03, 0.04) };
const tc = new THREE.Color(), tc2 = new THREE.Color();
function updateEnv(dt) {
  const mv = (a, b, r) => a + clamp(b - a, -r * dt, r * dt);
  ENV.night = mv(ENV.night, ENV.tNight, 0.38); ENV.rain = mv(ENV.rain, ENV.tRain, 0.5);
  const n = ENV.night, r = ENV.rain, dark = clamp(n + r * 0.45, 0, 1);
  ENV.light = lerp(1, 0.2, n) * lerp(1, 0.6, r);
  // lightning
  if (ENV.rain > 0.7) { L.next -= dt; if (L.next <= 0 && !L.active) strike(); }
  if (L.active) { L.t += dt; const q = L.t; L.v = q < 0.07 ? 1 : q < 0.13 ? 0.12 : q < 0.21 ? 0.85 : Math.max(0, 0.5 * Math.exp(-(q - 0.21) * 7)); boltGroup.visible = q < 0.26; if (q > 1.3) { L.active = false; L.v = 0; } } else { L.v = 0; boltGroup.visible = false; }
  const fl = L.v; $('bolt').style.opacity = (fl * 0.45).toFixed(3);
  // sky
  su.sunPosition.value.setFromSphericalCoords(1, rad(90 - lerp(12, -13, n)), rad(150));
  su.turbidity.value = lerp(lerp(6, 2, n), 18, r); su.rayleigh.value = lerp(lerp(1.6, 0.25, n), 0.5, r);
  su.mieCoefficient.value = lerp(0.004, 0.012, r); su.mieDirectionalG.value = lerp(0.86, 0.7, r);
  renderer.toneMappingExposure = lerp(0.55, 0.62, n) * lerp(1, 0.78, r) + fl * 0.8;
  // fog
  tc.copy(col.fogD).lerp(col.fogN, n); tc2.copy(col.fogRD).lerp(col.fogRN, n); tc.lerp(tc2, r); tc.addScalar(fl * 0.25);
  scene.fog.color.copy(tc); scene.fog.density = lerp(lerp(0.00055, 0.0007, n), 0.0015, r);
  // lights
  const set = Math.sin(Math.PI * n);
  sunLight.color.copy(col.sunD).lerp(col.sunSet, clamp(set * 1.4, 0, 1)); sunLight.intensity = 2.4 * (1 - n) * (1 - 0.8 * r);
  moonLight.intensity = 1.8 * n * (1 - 0.7 * r) + fl * 1.2;
  hemi.intensity = lerp(0.5, 0.3, n) + r * 0.2 + fl * 3;
  hemi.color.copy(col.hSkyD).lerp(col.hSkyN, n).lerp(col.hSkyR, r * (1 - n * 0.8)); hemi.groundColor.copy(col.hGD).lerp(col.hGN, n);
  // water
  if (water) {
    const u = water.material.uniforms;
    u.waterColor.value.copy(col.waterD).lerp(col.waterN, n); tc2.copy(col.waterRD).lerp(col.waterRN, n); u.waterColor.value.lerp(tc2, r);
    u.sunDirection.value.lerpVectors(sunDay, moonVec, n).normalize();
    u.sunColor.value.copy(col.glintD).lerp(col.glintN, n).multiplyScalar(lerp(1, 0.25, r));
    u.distortionScale.value = lerp(3.4, 6.5, r); u.size.value = lerp(1.4, 1.0, r);
  }
  // clouds, stars, moon
  cloudMat.uniforms.uCover.value = lerp(0.45, 0.97, r); cloudMat.uniforms.uTime.value += dt * lerp(1, 2.2, r); cloudMat.uniforms.uFlash.value = fl;
  tc.copy(col.cloudD).lerp(col.cloudN, n); tc2.copy(col.cloudRD).lerp(col.cloudRN, n); cloudMat.uniforms.uColor.value.copy(tc).lerp(tc2, r);
  clouds.position.set(camera.position.x, 650, camera.position.z);
  stars.position.copy(camera.position); stars.material.opacity = n * n * (1 - r * 0.95);
  moon.position.copy(camera.position).addScaledVector(moonVec, 9000); moon.material.opacity = Math.pow(n, 1.5) * (1 - r * 0.9);
  // rain
  rain.visible = r > 0.01; rain.material.uniforms.uTime.value += dt; rain.material.uniforms.uCenter.value.copy(camera.position);
  rain.material.uniforms.uOpacity.value = r * 0.55; rain.material.uniforms.uTint.value.setScalar(ENV.light * 0.95 + 0.04).multiply(tc2.setRGB(0.82, 0.88, 1));
  // light-dependent things
  foamMat.color.setScalar(ENV.light); apronMat.color.setScalar(ENV.light); pMat.uniforms.uLight.value = ENV.light;
  iceMat.emissiveIntensity = 0.1 + 0.25 * n;
  // boat lights
  glows.forEach(s => { if (s.userData.buoy) return; });
  const nightL = dark;
  [navPort, navStbd, navMast, navStern].forEach(s => s.material.opacity = nightL * 0.9);
  buoys.forEach(b => b.userData.glow.material.opacity = (0.12 + nightL * 0.8) * (0.6 + 0.4 * Math.sin(t * 3 + b.userData.phase)));
  lampMat.emissiveIntensity = 2 + 3 * nightL;
  deckLight.intensity = 20 * nightL; head.intensity = 600 * nightL; beam.material.opacity = 0.4 * nightL;
  glassMat.emissiveIntensity = 1.1 * nightL;
  // regenerate reflections once the transition has settled
  if (ENV.dirty && ENV.night === ENV.tNight && ENV.rain === ENV.tRain) { regenEnv(); ENV.dirty = false; }
}

/* flashlight for walking in the dark */
const torch = new THREE.SpotLight(0xffe8c0, 0, 90, 0.5, 0.5, 1.5);
torch.position.set(0.15, -0.15, 0); torch.target.position.set(0, 0, -8); camera.add(torch, torch.target);

/* ================================================================
   MAIN LOOP
   ================================================================ */
const clock = new THREE.Clock();
function hitFlash() { const f = $('flash'); f.style.transition = 'none'; f.style.opacity = 1; requestAnimationFrame(() => { f.style.transition = 'opacity .7s'; f.style.opacity = 0; }); }

function stepBoat(dt) {
  const fwd = { x: Math.sin(S.heading), z: Math.cos(S.heading) };
  if (!S.running) return fwd;
  if (S.over) { S.speed *= Math.pow(0.4, dt); S.x += fwd.x * S.speed * dt; S.z += fwd.z * S.speed * dt; S.sink = Math.min(S.sink + dt * 0.9, 5); return fwd; }
  if (S.mode === 'drive') {
    if (keys.up) S.speed += 10 * dt * (1 - Math.max(S.speed, 0) / MAX_SPEED);
    if (keys.down) S.speed -= (S.speed > 0 ? 16 : 6) * dt;
    if (!keys.up && !keys.down) S.speed -= S.speed * 0.32 * dt;
    S.speed -= S.speed * 0.05 * dt;
    S.speed = clamp(S.speed, -REV_SPEED, MAX_SPEED);
    const target = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
    S.steer += (target - S.steer) * (1 - Math.exp(-4 * dt));
    const authority = clamp(Math.abs(S.speed) / 6, 0.2, 1) * (S.speed < -0.3 ? -0.7 : 1);
    S.heading += S.steer * 1.15 * authority * dt;
    S.x += fwd.x * S.speed * dt; S.z += fwd.z * S.speed * dt;
    if (S.speed > 0) S.dist += S.speed * dt;
    S.invul = Math.max(0, S.invul - dt);
    for (const o of obstacles) {
      const u = o.userData, dx = S.x - o.position.x, dz = S.z - o.position.z, d = Math.hypot(dx, dz), min = u.r + boatRadius;
      if (d < min) {
        const nx = dx / (d || 1), nz = dz / (d || 1);
        S.x = o.position.x + nx * (min + 0.05); S.z = o.position.z + nz * (min + 0.05);
        if (S.invul <= 0) {
          const power = clamp(Math.abs(S.speed) / MAX_SPEED, 0.15, 1);
          S.health -= 10 + power * 35; S.invul = 0.9; S.shake = 0.5 + power; hitFlash(); Sound.crash(0.4 + power * 0.8);
          for (let i = 0; i < 40; i++) spawnP(S.x + rand(-1, 1), 0.3, S.z + rand(-1, 1), rand(-6, 6), rand(3, 9), rand(-6, 6), rand(1.5, 3), rand(0.8, 1.6));
          if (S.health <= 0) { S.health = 0; S.over = true; document.body.classList.add('over'); showOver(); }
        }
        S.speed = -Math.abs(S.speed) * 0.25;
      }
    }
    for (const b of buoys) {
      const d = Math.hypot(S.x - b.position.x, S.z - b.position.z);
      if (d < b.userData.r + boatRadius * 0.5) { S.buoys++; Sound.collect(); placeAhead(b, 260, 480, 1.2); for (let i = 0; i < 14; i++) spawnP(b.position.x, 0.5, b.position.z, rand(-3, 3), rand(2, 6), rand(-3, 3), 1.2, 1); }
    }
  } else {            // boat is parked while you walk
    S.speed -= S.speed * Math.min(1, 3 * dt); S.steer *= Math.pow(0.1, dt);
    S.x += fwd.x * S.speed * dt; S.z += fwd.z * S.speed * dt;
  }
  return fwd;
}

function tryMove(nx, nz) {
  for (const o of obstacles) { const u = o.userData; if (u.climb) continue; if (Math.hypot(nx - o.position.x, nz - o.position.z) < u.r + 0.8) return null; }
  const g = groundH(nx, nz); if (g.h - P.gh > 0.5) return null; return g;
}
function stepWalk(dt) {
  const turn = (held.has('ArrowLeft') ? 1 : 0) - (held.has('ArrowRight') ? 1 : 0); P.yaw += turn * 1.8 * dt;
  let f = (held.has('KeyW') || held.has('ArrowUp') ? 1 : 0) - (held.has('KeyS') || held.has('ArrowDown') ? 1 : 0) - stick.y;
  let sd = (held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0) + stick.x;
  const len = Math.hypot(f, sd); if (len > 1) { f /= len; sd /= len; }
  const here = groundH(P.x, P.z), swim = here.h < 0.15;
  const run = held.has('ShiftLeft') || held.has('ShiftRight') || Math.hypot(stick.x, stick.y) > 0.92;
  const speed = swim ? 2.8 : run ? 7.2 : 4.4;
  const vx = (Math.sin(P.yaw) * f - Math.cos(P.yaw) * sd) * speed, vz = (Math.cos(P.yaw) * f + Math.sin(P.yaw) * sd) * speed;
  const mx = vx * dt, mz = vz * dt; let moved = 0, g;
  if (mx || mz) {
    if ((g = tryMove(P.x + mx, P.z + mz))) { P.x += mx; P.z += mz; moved = Math.hypot(mx, mz); }
    else if (mx && (g = tryMove(P.x + mx, P.z))) { P.x += mx; moved = Math.abs(mx); }
    else if (mz && (g = tryMove(P.x, P.z + mz))) { P.z += mz; moved = Math.abs(mz); }
  }
  const now = groundH(P.x, P.z); P.gh = now.h;
  if (moved) {
    P.stride += moved;
    if (P.stride > (now.kind === 'water' ? 1.9 : run ? 2.6 : 2.1)) { P.stride = 0; Sound.step(now.kind === 'water' ? 'swim' : now.kind); }
    if (now.kind === 'water' && Math.random() < dt * 25) spawnP(P.x + rand(-0.6, 0.6), 0.12, P.z + rand(-0.6, 0.6), rand(-0.6, 0.6), rand(0.4, 1.2), rand(-0.6, 0.6), rand(0.8, 1.6), rand(0.7, 1.2));
  }
  const d = Math.hypot(P.x - S.x, P.z - S.z);       // invisible tether so you can't swim away from the boat
  if (d > 260) { P.x = S.x + (P.x - S.x) * 260 / d; P.z = S.z + (P.z - S.z) * 260 / d; if (!P.tether) { toast('🌊 Boat one to get out'); P.tether = true; } } else if (d < 230) P.tether = false;
  $('act').classList.toggle('ready', d < BOARD_DIST);
}

function stepWorld(dt, fwd) {
  // recycle far objects (relative to the boat)
  for (const o of obstacles) {
    const u = o.userData, dx = o.position.x - S.x, dz = o.position.z - S.z;
    if (dx * dx + dz * dz > u.far * u.far) {
      if (u.kind === 'ice') { placeAhead(o, u.far * 0.6, u.far * 0.9, 1.2); u.appear = 0; o.scale.y = 0.001; }
      else placeAhead(o, 300, 500, Math.random() < 0.4 ? 0.3 : 1.25);
    }
    if (u.kind === 'ice' && u.appear < 1) { u.appear = Math.min(1, u.appear + dt * 0.45); o.scale.y = u.appear * u.appear * (3 - 2 * u.appear) + 0.001; }
  }
  for (const b of buoys) { const dx = b.position.x - S.x, dz = b.position.z - S.z; if (dx * dx + dz * dz > 560 * 560) placeAhead(b, 280, 500, 1.2); }

  // wake, spray, exhaust
  const sp = Math.abs(S.speed), driving = S.mode === 'drive' && !S.over;
  if (sp > 1.5 && !S.over) {
    spawnAcc += dt * sp * 9; const Lg = BOAT_LENGTH, side = { x: Math.cos(S.heading), z: -Math.sin(S.heading) };
    while (spawnAcc > 1) {
      spawnAcc--; const sgn = Math.random() < 0.5 ? -1 : 1, back = Lg * 0.45;
      spawnP(S.x - fwd.x * back + side.x * sgn * boatWidth * 0.35, 0.15, S.z - fwd.z * back + side.z * sgn * boatWidth * 0.35,
        side.x * sgn * rand(0.5, 2.5) - fwd.x * sp * 0.2, rand(0, 0.8), side.z * sgn * rand(0.5, 2.5) - fwd.z * sp * 0.2, rand(2, 4.5), rand(2.2, 4));
      if (sp > 10 && Math.random() < 0.5) spawnP(S.x + fwd.x * Lg * 0.45 + side.x * sgn * 0.5, 0.3, S.z + fwd.z * Lg * 0.45 + side.z * sgn * 0.5,
          side.x * sgn * rand(1, 3.5), rand(2, 4.5) * (sp / 20), side.z * sgn * rand(1, 3.5), rand(1, 2), rand(0.6, 1.1));
    }
  }
  if (driving && (keys.up || sp > 3)) {
    smokeAcc += dt * (8 + sp * 0.4);
    while (smokeAcc > 1) { smokeAcc--; spawnP(S.x - fwd.x * BOAT_LENGTH * 0.55, deckY + 0.5, S.z - fwd.z * BOAT_LENGTH * 0.55, -fwd.x * 1.2 + rand(-0.3, 0.3), rand(0.6, 1.4), -fwd.z * 1.2 + rand(-0.3, 0.3), rand(0.9, 1.5), rand(1.2, 2.2), 0.3); }
  }
  if (ENV.rain > 0.15) {                             // rain splashes
    rainAcc += dt * ENV.rain * 45;
    while (rainAcc > 1) { rainAcc--; spawnP(camera.position.x + rand(-20, 20), 0.12, camera.position.z + rand(-20, 20), 0, rand(1.2, 2.6), 0, 0.55, 0.35); }
  }
  updateParticles(dt);

  // boat transform
  boatBob = 0.22 * Math.sin(t * 1.3 + S.x * 0.04) + 0.12 * Math.sin(t * 2.1 + S.z * 0.06);
  const pitch = 0.035 * Math.sin(t * 1.1 + S.z * 0.03) - S.speed * 0.0035 * (S.speed > 0 ? 1 : 0.3);
  const roll = -S.steer * sp * 0.007 + 0.03 * Math.sin(t * 1.7 + S.x * 0.05) + (S.over ? 0.5 * (S.sink / 5) : 0);
  boat.position.set(S.x, boatBob - S.sink, S.z);
  boat.rotation.set(pitch + (S.over ? -0.25 * (S.sink / 5) : 0), S.heading, roll);
  apron.position.set(S.x, 0.1, S.z); apron.rotation.y = S.heading; apronMat.opacity = S.over ? 0 : clamp(0.14 + sp / 22, 0, 0.7);
  if (flagGeo) { const a = flagGeo.attributes.position; for (let i = 0; i < a.count; i++) { const x = flagBase[i * 3]; a.setZ(i, Math.sin(t * 7 + x * 12) * 0.07 * x * 2); } a.needsUpdate = true; }

  // foam rings & buoys
  for (const o of obstacles) { const f = o.userData.foam, k = 1 + 0.06 * Math.sin(t * 1.5 + o.position.x); f.scale.setScalar(f.userData.s * k); }
  for (const b of buoys) { b.position.y = 0.15 + Math.sin(t * 2 + b.userData.phase) * 0.18; b.rotation.z = Math.sin(t * 1.4 + b.userData.phase) * 0.1; b.rotation.x = Math.cos(t * 1.1 + b.userData.phase) * 0.08; }

  // ice creaking when close to a mountain
  creakT -= dt;
  if (creakT <= 0) {
    creakT = rand(5, 12); const fx = S.mode === 'walk' ? P : S;
    if (obstacles.some(o => o.userData.kind === 'ice' && Math.hypot(o.position.x - fx.x, o.position.z - fx.z) < o.userData.r + 220)) Sound.creak(0.05 + 0.05 * Math.random());
  }
}

function updateCamera(dt) {
  const walking = S.mode === 'walk', sp = Math.abs(S.speed);
  if (water) { const fx = walking ? P : S; water.position.x = fx.x; water.position.z = fx.z; water.material.uniforms.time.value += dt * lerp(0.8, 1.5, ENV.rain); }
  if (walking && !S.over) {
    const bob = Math.hypot(stick.x, stick.y) > 0.1 || held.has('KeyW') || held.has('KeyS') ? Math.sin(t * 9) * 0.035 : 0;
    const eyeT = P.gh < 0.15 ? 0.5 + 0.05 * Math.sin(t * 1.6) : P.gh + 1.65 + bob;
    P.eye += (eyeT - P.eye) * (1 - Math.exp(-9 * dt));
    tmp.set(P.x, P.eye, P.z); camPos.lerp(tmp, 1 - Math.exp(-(camSnap > 0 ? 4 : 28) * dt)); camSnap = Math.max(0, camSnap - dt);
    camera.position.copy(camPos);
    const cp = Math.cos(P.pitch); camera.lookAt(camPos.x + Math.sin(P.yaw) * cp, camPos.y + Math.sin(P.pitch), camPos.z + Math.cos(P.yaw) * cp);
    if (Math.abs(camera.fov - 68) > 0.05) { camera.fov += (68 - camera.fov) * 0.1; camera.updateProjectionMatrix(); }
    return;
  }
  camHeading += angDiff(S.heading, camHeading) * (1 - Math.exp(-3.2 * dt));
  const dist = BOAT_LENGTH * 1.75 + sp * 0.12, height = BOAT_LENGTH * 0.62;
  tmp.set(S.x - Math.sin(camHeading) * dist, Math.max(2.2, height + boatBob), S.z - Math.cos(camHeading) * dist);
  if (!S.running && !S.over) { const a = t * 0.15 + 2.2; tmp.set(S.x + Math.sin(a) * 22, 6, S.z + Math.cos(a) * 22); }
  camPos.lerp(tmp, 1 - Math.exp(-(camSnap > 0 ? 3 : 5) * dt)); camSnap = Math.max(0, camSnap - dt);
  camera.position.copy(camPos);
  S.shake = Math.max(0, S.shake - dt * 1.6);
  if (S.shake > 0) camera.position.add(tmp.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(S.shake * 0.5));
  camera.lookAt(S.x + Math.sin(S.heading) * BOAT_LENGTH * 1.3, 1.8, S.z + Math.cos(S.heading) * BOAT_LENGTH * 1.3);
  const fov = 60 + sp * 0.45; if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * 0.08; camera.updateProjectionMatrix(); }
}

function score() { return Math.floor(S.dist / 5) + S.buoys * 50; }
function showOver() {
  const sc = score(); if (sc > S.best) { S.best = sc; try { localStorage.setItem('seaBest', sc); } catch (e) {} }
  $('oDist').textContent = Math.floor(S.dist); $('oBuoys').textContent = S.buoys; $('oScore').textContent = sc;
  setTimeout(() => $('over').classList.remove('hidden'), 1200);
}
function hud() {
  $('hDist').textContent = Math.floor(S.dist); $('hScore').textContent = score(); $('hBest').textContent = Math.max(S.best, score());
  $('hSpeed').textContent = S.mode === 'drive' ? Math.round(Math.abs(S.speed) * 1.944) : '—'; $('hBuoys').textContent = S.buoys;
  $('hHealth').style.width = S.health + '%'; $('hHealthTxt').textContent = Math.round(S.health) + '%';
}

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05); t += dt;
  readKeys();
  const fwd = stepBoat(dt);
  if (S.running && S.mode === 'walk' && !S.over) stepWalk(dt);
  stepWorld(dt, fwd);
  updateCamera(dt);
  updateEnv(dt);
  // torch only when walking in the dark
  torch.intensity = (S.mode === 'walk' ? 250 : 0) * clamp((ENV.night + ENV.rain * 0.5) * 1.5 - 0.2, 0, 1);
  Sound.update(Math.abs(S.speed) / MAX_SPEED, S.mode === 'drive' && keys.up ? 1 : 0, S.mode === 'drive' && !S.over);
  hud(); renderer.render(scene, camera);
});