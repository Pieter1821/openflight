import * as THREE from 'three';
import { TERRAIN } from '../config.ts';
import { MOBILE } from '../game/device.ts';
import { FULL } from '../game/pace.ts';
import { EARTH_A, clamp, type Lla, type V3 } from '../sim/geo.ts';
import { ATMO_GLSL, ATMO_SAMPLE_GLSL, SKY_LOOKUP_GLSL } from '../render/atmosphere.ts';
import { GROUND_VS } from '../render/groundLight.ts';
import { leaner, light, pick } from '../render/shared.ts';
import { CLOUD_SHADOW_GLSL } from '../render/noise.ts';
import { flatten } from './airfield.ts';
import { FIELDS } from './airports.ts';
import { RIDGE_GLSL } from './ridge.ts';
import { WATER_GLSL } from './waterShader.ts';
import { TOWN_GLSL } from '../render/townLight.ts';
import { EARTH_AROUND, GRID, SLOPE_SIZE, latOf, lonOf, mercX, mercY, type TileResult } from './tiles.ts';
import { llaToEcef } from '../sim/geo.ts';

const MAX_Z = 15;

const VS = /* glsl */ `
precision highp float; precision highp sampler2D;
in vec3 position; in vec2 uv;
uniform mat4 modelViewMatrix, projectionMatrix, modelMatrix;
out vec3 vRel; out vec2 vUv;
#ifdef LITE
${GROUND_VS}
uniform vec3 uCamEcef; out vec4 vLight; out vec3 vMirror;
/* The sun, and the sky as smooth water would mirror it, are worked out at the corners. */
void corner(){
  vec3 up=normalize(uCamEcef+vRel), R=reflect(normalize(vRel),up); float cs=cloudShadow(vRel)*ridge(vRel); vLight=vec4(uSunE*sunTrans(Rg+max(.001,uCamAlt+dot(vRel,uUp)*1e-3),dot(up,uSun))*cs,cs);
  vMirror=skyLookup(normalize(R+up*max(0.,.03-dot(R,up))))*uSunE;
}
#else
#define corner()
#endif
void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vRel=w.xyz; corner(); gl_Position=projectionMatrix*(modelViewMatrix*vec4(position,1.)); }`;

