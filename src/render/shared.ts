import * as THREE from 'three';

/** Uniforms every world shader reads. Materials hold references, so one write updates them all. */
export const shared = {
  uCamEcef: { value: new THREE.Vector3() },
  uCamAlt: { value: 0 },
  uUp: { value: new THREE.Vector3(0, 0, 1) },
  uEast: { value: new THREE.Vector3(1, 0, 0) },
  uNorth: { value: new THREE.Vector3(0, 1, 0) },
  uSun: { value: new THREE.Vector3(0, 0, 1) },
  uSunE: { value: 20 },
  /** 0 by day, 1 once the moon has taken over as the light in the sky. */
  uNight: { value: 0 },
  /** The last glow after sunset: which way the sun went down, and how strong the glow is. */
  uDusk: { value: new THREE.Vector4() },
  uSkyIrr: { value: new THREE.Vector3(1, 1.4, 2) },
  uTime: { value: 0 },
  uHaze: { value: 1 },
  uTransmittance: { value: null as THREE.Texture | null },
  uMulti: { value: null as THREE.Texture | null },
  uSkyView: { value: null as THREE.Texture | null },
  uNoise3: { value: null as THREE.Texture | null },
  uDetail: { value: null as THREE.Texture | null },
  /** Close-up ground: grass, rock, soil, clumps. */ uGround: { value: null as THREE.Texture | null }, /** Waves: slope along and across the wind, and height. */ uWaves: { value: null as THREE.Texture | null },
  /** Camera position on the cloud map, km, wrapped to the noise period. */
  uCloudPos: { value: new THREE.Vector2() },
  uCloudBase: { value: 1.5 },
  uCloudTop: { value: 2.6 },
  uCoverage: { value: 0.42 },
  /** Thunderstorms near the camera: east, north and radius in km, and strength. `uStorm` counts them. */
  uCells: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) }, uStorm: { value: 0 },
  /** A flash of lightning: east and north in km, brightness, and a number that shapes the bolt. */ uFlash: { value: new THREE.Vector4() },
  /** Fog: how thick per km on the ground, the height of that ground and how high it reaches, both in km. */ uFog: { value: new THREE.Vector3(0, 0, 0.09) },
  uShadowMat: { value: new THREE.Matrix4() },
  uShadowTex: { value: null as THREE.Texture | null },
  uShadowFade: { value: 0 },
  /** How wet the ground is, how much of it is standing water, and how hard it is raining. All 0 to 1. */
  uWet: { value: 0 }, uPool: { value: 0 }, uRain: { value: 0 },
  /** The even grey of a rainy sky, and in w how much of the sky it covers. */
  uOver: { value: new THREE.Vector4() },
  /** The last places a low aircraft passed over water: from the camera, and the age in seconds in w, or -1. Then half its width and how strong it is. */ uWake: { value: Array.from({ length: 10 }, () => new THREE.Vector4(0, 0, 0, -1)) }, uWakeSize: { value: new THREE.Vector2(5, 0) },
  /** Shadows of mountains: the map, where the camera is on it and which way the light runs, and how strong they are. */ uRidge: { value: null as THREE.Texture | null }, uRidgeAt: { value: new THREE.Vector4(0, 0, 1, 0) }, uRidgeOn: { value: 0 },
  /** 1 with the close-up detail of ground and water, 0 without. */ uClose: { value: 1 },
  /** Airfield lights: brightness wanted now, and how dark it is outside. */
  uPower: { value: 0.2 }, uDark: { value: 0 },
  /** Landing light: position from the camera, strength in w, and where it points. */
  uLamp: { value: new THREE.Vector4() }, uLampDir: { value: new THREE.Vector3(1, 0, 0) }, /** Cosines between which its beam fades out to the side. Below -1 it is a fire, which shines all around. */ uLampCone: { value: new THREE.Vector2(0.9, 0.99) },
  /** Where the wind blows to, and 0 to 1 for how far it lifts a windsock. */
  uWindTo: { value: new THREE.Vector3(1, 0, 0) }, uWindLift: { value: 0.5 },
  /** The light of towns on the ground, see `townLight.ts`. */ uTownA: { value: null as THREE.Texture | null }, uTownB: { value: null as THREE.Texture | null }, uTownE: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uTownN: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uTownK: { value: new THREE.Vector4() }, uTownFar: { value: 0 }, /** The colours of old and of new street lamps. */ uTownHue: { value: [new THREE.Vector3(1, 0.42, 0.09), new THREE.Vector3(1, 0.79, 0.5)] },
  /** Late in the evening: the share of windows still lit, and how bright the street lamps are kept. */ uLate: { value: new THREE.Vector2(1, 1) },
};
export type Shared = typeof shared;

