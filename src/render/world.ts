import * as THREE from 'three';
import { MOBILE, budgetOf, type Picture } from '../game/device.ts';
import { DEG, clamp, ecefToLla, nedBasis, smoothstep, sub, type Q4, type V3 } from '../sim/geo.ts';
import { EARTH_A, wrapPi } from '../sim/geo.ts';
import type { Cell } from '../sim/weather.ts';
import type { Airport } from '../world/airports.ts';
import { AirportModels, FIELD_SHADERS } from '../world/airportModel.ts';
import { City, CITY_SHADERS } from '../world/city.ts';
import { sharedHelper } from '../world/helper.ts';
import { Ridges } from '../world/ridges.ts';
import { Streets, STREET_SHADERS } from '../world/streets.ts';
import { Trees, TREE_SHADERS } from '../world/trees.ts';
import { Life, LIFE_SHADERS } from './life.ts';
import { BIRD_SHADERS } from './birds.ts';
import { BLAZE_SHADERS } from './blaze.ts';
import { Terrain, TERRAIN_SHADERS } from '../world/terrain.ts';
import { ATMO_GLSL, SKY_LOOKUP_GLSL, sunDirection } from './atmosphere.ts';
import type { AircraftModel } from './aircraftModel.ts';
import { Frame } from './frame.ts';
import { CLOUD_WRAP_KM, coverAt } from './noise.ts';
import { GLOW_LAYER, light, lighten, pick, shared } from './shared.ts';
import { LAMP_SHADERS, lampView } from './lights.ts';

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Everything visible except the user interface. */
export class WorldView {
  readonly scene = new THREE.Scene();
  readonly frame: Frame; readonly terrain: Terrain; readonly airports: AirportModels; readonly city = new City(); readonly ridges: Ridges; readonly trees: Trees; readonly life = new Life(); readonly streets = new Streets(MOBILE);
  private sun = new THREE.DirectionalLight(0xffffff, 1);
  private lastCam: V3 = [0, 0, 0]; private move = new THREE.Vector3();
  private shadowCam = new THREE.OrthographicCamera(-7.5, 7.5, 7.5, -7.5, 1, 60);
  private shadowRt = new THREE.WebGLRenderTarget(MOBILE ? 512 : 768, MOBILE ? 512 : 768, { depthBuffer: true, generateMipmaps: false });
  private shadowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  private env: THREE.WebGLRenderTarget | null = null;
  private sunSpec = { hour: 9, day: 80 };

  constructor(canvas: HTMLCanvasElement) {
    this.frame = new Frame(canvas);
    this.terrain = new Terrain(this.frame.renderer, MOBILE ? 2 : clamp((navigator.hardwareConcurrency || 4) - 2, 2, 4));
    const one = MOBILE ? sharedHelper(() => { const w = new Worker(new URL('../world/scenery.worker.ts', import.meta.url), { type: 'module' }); w.postMessage({ keep: 16 }); return w; }) : null; this.ridges = new Ridges(one?.hills); this.trees = new Trees(one?.trees);
    this.airports = new AirportModels((lat, lon) => this.terrain.heightAt(lat, lon) ?? null); this.sun.layers.enable(GLOW_LAYER); this.scene.add(this.terrain.group, this.airports.group, this.city.group, this.trees.group, this.life.group, this.streets.group, this.sun, this.sun.target);
    shared.uShadowTex.value = this.shadowRt.texture;
  }

  private turn = false; private fitted: Picture | null = null; private asked: Picture | null = null; private able: Picture | null = null;
  /** Everything that follows from the picture quality. True once it has changed. Between the light and the full shaders the new ones are made ready first, and until then the old picture stays. */
  fit(p: Picture): boolean {
    if (p === this.fitted) return false; const lite = p === 'mobile'; if (this.fitted && lite !== light.on && this.able !== p) { if (this.asked !== p) { this.asked = p; void this.frame.warm(this.scene, this.shaders, lite).finally(() => { this.able = p; this.asked = null; }); } return false; } this.fitted = p; this.able = null; const b = budgetOf(p, MOBILE); this.terrain.fit(b.ground); this.city.fit(b.city); this.streets.fit(b.lamps); this.trees.reach = b.trees; lighten(lite); this.frame.setQuality(p); return true; }
  addAircraft(m: AircraftModel): void { this.scene.add(m.group); }
  removeAircraft(m: AircraftModel): void { this.scene.remove(m.group); }