const FS = /* glsl */ `
precision highp float; precision highp sampler2D; precision highp int; precision highp sampler3D;
in vec3 vRel; in vec2 vUv; out vec4 o;
uniform sampler2D uImg,uSlope,uDetail,uGround,uTransmittance,uMulti,uSkyView,uShadowTex; uniform sampler3D uNoise3;
uniform vec4 uImgT,uSlopeT; uniform float uDetailK,uHasImg;
uniform vec3 uCamEcef,uUp,uEast,uNorth,uSun,uSkyIrr; uniform float uCamAlt,uSunE,uTime,uHaze,uShadowFade,uCloudBase,uCloudTop,uCoverage; uniform vec2 uCloudPos;
uniform mat4 uShadowMat;
${ATMO_GLSL}${ATMO_SAMPLE_GLSL}${SKY_LOOKUP_GLSL}${CLOUD_SHADOW_GLSL}${RIDGE_GLSL}${TOWN_GLSL}${WATER_GLSL}
/* The pictures are stretched until roofs and concrete are as bright as snow. Bright ground is eased down again, except above the snow line. */
vec3 landOf(vec3 alb,vec3 up,float high){
  vec3 land=mix(alb,alb*alb/(alb+.12),.35)*.8; float bright=dot(land,vec3(.3,.55,.15)), over=max(0.,bright-.16), line=8.5*(1.-up.z*up.z)-2.;
  land*=mix((bright-over+over/(1.+over*4.5))/max(bright,1e-3),1.,smoothstep(line-1.,line-.2,high));
  /* Woods come out nearly black in the pictures, while real leaves throw back about a twentieth of the light. And colours seen through all that air have lost some strength. */
  land*=1.+1.1*(1.-smoothstep(.004,.05,bright)); float l=dot(land,vec3(.3,.55,.15)), wild=max(land.g-max(land.r,land.b)*1.5,0.)/max(land.g,1e-3); return max(mix(vec3(l),land,1.1-.55*wild),0.);
}
#ifdef LITE
in vec4 vLight;
/* The same ground with the least work for each pixel: the picture and a blurred copy to make it crisper, its slopes, and one to three looks at the grain. */
void main(){
  float dist=length(vRel); vec3 V=-vRel/dist, up=normalize(uCamEcef+vRel), E=normalize(vec3(-up.y,up.x,1e-9)), N=cross(up,E);
  vec4 s=texture(uSlope,vUv*uSlopeT.xy+uSlopeT.zw); vec2 xy=(s.rg*255.-127.5)/127.5; float sea=smoothstep(.55,.95,s.a), bank=max(0.,xy.y)*sea; xy*=1.-sea;
  vec3 n=E*xy.x+N*xy.y+up*sqrt(max(.01,1.-dot(xy,xy))), alb; float mid=1.-smoothstep(2500.,12000.,dist);
  vec2 d=vUv*uDetailK, iu=vUv*uImgT.xy+uImgT.zw, fray=vec2(.5); if(mid>0.){ fray=texture(uDetail,d*3.).rg; iu+=(fray-.5)*.003*mid; }
  alb=texture(uImg,iu).rgb; float a0=dot(alb,vec3(.3,.55,.15)), a1=dot(texture(uImg,iu,2.3).rgb,vec3(.3,.55,.15)); alb=mix(vec3(.09,.10,.07),alb*clamp(1.+(a0-a1)*.8/max(a0,.004),.5,1.7),uHasImg);
  if(mid>0.&&sea<1.){
    float near=1.-smoothstep(250.,3000.,dist), fine=1.-smoothstep(60.,700.,dist), k=(fray.r-.5)*.6*mid; if(near>0.){ vec3 b=texture(uDetail,d*17.).rgb; k+=(b.g-.5)*.8*near; vec2 g=(b.rb-.5)*.17*near*(1.-sea); n-=E*g.x-N*g.y; } if(fine>0.) k+=(texture(uDetail,d*61.).b-.5)*.9*fine; alb*=clamp(1.+k*(1.-sea),.35,1.8);
  }
  n=normalize(n); vec4 sp=uShadowMat*vec4(vRel,1.); float ac=1.; if(uShadowFade>0.&&all(greaterThan(sp.xy,vec2(0.)))&&all(lessThan(sp.xy,vec2(1.)))) ac=1.-planeShadow(sp.xy)*uShadowFade;
  float high=uCamAlt+dot(vRel,uUp)*1e-3+dist*dist*7.85e-11; vec3 sunL=vLight.rgb*ac, sky=uSkyIrr*(.84+.16*vLight.a), land=landOf(alb,up,high), col=land/PI*(sunL*max(0.,dot(n,uSun))+sky*(.75+.45*dot(n,up))); if(uTownK.x>0.)col+=(land+.012)*townAt(vRel);
  if(sea>0.)col=mix(col,waterLight(vRel,dist,V,up,E,N,bank,sunL,sky,dot(up,uSun),500.*s.b*s.b,dist>20000.?1.:1.-smoothstep(.0015,.004,high),vUv*uDetailK),sea);
  o=vec4(col,1.);
}
#else
void main(){
  float dist=length(vRel); vec3 V=-vRel/dist;
  vec3 up=normalize(uCamEcef+vRel), E=normalize(vec3(-up.y,up.x,1e-9)), N=cross(up,E);
  vec4 s=texture(uSlope,vUv*uSlopeT.xy+uSlopeT.zw); vec2 xy=(s.rg*255.-127.5)/127.5;
  float sea=smoothstep(.55,.95,s.a), bank=max(0.,xy.y)*sea; xy*=1.-sea; /* On water the slope to the north stands for how shallow the photo looks. */
  vec3 n=normalize(E*xy.x+N*xy.y+up*sqrt(max(.01,1.-dot(xy,xy))));
  /* Close to the ground, fine noise stands in for detail the satellite cannot see. */
  float near=1.-smoothstep(250.,3500.,dist), mid=1.-smoothstep(2500.,16000.,dist);
  /* The photo has a point every ten metres or so. Up close its edges are frayed a little, or they would show as smooth square blobs, and at every distance it is made crisper with a blurred copy of itself. */
  vec2 iu=vUv*uImgT.xy+uImgT.zw, N0=vec2(textureSize(uImg,0)); vec2 fray=vec2(.5); if(mid>0.){ fray=texture(uDetail,vUv*uDetailK*3.).rg; iu+=(fray-.5)*1.5*mid/N0; }
  vec3 alb=texture(uImg,iu).rgb; { vec2 gx=dFdx(iu)*N0, gy=dFdy(iu)*N0; float lod=max(0.,.5*log2(max(min(dot(gx,gx),dot(gy,gy)),1e-6))); vec3 soft=textureLod(uImg,iu,lod+2.3).rgb; /* Only lighter and darker, never more colourful, or lawns turn into neon. */ float a0=dot(alb,vec3(.3,.55,.15)), a1=dot(soft,vec3(.3,.55,.15)); alb*=clamp(1.+(a0-a1)*.8/max(a0,.004),.5,1.7); } alb=mix(vec3(.09,.10,.07),alb,uHasImg);
  if(mid>0.&&sea<1.){
    vec2 d=vUv*uDetailK; float k=(fray.r-.5)*.55*mid;
    if(near>0.){
      vec3 b3=texture(uDetail,d*17.).rgb; float b=b3.g, fine=1.-smoothstep(40.,500.,dist); k+=(b-.5)*.6*near; if(fine>0.) k+=(texture(uDetail,d*61.).b-.5)*.7*fine*near;
      vec2 g=(b3.rb-.5)*.11*near*(1.-sea); n=normalize(n-(E*g.x-N*g.y)*1.6);
    }
    alb*=clamp(1.+k*(1.-sea),.35,1.8);
    /* Closer still, the photo's colour and the slope say what lies there: grass, rock or bare soil. Whole turns of a square grid, so the pattern also fits from one piece of ground to the next. */
    float close=(1.-smoothstep(350.,1100.,dist))*uClose*(1.-sea);
    if(close>0.){
      float lum=dot(alb,vec3(.3,.55,.15)), rock=smoothstep(.09,.26,1.-dot(n,up)), grass=(1.-rock)*smoothstep(-.004,.03,alb.g-alb.b*1.2)*(1.-smoothstep(.2,.4,lum));
      vec4 a=texture(uGround,mat2(39.,16.,-16.,39.)*d), b=texture(uGround,mat2(-5.,12.,-12.,-5.)*d); vec3 kind=vec3(grass,rock,max(0.,1.-grass-rock)); float fine=1.-smoothstep(60.,420.,dist);
      float h=dot(kind,mix(b.rgb,a.rgb,.35+.25*fine)), clump=b.a-.5; h=clamp(h+clump*.25*grass,0.,1.);
      vec3 tint=mix(mix(vec3(1.),vec3(.52,.60,.48),grass),mix(vec3(1.),vec3(1.42,1.32,1.02),grass),h)*mix(1.,.55+.9*h,1.-grass); alb*=mix(vec3(1.),tint,close);
      /* The same pattern as small bumps, so it catches a low sun. */
      vec3 sx=dFdx(vRel), sy=dFdy(vRel), r1=cross(sy,n), r2=cross(n,sx); float det=dot(sx,r1), up2=h*mix(.16,.34,rock)*close*fine; n=normalize(abs(det)*n-sign(det)*(dFdx(up2)*r1+dFdy(up2)*r2));
    }
  }
  float r=Rg+max(.001,uCamAlt+dot(vRel,uUp)*1e-3), muS=dot(up,uSun);
  vec3 sunT=sunTrans(r,muS); float cs=cloudShadow(vRel)*ridge(vRel);
  vec4 sp=uShadowMat*vec4(vRel,1.);
  float ac=1.;
  if(uShadowFade>0.&&all(greaterThan(sp.xy,vec2(0.)))&&all(lessThan(sp.xy,vec2(1.)))) ac=1.-planeShadow(sp.xy)*uShadowFade;
  vec3 sunL=uSunE*sunT*cs*ac;
  vec3 sky=uSkyIrr*(.84+.16*cs); /* A cloud or a hill hides the sun, but hardly any of the sky. */
  float high=r-Rg+dist*dist*7.85e-11; vec3 land=landOf(alb,up,high), col=land/PI*(sunL*max(0.,dot(n,uSun))+sky*(.75+.45*dot(n,up))); if(uTownK.x>0.)col+=(land+.012)*townAt(vRel);
  if(sea>0.)col=mix(col,waterLight(vRel,dist,V,up,E,N,bank,sunL,sky,muS,500.*s.b*s.b,dist>20000.?1.:1.-smoothstep(.0015,.004,high),vUv*uDetailK),sea);
  o=vec4(col,1.);
}
#endif
`;