export const pick = <K extends keyof Shared>(...keys: K[]) => Object.fromEntries(keys.map((k) => [k, shared[k]])) as Pick<Shared, K>;

/** Whether the world is drawn with the light shaders, for phones. What a shader could do costs time even while it does not do it, so the difference is compiled in with `LITE`. */
export const light = { on: false }; const leaned = new Set<THREE.ShaderMaterial>();
const lean = (m: THREE.ShaderMaterial): void => { if ('LITE' in m.defines === light.on) return; if (light.on) m.defines.LITE = 1; else delete m.defines.LITE; m.needsUpdate = true; };
/** Every material that knows `LITE` goes through here, so it starts out right and follows when the player changes the quality. */
export function leaner<T extends THREE.ShaderMaterial>(m: T): T { leaned.add(m); m.addEventListener('dispose', () => leaned.delete(m)); lean(m); return thrift(m); }
export function lighten(on: boolean): void { if (light.on !== on) { light.on = on; leaned.forEach(lean); } }

/** Most values in `shared` are the same for every object, and the chip remembers them for each program. So only the first object of a program sends them, once for each picture; doing it for every piece of ground, building and tree was most of the work of drawing them. Pictures are left out: those are counted anew for each object. */
const sent = new WeakMap<object, number>(), send = { first: true }, once = new Map<THREE.IUniform, THREE.IUniform>((Object.values(shared) as THREE.IUniform[]).map((u) => [u, Object.defineProperties({}, { value: { get: () => u.value, set: (v) => { u.value = v; } }, needsUpdate: { get: () => send.first } }) as THREE.IUniform]));
export function thrift<T extends THREE.ShaderMaterial>(m: T): T {
  for (const k in m.uniforms) if (!(k in PICTURES)) m.uniforms[k] = once.get(m.uniforms[k]) ?? m.uniforms[k];
  // A material that is about to get another program sends everything, because nobody knows yet what that one has heard.
  m.onBeforeRender = (r) => { const p = r.properties.get(m) as { __version?: number; currentProgram?: object }, now = r.info.render.frame; send.first = true; if (p.currentProgram && p.__version === m.version) { send.first = sent.get(p.currentProgram) !== now; sent.set(p.currentProgram, now); } }; return m;
}
const PICTURES = { uTransmittance: 1, uMulti: 1, uSkyView: 1, uNoise3: 1, uDetail: 1, uGround: 1, uWaves: 1, uShadowTex: 1, uRidge: 1, uTownA: 1, uTownB: 1 };

/** Everything see-through goes on this layer, so it never casts a shadow. */
export const GLOW_LAYER = 1;
/** Mixes a see-through material so it also shows against open sky: the picture's alpha keeps how much sky still comes through. `light` only adds. */
export function overSky<T extends THREE.Material>(m: T, light = false, premultiplied = light): T {
  m.transparent = true; m.depthWrite = false; m.blending = THREE.CustomBlending; m.blendSrc = premultiplied ? THREE.OneFactor : THREE.SrcAlphaFactor; m.blendDst = light ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = light ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor; return m;
}

/** Full-screen passes. One triangle, no scene graph work. */
const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const passScene = new THREE.Scene(), passCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const passMesh = new THREE.Mesh(triangle);
passMesh.frustumCulled = false; passScene.add(passMesh);
passScene.matrixWorldAutoUpdate = false;

export const FULLSCREEN_VS = /* glsl */ `
in vec3 position; out vec2 vUv;
void main(){ vUv = position.xy*.5+.5; gl_Position = vec4(position.xy, 0., 1.); }`;

export function passMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FULLSCREEN_VS, fragmentShader, uniforms, depthTest: false, depthWrite: false });
}
/** A scene holding these passes, only so they can be compiled ahead of time. */
export function passesOf(mats: THREE.Material[]): THREE.Scene { const s = new THREE.Scene(); s.add(...mats.map((m) => new THREE.Mesh(triangle, m))); return s; }
export function runPass(r: THREE.WebGLRenderer, mat: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
  passMesh.material = mat;
  r.setRenderTarget(target);
  r.render(passScene, passCam);
}