  /** The player's own time and weather. Null keeps what suits the airfield. */
  sky(hour: number, cloudBase: number, coverage: number, haze: number, storm = false, fog = 0, floor = 0): void { shared.uFog.value.set(fog < 0.02 ? 0 : 0.325 * Math.exp(fog * 4.6), floor / 1000, 0.05 + 0.06 * fog); this.sunSpec.hour = hour; shared.uCloudBase.value = cloudBase / 1000; shared.uCloudTop.value = cloudBase / 1000 + (storm ? 4.6 : 1.25); shared.uCoverage.value = coverage; shared.uHaze.value = haze; }
  /** Water on the ground, rain in the air, and the wind for the windsocks. */
  weather(mm: number, rain: number, fromDeg: number, kt: number): void { shared.uWet.value = smoothstep(0, 0.45, mm); shared.uPool.value = smoothstep(0.7, 3.8, mm); shared.uRain.value = rain; shared.uWindLift.value = clamp(kt / 15, 0.04, 1); const a = (fromDeg + 180) * DEG; shared.uWindTo.value.copy(shared.uNorth.value).multiplyScalar(Math.cos(a)).addScaledVector(shared.uEast.value, Math.sin(a)); }
  haze(k: number): void { shared.uHaze.value = k; }
  /** Thunderstorms around the camera, the closest first. */
  storms(cells: Cell[]): void {
    const cam = ecefToLla(shared.uCamEcef.value.toArray() as V3), k = Math.cos(cam.lat), at = cells.map((c) => ({ c, e: (wrapPi(c.lon - cam.lon) * EARTH_A * k) / 1000, n: ((c.lat - cam.lat) * EARTH_A) / 1000 })).sort((a, b) => Math.hypot(a.e, a.n) - Math.hypot(b.e, b.n));
    shared.uCells.value.forEach((v, i) => { const x = at[i]; if (x) v.set(x.e, x.n, x.c.r / 1000, x.c.k); else v.set(0, 0, 1, 0); }); shared.uStorm.value = Math.min(6, at.length);
  }
  /** Lightning, east and north of the camera in km. */
  flash(e: number, n: number, k: number, shape: number): void { shared.uFlash.value.set(e, n, k, shape); }
  get cloudBase(): number { return shared.uCloudBase.value * 1000; }
  /** How deep in cloud the camera is, 0 to 1. */
  get inCloud(): number { const s = shared, h = s.uCamAlt.value - s.uCloudBase.value; if (h < 0 || h > 1.25) return 0; const c = coverAt(s.uCloudPos.value.x, s.uCloudPos.value.y, s.uCoverage.value); return c > 0.12 && h < 1.25 * (0.3 + 0.7 * c) ? clamp(c * 1.5, 0, 1) : 0; }
  /** Landing light, or the wider taxi light: where it is seen from the camera, where it points, and 0 to 1 for how strong. */
  lamp(at: V3, to: V3, k: number, wide = false): void { shared.uLampCone.value.set(wide ? 0.7 : 0.9, wide ? 0.97 : 0.99); shared.uLamp.value.set(at[0], at[1], at[2], k * 3.2 * shared.uDark.value); shared.uLampDir.value.set(...to); }
  /** A fire that lights up the ground around it. */
  fire(at: V3, k: number): void { shared.uLampCone.value.set(-3, -2); shared.uLamp.value.set(at[0], at[1], at[2], k * 2.6 * shared.uDark.value); }
  setPlace(a: Airport): void {
    this.sunSpec = { hour: this.sunSpec.hour, day: a.runways[0].a.lat < 0 ? 340 : 170 };
  }