interface Tex { key: string; /** Set once it has been thrown away, so whoever still holds it looks again. */ gone: boolean; tex: THREE.Texture | null; state: 'loading' | 'waiting' | 'ready' | 'missing' | 'failed'; used: number; /** Being fetched right now, how often that went wrong, and when to try again. */ busy: boolean; tries: number; retryAt: number }
interface Slope { tex: THREE.DataTexture; used: number; gone: boolean }
interface Node {
  z: number; x: number; y: number; kids: Node[] | null; parent: Node | null; id: number;
  state: 'none' | 'loading' | 'ready' | 'failed'; used: number; seen: number; /** Last frame this tile was the one drawn for its area. */ shown: number; /** Last frame its sharpness was decided. */ last: number; /** Last frame it lay below the horizon, and when that was worked out. */ far: number; asked: number; split: boolean; retryAt: number; prio: number;
  mesh: THREE.Mesh | null; /** Good enough with a quarter of its corners, on a phone. */ coarse: boolean; heights: Float32Array | null; center: V3; radius: number; minH: number; maxH: number;
  img: Tex | null; /** The picture is the sharpest there is, so nothing is left to look for. */ sharp: boolean; slope: Slope | null; slopeKey: string; hz: number;
}

/** Ground pictures a phone keeps, each about one and a half megabytes: enough for a full look around, and long before the browser would throw out the whole game. */
const HELD = 150;
export interface TerrainStats { drawn: number; tiles: number; loading: number; textures: number }

/** What the ground is drawn with, so it can be compiled before the first piece arrives. */
export const TERRAIN_SHADERS: [string, string][] = [[VS, FS]];

