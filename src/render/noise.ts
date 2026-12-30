import * as THREE from 'three';
import { smoothstep } from '../sim/geo.ts';
import { MOBILE } from '../game/device.ts';
import { shared } from './shared.ts';

/** Cloud map shared by the clouds, their shadows on the ground and every player, so all pilots see the same sky. */
export const CLOUD_MAP_GLSL = /* glsl */ `
uniform vec4 uCells[6]; uniform float uStorm;
/* Thunderstorms stand at fixed places. Each cell is east and north of the camera, a radius and a strength, in kilometres. */
/* up is the height through the storm, 0 to 1: a broad foot, a narrower trunk and a flat top that spreads out. */
float stormIn(vec2 p,float up){
  if(uStorm<.5) return 0.; vec2 q=p-uCloudPos; float s=0., wide=1.-.22*smoothstep(0.,.35,up)+.75*smoothstep(.62,.9,up), n=textureLod(uNoise3,vec3(p/9.,.52+up*.55),0.).r;
  for(int i=0;i<6;i++){ vec4 c=uCells[i]; if(c.w>0.) s=max(s,smoothstep(1.25,.45,length(q-c.xy)/(c.z*wide)+(n-.5)*1.1)); } return s;
}
float stormAt(vec2 p){ return stormIn(p,0.); }
float fairCover(vec2 p){
  float a=textureLod(uNoise3,vec3(p/40.,.31),0.).r, b=textureLod(uNoise3,vec3(p/12.,.73),0.).r;
  return smoothstep(1.-uCoverage-.08,1.-uCoverage+.3,a*.6+b*.4);
}
float cloudCover(vec2 p){ return max(fairCover(p),stormAt(p)); }`;
export const CLOUD_SHADOW_GLSL = CLOUD_MAP_GLSL + /* glsl */ `
#ifdef LITE
float planeShadow(vec2 p){ return textureLod(uShadowTex,p,0.).r; }
#else
float planeShadow(vec2 p){ float e=.0016, s=0.; for(int i=0;i<9;i++) s+=textureLod(uShadowTex,p+vec2(float(i%3)-1.,float(i/3)-1.)*e,0.).r; return s/9.; }
#endif
float cloudShadow(vec3 rel){
  float su=dot(uSun,uUp), alt=uCamAlt+dot(rel,uUp)*1e-3, t=(uCloudBase+.25-alt)/max(su,.12);
  if(t<0.) return 1.;
  vec2 p=uCloudPos+vec2(dot(rel,uEast),dot(rel,uNorth))*1e-3+vec2(dot(uSun,uEast),dot(uSun,uNorth))*t;
  return 1.-.78*cloudCover(p);
}`;
/** Every cloud noise period divides this, so positions can wrap without a seam. */
export const CLOUD_WRAP_KM = 240;

let held: { vol: Uint8Array; size: number } | null = null;
/** How thick the ordinary cloud map is at a point on it, 0 to 1, for icing. The same sum the shader does. */
export function coverAt(x: number, y: number, coverage: number): number {
  if (!held) return 0; const { vol, size: S } = held, at = (u: number, v: number, w: number) => { const i = (n: number) => Math.floor((((n % 1) + 1) % 1) * S); return vol[(i(w) * S * S + i(v) * S + i(u)) * 2] / 255; };
  return smoothstep(1 - coverage - 0.08, 1 - coverage + 0.3, at(x / 40, y / 40, 0.31) * 0.6 + at(x / 12, y / 12, 0.73) * 0.4);
}

export async function loadNoise(): Promise<void> {
  const w = new Worker(new URL('./noise.worker.ts', import.meta.url), { type: 'module' });
  const m = await new Promise<{ vol: Uint8Array<ArrayBuffer>; size: number; det: Uint8Array<ArrayBuffer>; dsize: number; land: Uint8Array<ArrayBuffer>; lsize: number; sea: Uint8Array<ArrayBuffer>; ssize: number }>((ok, bad) => {
    w.onmessage = (e) => ok(e.data); w.onerror = (e) => bad(new Error(e.message)); w.postMessage(0);
  });
  w.terminate(); held = { vol: m.vol, size: m.size };
  const v = new THREE.Data3DTexture(m.vol, m.size, m.size, m.size);
  v.format = THREE.RGFormat; v.wrapS = v.wrapT = v.wrapR = THREE.RepeatWrapping; v.magFilter = THREE.LinearFilter; v.minFilter = THREE.LinearFilter; v.unpackAlignment = 1; v.needsUpdate = true;
  const flat = (data: Uint8Array<ArrayBuffer>, size: number, sharp: number) => { const d = new THREE.DataTexture(data, size, size); d.wrapS = d.wrapT = THREE.RepeatWrapping; d.magFilter = THREE.LinearFilter; d.minFilter = THREE.LinearMipmapLinearFilter; d.generateMipmaps = true; d.anisotropy = MOBILE ? 4 : sharp; d.needsUpdate = true; return d; };
  shared.uNoise3.value = v; shared.uDetail.value = flat(m.det, m.dsize, 4); shared.uGround.value = flat(m.land, m.lsize, 8); shared.uWaves.value = flat(m.sea, m.ssize, 8);
}