  private west = new THREE.Vector3();
  /** Moves the sky, sun and cloud map to where the camera is. `clock` is shared by all players, in seconds. */
  private place(cam: V3, clock: number): void {
    const l = ecefToLla(cam), b = nedBasis(l.lat, l.lon), s = shared;
    s.uCamEcef.value.set(...cam); s.uCamAlt.value = Math.max(l.h, 1) / 1000; s.uUp.value.set(-b.d[0], -b.d[1], -b.d[2]); s.uEast.value.set(...b.e); s.uNorth.value.set(...b.n); s.uTime.value = clock % 3600;
    s.uSun.value.copy(sunDirection(this.lon0 ?? l.lon, this.sunSpec.hour, this.sunSpec.day));
    let el = s.uSun.value.dot(s.uUp.value); const dusk = el, f = smoothstep(-0.12, 0.45, el), night = smoothstep(0.1, 0.2, -el);
    s.uNight.value = night;
    // Between sunset and moonlight the sky is lit from below the horizon, which the scattering tables do not reach.
    const late = smoothstep(-0.01, 0.06, -el) * (1 - smoothstep(0.07, 0.24, -el)), west = this.west.copy(s.uSun.value).addScaledVector(s.uUp.value, -el).normalize(); s.uDusk.value.set(west.x, west.y, west.z, late);
    s.uSkyIrr.value.set(2.0 * f + 0.1 + 0.26 * late, 2.75 * f + 0.14 + 0.32 * late, 4.0 * f + 0.25 + 0.5 * late);
    // After dusk the sun's glow fades out and a bright moon, opposite the sun, takes over as the one light every shader reads.
    if (dusk < -0.15) { const m = s.uSun.value; m.addScaledVector(s.uUp.value, -dusk).normalize().multiplyScalar(-0.77).addScaledVector(s.uUp.value, 0.64).normalize(); el = m.dot(s.uUp.value); s.uSunE.value = 0.55 * smoothstep(0.15, 0.22, -dusk); }
    else s.uSunE.value = 20 * (1 - smoothstep(0.09, 0.15, -dusk));
    // Rain comes from a closed layer: less direct sun, and one soft grey light from everywhere.
    const g = s.uRain.value > 0.01 ? 0.55 + 0.45 * smoothstep(0, 0.5, s.uRain.value) : 0, I = s.uSkyIrr.value, grey = 0.28 * (s.uSunE.value * Math.max(0, el) + I.y) * (0.3 - 0.13 * s.uRain.value);
    s.uOver.value.set(grey * 0.93, grey * 0.98, grey * 1.05, g); s.uSunE.value *= 1 - 0.7 * g; const flat = (I.x + I.y + I.z) / 3; I.set(I.x + (flat - I.x) * 0.8 * g, I.y + (flat - I.y) * 0.8 * g, I.z + (flat * 1.06 - I.z) * 0.8 * g).multiplyScalar(1 - 0.2 * g);
    // Fog scatters the sun before it reaches the ground.
    const F = s.uFog.value, murk = F.x ? 1 - Math.exp(-F.x * F.z * Math.exp(-Math.max(0, s.uCamAlt.value - F.y) / F.z)) : 0; s.uSunE.value *= 1 - 0.55 * murk;
    // Airfield lights are turned up at night and whenever the air is thick.
    const dim = 1 - smoothstep(-0.02, 0.2, dusk); s.uDark.value = dim; s.uPower.value = clamp(0.2 + 0.8 * dim + 0.12 * Math.max(0, s.uHaze.value - 1.2) + 0.5 * s.uRain.value + 0.7 * murk, 0.2, 1.3);
    const drift = clock * 0.006;
    s.uCloudPos.value.set(mod((l.lon * Math.cos(this.lat0) * EARTH_A) / 1000 - drift, CLOUD_WRAP_KM), mod((l.lat * EARTH_A) / 1000 - drift * 0.4, CLOUD_WRAP_KM));
    this.sun.position.copy(s.uSun.value).multiplyScalar(100);
    const air = Math.exp(-l.h / 8000) / Math.max(el + 0.12, 0.06);
    this.sun.color.setRGB(Math.exp(-0.045 * air), Math.exp(-0.105 * air), Math.exp(-0.24 * air)); this.sun.intensity = s.uSunE.value * smoothstep(-0.03, 0.06, el);
    this.frame.exposure = 0.5 + 0.5 * (1 - smoothstep(0.05, 0.6, dusk)) + 0.9 * night + 0.12 * g;
  }
  /** How bright a white cloud looks right now. */
  get daylight(): number { const s = shared; return 0.28 * (s.uSunE.value * Math.max(0, s.uSun.value.dot(s.uUp.value)) + s.uSkyIrr.value.y); }
  private lon0: number | null = null; private lat0 = 0;
  anchor(lat: number, lon: number): void { this.lon0 = lon; this.lat0 = lat; }