export class Terrain {
  /** Pieces in a row that could not be fetched. */ missed = 0;
  readonly group = new THREE.Group();
  readonly stats: TerrainStats = { drawn: 0, tiles: 0, loading: 0, textures: 0 };
  /** Split distance in tile widths. Higher is sharper and heavier. */
  detail = 1.55; private most = this.detail; private least = 0.95; private easy = 0;
  /** Sets the sharpness a picture quality asks for. It can still come down by itself. */
  /** Fewer and larger pieces of ground, for a phone that falls behind. */
  thin(share: number): void { this.detail = this.most * share; }
  fit(detail: number): void { this.detail = this.most = detail; this.least = Math.min(0.95, detail * 0.8); this.easy = 0; }
  private workers: Worker[] = [];
  private root: Node;
  private byId = new Map<number, Node>();
  private images = new Map<string, Tex>();
  private slopes = new Map<string, Slope>();
  /** Scenery waiting to go to the graphics chip, with what each piece costs it: 1 is one picture. */ private uploads: { cost: number; put: () => void }[] = [];
  private index: THREE.BufferAttribute; /** Every other corner, for a phone. */ private rough: THREE.BufferAttribute;
  private uv: THREE.BufferAttribute;
  private nextId = 1;
  private tick = 0;
  private wanted: Node[] = [];
  private inflight = 0;
  private flat: THREE.DataTexture;
  private sphere = new THREE.Sphere();
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();
  /** Set while there is no ground to look at: a stutter costs nothing then, so everything loads as fast as it can. */
  rush = true;
  private swept = 0; private lastAt = 0; private cam: V3 = [0, 0, 0]; private cx = 0; private cy = 0; private camH = 0; private cosLat = 1;

  private renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer, workerCount: number) {
    this.renderer = renderer;
    for (let i = 0; i < workerCount; i++) {
      const w = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.onWorker(e.data);
      this.workers.push(w); if (MOBILE) w.postMessage({ keep: 16 });
    }
    this.group.matrixAutoUpdate = false;
    this.flat = new THREE.DataTexture(new Uint8Array([128, 128, 255, 0]), 1, 1); this.flat.needsUpdate = true;
    const N = GRID + 1, uv = new Float32Array((N * N + 4 * N) * 2), edge = (s: number, i: number) => (s === 0 ? i : s === 1 ? GRID * N + i : s === 2 ? i * N : i * N + GRID);
    for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) { uv[k * 2] = i / GRID; uv[k * 2 + 1] = j / GRID; }
    for (let s = 0; s < 4; s++) for (let i = 0; i < N; i++) { const src = edge(s, i), k = N * N + s * N + i; uv[k * 2] = uv[src * 2]; uv[k * 2 + 1] = uv[src * 2 + 1]; }
    const mesh = (by: number) => {
      const idx: number[] = [], M = by * N; for (let j = 0; j < GRID; j += by) for (let i = 0; i < GRID; i += by) { const a = j * N + i; idx.push(a, a + M, a + by, a + by, a + M, a + M + by); }
      for (let s = 0; s < 4; s++) for (let i = 0; i < GRID; i += by) { const a = edge(s, i), b = edge(s, i + by), c = N * N + s * N + i, d = c + by; if (s === 0 || s === 3) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); } return new THREE.BufferAttribute(new Uint16Array(idx), 1);
    };
    this.index = mesh(1); this.rough = mesh(2);
    this.uv = new THREE.BufferAttribute(uv, 2);
    this.root = this.node(0, 0, 0, null);
  }

  private node(z: number, x: number, y: number, parent: Node | null): Node {
    const n = 2 ** z, lat = latOf((y + 0.5) / n), minH = parent?.minH ?? 0, maxH = parent?.maxH ?? 6000;
    const c = llaToEcef(lat, lonOf((x + 0.5) / n), 0), k = llaToEcef(latOf(y / n), lonOf(x / n), 0), l = llaToEcef(latOf((y + 1) / n), lonOf(x / n), 0);
    const reach = Math.max(Math.hypot(c[0] - k[0], c[1] - k[1], c[2] - k[2]), Math.hypot(c[0] - l[0], c[1] - l[1], c[2] - l[2]));
    return { z, x, y, kids: null, parent, id: 0, state: 'none', used: 0, seen: 0, shown: -1, far: -1, last: 0, asked: -99, split: false, retryAt: 0, prio: 0, mesh: null, coarse: false, heights: null, center: c,
      radius: z < 3 ? 7e6 : reach + Math.max(Math.abs(maxH), 200), minH, maxH, img: null, sharp: false, slope: null, slopeKey: '', hz: 0 };
  }

  private onWorker(m: TileResult | { slopeOf: string; slope: Uint8Array }): void {
    if ('slopeOf' in m) { this.uploads.push({ cost: 0.5, put: () => this.addSlope(m.slopeOf, m.slope) }); return; }
    const n = this.byId.get(m.id);
    this.byId.delete(m.id); this.inflight--;
    if (!n) return;
    if (!m.ok) { n.state = 'failed'; this.missed++; n.retryAt = performance.now() + Math.min(3000 * 1.5 ** Math.min(this.missed, 6), 30000); return; } this.missed = 0;
    this.uploads.push({ cost: 0.25, put: () => this.finish(n, m) });
  }

  private addSlope(key: string, data: Uint8Array): void {
    const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, SLOPE_SIZE, SLOPE_SIZE);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = MOBILE ? 2 : 4; t.needsUpdate = true;
    this.renderer.initTexture(t);
    const old = this.slopes.get(key); if (old) { old.gone = true; old.tex.dispose(); }
    this.slopes.set(key, { tex: t, used: this.tick, gone: false });
  }

  private finish(n: Node, m: TileResult): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    g.setAttribute('uv', this.uv); g.setIndex(this.index);
    n.center = m.center; n.radius = m.radius; n.minH = m.minH; n.maxH = m.maxH; n.heights = m.heights;
    n.slopeKey = `${m.hz}/${m.hx}/${m.hy}`; n.hz = m.hz;
    const f = 2 ** (n.z - m.hz);
    const mat = leaner(new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS,
      uniforms: {
        ...pick('uTransmittance', 'uMulti', 'uSkyView', 'uNoise3', 'uDetail', 'uGround', 'uWaves', 'uShadowTex', 'uRidge', 'uCamEcef', 'uCamAlt', 'uUp', 'uEast', 'uNorth', 'uSun', 'uSunE', 'uSkyIrr', 'uTime', 'uHaze', 'uCloudPos', 'uCloudBase', 'uCloudTop', 'uCoverage', 'uCells', 'uStorm', 'uShadowMat', 'uShadowFade', 'uWake', 'uWakeSize', 'uClose', 'uRidgeAt', 'uRidgeOn', 'uTownA', 'uTownB', 'uTownE', 'uTownN', 'uTownK', 'uTownFar', 'uTownHue'),
        uImg: { value: this.flat }, uHasImg: { value: 0 }, uSlope: { value: this.flat }, uImgT: { value: new THREE.Vector4(1, 1, 0, 0) },
        uSlopeT: { value: new THREE.Vector4(1 / f, 1 / f, n.x / f - m.hx, n.y / f - m.hy) }, uDetailK: { value: 2 ** (17 - n.z) },
      },
    }));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.matrixWorldAutoUpdate = false;
    // Around an airfield the ground has to meet the runway exactly, and the sharpest pieces are the ones close to you.
    n.mesh = mesh; n.state = 'ready'; this.stats.tiles++; n.coarse = n.z < 12 || (n.z < 14 && !FIELDS.some((a) => { const p = a.runways[0].a; return Math.hypot(p.lat - latOf((n.y + 0.5) / 2 ** n.z), (p.lon - lonOf((n.x + 0.5) / 2 ** n.z)) * Math.cos(p.lat)) * EARTH_A < n.radius + 5000; }));
  }

  private image(z: number, x: number, y: number): Tex {
    const key = `${z}/${x}/${y}`;
    let t = this.images.get(key);
    if (!t) {
      t = { key, gone: false, tex: null, state: 'loading', used: this.tick, busy: false, tries: 0, retryAt: 0 };
      this.images.set(key, t);
    }
    // One that failed stays marked as failed while it is tried again, so a coarser picture stands in for it all along.
    if (!t.busy && (t.state === 'loading' || (t.state === 'failed' && performance.now() >= t.retryAt))) {
      const tex = t; tex.busy = true;
      const url = TERRAIN.imageryUrl.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
      fetch(url).then(async (r) => {
        if (r.status === 404 || r.status === 204) { tex.state = 'missing'; tex.busy = false; return; }
        if (!r.ok) throw new Error(`imagery ${r.status}`);
        const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none' });
        tex.state = 'waiting';
        this.uploads.push({ cost: 1, put: () => {
          const g = new THREE.Texture(bmp as unknown as HTMLImageElement);
          g.flipY = false; g.colorSpace = THREE.SRGBColorSpace; g.anisotropy = MOBILE ? 4 : 8; g.generateMipmaps = true; g.minFilter = THREE.LinearMipmapLinearFilter; g.needsUpdate = true;
          this.renderer.initTexture(g); bmp.close();
          tex.tex = g; tex.state = 'ready'; tex.busy = false;
        } });
      }).catch(() => { tex.state = 'failed'; tex.busy = false; tex.retryAt = performance.now() + Math.min(4000 * 1.6 ** tex.tries++, 60000); });
    }
    t.used = this.tick;
    return t;
  }

  /** Finds the sharpest usable imagery and asks for better if it exists. */
  private dress(n: Node): boolean {
    // Nearly every piece is finished, so the common case has to cost next to nothing.
    if (n.sharp && !n.img!.gone && n.slope && !n.slope.gone) { n.img!.used = n.slope.used = this.tick; return true; }
    let z = Math.min(n.z, TERRAIN.imageryMaxZoom), t = this.image(z, n.x >> (n.z - z), n.y >> (n.z - z));
    let failed = t.state === 'failed'; while ((t.state === 'missing' || t.state === 'failed') && z > 0) { z--; t = this.image(z, n.x >> (n.z - z), n.y >> (n.z - z)); failed ||= t.state === 'failed'; }
    const u = (n.mesh!.material as THREE.RawShaderMaterial).uniforms;
    // Ground that was out of reach for a while may have lost its picture. It counts as bare until there is a new one, because a thrown away picture would only come out black.
    if (n.img?.gone) { n.img = null; n.sharp = false; u.uImg.value = this.flat; u.uHasImg.value = 0; } if (n.slope?.gone) { n.slope = null; u.uSlope.value = this.flat; }
    if (t.state === 'ready' && n.img !== t) {
      n.img = t;
      const f = 2 ** (n.z - z);
      u.uImg.value = t.tex; u.uHasImg.value = 1; (u.uImgT.value as THREE.Vector4).set(1 / f, 1 / f, n.x / f - (n.x >> (n.z - z)), n.y / f - (n.y >> (n.z - z)));
    }
    n.sharp = !failed && t.state === 'ready' && n.img === t;
    const s = this.slopes.get(n.slopeKey);
    if (s) { s.used = this.tick; n.slope = s; u.uSlope.value = s.tex; }
    else if (this.tick % 30 === (n.x + n.y) % 30) { const [a, b, c] = n.slopeKey.split('/').map(Number); this.workerFor(a, b, c).postMessage({ slopeOf: [a, b, c] }); }
    return n.img !== null;
  }

  private workerFor(z: number, x: number, y: number): Worker { return this.workers[(x * 7 + y * 13 + z) % this.workers.length]; }

  /** Distance from the camera to the closest part of a tile, metres. */
  private distance(n: Node): number {
    const s = 2 ** n.z;
    let dx = Math.max(n.x / s - this.cx, this.cx - (n.x + 1) / s, 0);
    dx = Math.min(dx, Math.max(n.x / s + 1 - this.cx, 0), Math.max(this.cx - (n.x + 1) / s + 1, 0));
    const dy = Math.max(n.y / s - this.cy, this.cy - (n.y + 1) / s, 0);
    const flat = (dx * dx + dy * dy) * (EARTH_AROUND * this.cosLat) ** 2, above = Math.max(this.camH - n.maxH, 0); return Math.sqrt(flat + above * above);
  }

  private inView(n: Node): boolean {
    const c = this.sphere.center.set(n.center[0] - this.cam[0], n.center[1] - this.cam[1], n.center[2] - this.cam[2]); this.sphere.radius = n.radius * 1.15;
    return c.lengthSq() < this.sphere.radius ** 2 || this.frustum.intersectsSphere(this.sphere);
  }

  private visible(n: Node): boolean {
    const c = this.sphere.center.set(n.center[0] - this.cam[0], n.center[1] - this.cam[1], n.center[2] - this.cam[2]);
    this.sphere.radius = n.radius;
    if (!this.frustum.intersectsSphere(this.sphere)) return false;
    const see = Math.sqrt(2 * 6371000 * Math.max(this.camH, 10)) + Math.sqrt(2 * 6371000 * Math.max(n.maxH, 0));
    return c.length() - n.radius < see * 1.1;
  }

  /** So far below the horizon that nothing of it can be seen, with room for the climb while it loads. A phone does not even fetch it; that was a quarter of all its ground, some of it on the other side of the world. */
  private beyond(n: Node): boolean {
    if (!MOBILE || n.z < 3) return false; if (n.asked > this.tick - 12) return n.far === this.tick - 1; n.asked = this.tick - (n.x + n.y) % 4; const c = n.center, a = this.cam; return Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]) - n.radius > (Math.sqrt(2 * 6371000 * Math.max(this.camH, 100)) + Math.sqrt(2 * 6371000 * Math.max(n.maxH, 0))) * 1.3;
  }

  /** The sharper pieces of this area are still here while the wide one waits for its picture. They stay on screen until it has one, so ground you already see never turns blurry or bare in between. */
  private hold(n: Node): boolean {
    if (!n.kids) return false; let all = true;
    for (const k of n.kids) { k.seen = this.tick; k.used = this.tick; if (k.state === 'ready' && k.img && !k.img.gone) { k.split = false; k.img.used = this.tick; if (k.slope) k.slope.used = this.tick; } else all = this.hold(k) && all; }
    return (n.split = all);
  }

  private request(n: Node, d: number, size: number, home: boolean): void {
    if (n.state === 'none' || (n.state === 'failed' && performance.now() > n.retryAt)) { n.prio = (home ? 0 : d / size) + n.z * 0.02; this.wanted.push(n); }
  }

  /** Walks the ideal tree, asking for what is missing. Returns true if this node's area can be drawn at its ideal detail. */
  private plan(n: Node, home = true): boolean {
    n.seen = this.tick; if (this.beyond(n)) { n.far = this.tick; n.split = false; return true; } if (!n.kids) n.used = this.tick;
    const size = (EARTH_AROUND * this.cosLat) / 2 ** n.z, d = this.distance(n);
    // Ground that is already sharp stays so a little further, or it would swing to and fro at the distance where it changes.
    n.split = n.z < MAX_Z && d <= this.detail * size * (d === 0 || this.inView(n) ? 1 : 0.4) * (n.split && n.last === this.tick - 1 ? 1.1 : 1); n.last = this.tick;
    if (!n.split) { n.used = this.tick; this.request(n, d, size, home); return (n.state === 'ready' && this.dress(n)) || this.hold(n); }
    n.kids ??= [0, 1, 2, 3].map((i) => this.node(n.z + 1, n.x * 2 + (i & 1), n.y * 2 + (i >> 1), n));
    let all = true;
    // Sharper ground can only appear once all four quarters are there, so the quarters around the camera go first at every level.
    for (const k of n.kids) all = this.plan(k, d === 0) && all;
    // The picture of the wider piece is kept as well. It stands in when a quarter is missing after you looked away, and without it nothing at all could be shown there.
    if (n.img) n.img.used = this.tick; if (all) return true;
    n.used = this.tick; this.request(n, d, size, home);
    return n.state === 'ready' && this.dress(n);
  }

  private draw(n: Node): void {
    // A piece without a picture never replaces quarters that have one: one missing quarter would otherwise wipe out all the ground there is.
    if ((n.split && (this.whole(n) || !n.img || n.img.gone)) || n.state !== 'ready') { if (n.kids) for (let i = 0; i < 4; i++) this.draw(n.kids[i]); return; }
    n.shown = this.tick; if (!this.visible(n)) return;
    const m = n.mesh!, e = m.matrixWorld.elements, shape = light.on && n.coarse ? this.rough : this.index; if (m.geometry.index !== shape) m.geometry.setIndex(shape);
    e[12] = n.center[0] - this.cam[0]; e[13] = n.center[1] - this.cam[1]; e[14] = n.center[2] - this.cam[2];
    // Nearest first, so hills in front hide what is behind them before it is painted.
    m.renderOrder = 1 + Math.max(0, Math.sqrt(e[12] * e[12] + e[13] * e[13] + e[14] * e[14]) - n.radius); this.group.children.push(m); this.stats.drawn++;
  }
  private covered(n: Node): boolean {
    if (n.seen !== this.tick) return false; if (n.far === this.tick) return true;
    if (n.state === 'ready' && n.img) return true;
    return this.whole(n);
  }
  /** All four quarters have something to show. */
  private whole(n: Node): boolean { const k = n.kids; return !!k && this.covered(k[0]) && this.covered(k[1]) && this.covered(k[2]) && this.covered(k[3]); }

  update(camEcef: V3, camLla: Lla, camera: THREE.PerspectiveCamera): void {
    // A fixed share of each frame, so a slow computer loads scenery as quickly as a fast one.
    this.tick++; const now = performance.now(), gap = now - this.lastAt, uploadBudgetMs = this.rush ? (MOBILE ? clamp(gap * 0.4, 10, 26) : clamp(gap * 0.5, 12, 60)) : MOBILE ? 2.5 : clamp(gap * 0.13, 2, 5); this.lastAt = now;
    this.cam = camEcef; this.camH = camLla.h; this.cx = mercX(camLla.lon); this.cy = mercY(clamp(camLla.lat, -1.48, 1.48)); this.cosLat = Math.cos(camLla.lat);
    this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv, camera.coordinateSystem, camera.reversedDepth);
    // Uploads are rationed twice, by time here and by work for the graphics chip, so new scenery never costs a visible hitch.
    const t0 = performance.now(); let share = this.rush ? 12 : MOBILE ? 1 : clamp(gap / 12, 1, 2.5);
    while (this.uploads.length && share > 0 && performance.now() - t0 < uploadBudgetMs) { const u = this.uploads.shift()!; share -= u.cost; u.put(); }
    // Only what is on screen hangs in the scene, so the pieces held ready behind the camera cost nothing to walk past.
    this.group.children.length = 0; this.wanted.length = 0; this.stats.drawn = 0;
    this.plan(this.root);
    this.draw(this.root);
    this.wanted.sort((a, b) => a.prio - b.prio);
    for (const n of this.wanted) {
      if (this.inflight >= (this.rush ? 48 : MOBILE ? 8 : 14)) break;
      const over = Math.max(n.z - TERRAIN.heightMaxZoom, 0), z = Math.min(n.z, TERRAIN.imageryMaxZoom); this.image(z, n.x >> (n.z - z), n.y >> (n.z - z)); // The picture travels at the same time as the heights.
      n.id = this.nextId++; n.state = 'loading'; this.byId.set(n.id, n); this.inflight++;
      this.workerFor(n.z - over, n.x >> over, n.y >> over).postMessage({ id: n.id, z: n.z, x: n.x, y: n.y });
    }
    this.stats.loading = this.inflight + this.uploads.length + this.wanted.length; this.stats.textures = this.images.size + this.slopes.size;
    if (this.tick % 120 === 0) this.evict(); if (MOBILE && this.tick % 30 === 0 && this.images.size > HELD) this.trim();
  }

  /** Matches the amount of ground to the processor: less when it falls behind, more again once it has kept up for a while. */
  ease(cpu: number, gap: number, every = FULL): void {
    const k = every / FULL;
    if (cpu > 13 * k && gap > 18 * k && this.detail > this.least) { this.detail = Math.max(this.least, this.detail - (cpu > 26 * k ? 0.25 : 0.12)); this.most = Math.max(Math.min(1.1, this.most), this.most - 0.06); this.easy = 0; }
    else if (cpu < 9 * k && gap < 17.5 * k && this.detail < this.most && ++this.easy > 6) { this.detail = Math.min(this.most, this.detail + 0.05); this.easy = 0; }
  }

  private evict(): void {
    // About seven seconds without being needed, whatever the frame rate.
    const now = performance.now(), old = this.tick - clamp(Math.round((7000 * 120) / Math.max(now - this.swept, 1)), 120, 420); this.swept = now;
    const walk = (n: Node): boolean => {
      if (n.kids && n.kids.map(walk).every(Boolean)) n.kids = null;
      if (n.used > old || n.z < 6 || n.kids || n.state === 'loading') return false;
      if (n.mesh) { n.mesh.geometry.deleteAttribute('uv'); n.mesh.geometry.setIndex(null); n.mesh.geometry.dispose(); (n.mesh.material as THREE.Material).dispose(); n.mesh = null; this.stats.tiles--; }
      n.state = 'none'; n.img = null; n.sharp = false; n.slope = null; n.heights = null;
      return true;
    };
    walk(this.root);
    for (const [k, t] of this.images) if (t.used < old && !t.busy) { t.gone = true; t.tex?.dispose(); this.images.delete(k); }
    for (const [k, s] of this.slopes) if (s.used < old) { s.gone = true; s.tex.dispose(); this.slopes.delete(k); }
  }
  /** What was out of view the longest goes first, so looking around and back finds the ground still sharp. */
  private trim(): void {
    const spare = [...this.images].filter(([, t]) => !t.busy && t.used < this.tick - 20).sort((a, b) => a[1].used - b[1].used); let over = this.images.size - HELD;
    for (const [k, t] of spare) { if (over-- <= 0) break; t.gone = true; t.tex?.dispose(); this.images.delete(k); }
  }

  /** Ground height in metres from the sharpest loaded tile, or null before anything has loaded. */
  heightAt(lat: number, lon: number): number | null {
    let n: Node | null = this.root, best: Node | null = null;
    const fx = mercX(lon), fy = mercY(lat);
    while (n) {
      if (n.heights) best = n;
      if (!n.kids) break;
      const s: number = 2 ** (n.z + 1), ix: number = Math.floor(fx * s) - n.x * 2, iy: number = Math.floor(fy * s) - n.y * 2;
      n = n.kids[clamp(ix, 0, 1) + clamp(iy, 0, 1) * 2];
    }
    if (!best) return null;
    const s = 2 ** best.z, u = clamp((fx * s - best.x) * GRID, 0, GRID - 1e-6), v = clamp((fy * s - best.y) * GRID, 0, GRID - 1e-6);
    const i = u | 0, j = v | 0, a = u - i, b = v - j, N = GRID + 1, k = j * N + i, h = best.heights!;
    const hh = a + b < 1 ? h[k] + (h[k + 1] - h[k]) * a + (h[k + N] - h[k]) * b : h[k + N + 1] + (h[k + N] - h[k + N + 1]) * (1 - a) + (h[k + 1] - h[k + N + 1]) * (1 - b);
    return flatten(lat, lon, hh);
  }

  /** Whether there is sea or a lake here. */
  waterAt(lat: number, lon: number): boolean {
    const fx = mercX(lon), fy = mercY(lat); let n: Node | null = this.root, at: Node | null = null; while (n) { if (n.slope && !n.slope.gone) at = n; if (!n.kids) break; const s: number = 2 ** (n.z + 1); n = n.kids[clamp(Math.floor(fx * s) - n.x * 2, 0, 1) + clamp(Math.floor(fy * s) - n.y * 2, 0, 1) * 2]; }
    if (!at) return false; const [z, x, y] = at.slopeKey.split('/').map(Number), s = 2 ** z, i = clamp(Math.floor((fx * s - x) * SLOPE_SIZE), 0, SLOPE_SIZE - 1), j = clamp(Math.floor((fy * s - y) * SLOPE_SIZE), 0, SLOPE_SIZE - 1); return (at.slope!.tex.image.data as Uint8Array)[(j * SLOPE_SIZE + i) * 4 + 3] > 127;
  }

  /** Detail of the ground being drawn at a point, or -1. A coarse stand-in can still cover sharper ground that has already loaded. */
  drawnZoom(lat: number, lon: number): number {
    let n: Node = this.root;
    const fx = mercX(lon), fy = mercY(lat);
    for (;;) {
      if (n.shown === this.tick) return n.img ? n.z : -1;
      if (!n.kids) return -1;
      const s = 2 ** (n.z + 1);
      n = n.kids[clamp(Math.floor(fx * s) - n.x * 2, 0, 1) + clamp(Math.floor(fy * s) - n.y * 2, 0, 1) * 2];
    }
  }
}