  /** Bakes the current sky into a reflection map for painted metal and glass. */
  bakeReflections(cam: V3, clock: number): void {
    this.place(cam, clock);
    const r = this.frame.renderer; this.frame.atmosphere.update(r);
    const b = this.baker ??= { pm: new THREE.PMREMGenerator(r), scene: this.dome() }; this.env?.dispose(); this.env = b.pm.fromScene(b.scene, 0, 0.1, 20); this.scene.environment = this.env.texture;
    r.autoClear = false;
  }
  /** Kept between bakes, so moving the time of day never compiles anything again. */
  private baker: { pm: THREE.PMREMGenerator; scene: THREE.Scene } | null = null;
  private dome(): THREE.Scene {
    const mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.BackSide, depthWrite: false, uniforms: pick('uSkyView', 'uUp', 'uSun', 'uCamAlt', 'uSunE', 'uSkyIrr'),
      vertexShader: 'in vec3 position; uniform mat4 modelViewMatrix,projectionMatrix; out vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `precision highp float; precision highp sampler2D; in vec3 d; out vec4 o; uniform sampler2D uSkyView; uniform vec3 uUp,uSun,uSkyIrr; uniform float uCamAlt,uSunE; ${ATMO_GLSL}${SKY_LOOKUP_GLSL}
        void main(){ vec3 n=normalize(d); float m=dot(n,uUp); vec3 g=vec3(.11,.105,.08)/PI*(uSunE*.75*max(0.,dot(uSun,uUp))+uSkyIrr); o=vec4(mix(g,skyLookup(normalize(n+uUp*max(0.,.02-m)))*uSunE,smoothstep(-.03,.03,m)),1.); }` });
    const s = new THREE.Scene(), ball = new THREE.Mesh(new THREE.SphereGeometry(5, 48, 24), mat); ball.frustumCulled = false; s.add(ball); return s;
  }
  /** Compiles everything the world is drawn with, including what only appears once scenery arrives. */
  warm(): Promise<void> { return this.frame.warm(this.scene, this.shaders); }
  private shaders = [...TERRAIN_SHADERS, ...FIELD_SHADERS, ...CITY_SHADERS, ...STREET_SHADERS, ...TREE_SHADERS, ...LIFE_SHADERS, ...LAMP_SHADERS, ...BLAZE_SHADERS, ...BIRD_SHADERS];

  put(m: AircraftModel, pos: V3, q: Q4, cam: V3): void { const d = sub(pos, cam); m.group.position.set(d[0], d[1], d[2]); m.group.quaternion.set(q[1], q[2], q[3], q[0]); }

  private castShadow(own: AircraftModel, agl: number, others: THREE.Object3D[]): void {
    const fade = 0.92 * (1 - smoothstep(60, 220, agl)); shared.uShadowFade.value = fade;
    if (fade <= 0) return;
    const r = this.frame.renderer, c = this.shadowCam, s = shared.uSun.value, p = own.group.position, hide = [this.terrain.group, this.airports.group, this.city.group, this.trees.group, this.life.group, this.streets.group, ...own.people, ...others], was = hide.map((o) => o.visible);
    const T = own.type, half = Math.max(7.5, T.wing.half * 1.25, T.body[0][0] - T.body[T.body.length - 1][0] > 20 ? 24 : 0); if (c.right !== half) { c.left = c.bottom = -half; c.right = c.top = half; c.far = 30 + half * 4; c.updateProjectionMatrix(); }
    c.position.copy(p).addScaledVector(s, 30); c.up.copy(shared.uUp.value); c.lookAt(p); c.updateMatrixWorld(true); const place = () => { shared.uShadowMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse); };
    // The outline of your aircraft hardly changes between two pictures. A phone draws it every other time and only moves it along in between.
    if (light.on && (this.turn = !this.turn)) { place(); return; }
    hide.forEach((o) => { o.visible = false; }); this.scene.overrideMaterial = this.shadowMat;
    r.setRenderTarget(this.shadowRt); r.setClearColor(0, 0); r.clear(true, true, false); r.render(this.scene, c); r.setClearColor(0, 1);
    this.scene.overrideMaterial = null; hide.forEach((o, i) => { o.visible = was[i]; }); place();
  }

  render(cam: V3, clock: number, own: AircraftModel, agl: number, others: THREE.Object3D[]): void {
    this.place(cam, clock); const here = ecefToLla(cam); this.ridges.update(here); this.sun.intensity *= this.ridges.sunAt(here, agl);
    this.move.set(cam[0] - this.lastCam[0], cam[1] - this.lastCam[1], cam[2] - this.lastCam[2]); this.lastCam = [...cam];
    const f = this.frame, ppr = f.size[1] / (f.camera.fov * DEG);
    lampView.uPx.value = ppr; lampView.uMist.value = this.inCloud; this.terrain.update(cam, here, f.camera); this.airports.update(cam, ppr, shared.uSun.value);
    const above = here.h - (this.terrain.heightAt(here.lat, here.lon) ?? 0); this.streets.update(cam, here, above, ppr, this.sunSpec.hour); this.city.update(cam, here, this.terrain.rush, ppr); this.trees.update(cam, here, above); this.castShadow(own, agl, others);
    f.render(this.scene, this.move);
  }
}
