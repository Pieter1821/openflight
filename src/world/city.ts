import * as THREE from 'three';
import { budgetOf, type Budget } from '../game/device.ts';
import { FULL } from '../game/pace.ts';
import { clamp, type Lla, type V3 } from '../sim/geo.ts';
import { GROUND_HEAD, GROUND_VS, LIT_VS, groundUniforms } from '../render/groundLight.ts';
import { TOWN_GLSL } from '../render/townLight.ts';
import { leaner, overSky, pick, shared, thrift } from '../render/shared.ts';
import { TALL, cityAt, piecesNear, realAt, worth, type CityAsk, type CityMesh, type CityReply } from './cityData.ts';

/* What the corners hand over is packed into three groups of four. With a few more than that, the same city took twice as long to draw on a built-in graphics chip. */
/** Shadows of buildings are drawn up to here, in metres. */ const SHADE_FAR = 2600;
const VS = LIT_VS + /* glsl */ `
#ifndef LITE
precision highp float; precision highp sampler2D; uniform vec3 uUp,uEast,uNorth;
#endif
in vec3 position; in vec4 face,tint,uv; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform vec2 uShow; uniform vec2 uRise; out vec4 vP,vQ; flat out vec4 vT;
void main(){
  vec2 m=uv.xy*.05; float vH=tint.a*510.; vT=vec4(tint.rgb*tint.rgb,face.w); vec4 w=modelMatrix*vec4(position,1.);
  /* Measured to the middle of each building, so it comes and goes as a whole. */
  vec3 c=modelMatrix[3].xyz+(uEast*uv.z+uNorth*uv.w)*.05; float d=length(c-uUp*max(0.,dot(c,uUp)));
  /* Small buildings sink into the ground first as you fly away, and rise again as you come closer, so nothing ever pops up. */
  float tall=step(${TALL.toFixed(1)},vH+.6), far=mix(uShow.x*mix(.3,1.,smoothstep(3.,${TALL.toFixed(1)},vH)),uShow.y,tall), k=(1.-smoothstep(far*.84,far,d))*mix(uRise.y,uRise.x,tall);
  w.xyz-=uUp*(max(m.y,0.)+5.)*(1.-k); vP=vec4(w.xyz,m.x); vQ=vec4(face.xyz/127.,m.y); bring(w.xyz); gl_Position=k<=0.?vec4(2.,2.,2.,1.):projectionMatrix*viewMatrix*w;
}`;
const FS = GROUND_HEAD + /* glsl */ `
in vec4 vP,vQ; flat in vec4 vT; uniform mat4 modelMatrix; uniform vec2 uLate; out vec4 o;
${TOWN_GLSL}
void main(){
  vec3 vRel=vP.xyz, vN=vQ.xyz, vC=vT.rgb; vec2 vM=vec2(vP.w,vQ.w); float vK=vT.w;
  vec3 n=normalize(vN), V=normalize(-vRel), alb=vC; float cs; vec3 L=sunOn(vRel,cs); vec2 f=max(fwidth(vM),vec2(1e-3)); float sunny=max(0.,dot(n,uSun)), up=dot(n,uUp);
  if(vK<.5){ /* Roofs: the colour the satellite sees, with some dirt up close. */
    float dist=length(vRel), near=1.-smoothstep(150.,1400.,dist); vec3 at=vRel-modelMatrix[3].xyz; vec2 p=vec2(dot(at,uEast),dot(at,uNorth)); 
#ifdef LITE
    alb*=1.+near*(texture(uDetail,p/17.).r-.5)*.6;
#else
    alb*=1.+near*((texture(uDetail,p/31.).r-.5)*.4+(texture(uDetail,p/5.3).g-.5)*.3);
#endif
    if(up<0.) alb*=.35;
    vec3 c=alb/PI*(L*sunny+uSkyIrr*(.84+.16*cs)*(.75+.45*max(up,0.)))+alb*lampOn(vRel,n); c+=alb*vec3(1.,.8,.55)*uDark*.05;
#ifndef LITE
    if(uTownK.x>0.) c+=alb*townAt(vRel)*.3; /* The street lamps below, thrown back by walls and air. */
#endif
    o=vec4(c,1.); return;
  }
  bool glass=vK>1.5&&vK<2.5; float seed=floor(vC.x*977.+vC.y*431.), kind=hash(vec2(seed,5.)); /* Separate windows, long bands, or tall narrow ones. */
  vec2 g=glass?vec2(2.6,3.9):vec2(3.4,3.2+.5*hash(vec2(seed,9.))), half2=glass?vec2(1.24,kind<.5?1.86:1.3):kind<.45?vec2(.62+.5*kind,.72):kind<.75?vec2(1.7,.7):vec2(.55,1.25), q=fract(vM/g)*g; float px=max(f.x/g.x,f.y/g.y), away=smoothstep(.3,.9,px), all=4.*half2.x*half2.y/(g.x*g.y), w=vK>2.5?0.:mix(box(q,g*vec2(.5,.52),half2,f*1.7),all,away) /* Soft edges, or the edge smoothing turns small windows into crosses. */*step(.01,vM.y);
  /* From far away several windows share a light, so a city keeps sparkling and does not turn into an even glow. */
  vec3 room=vec3(0.); if(uDark>.01&&w>.004){ float lump=exp2(ceil(max(0.,log2(px*2.2)))); vec2 cell=floor(vM/(g*lump)); float r1=hash(cell+seed), lit=glass?step(1.-.34*uLate.x,r1)*.8:step(1.-.3*uLate.x,r1), warm=hash(cell*1.7+seed+3.); room=mix(vec3(1.,.6,.25),vec3(1.,.86,.66),warm*.8)*lit*uDark*(glass?.4:.56)*(.45+.55*hash(cell+seed+11.)); }
#ifndef LITE
  alb*=.93+.12*texture(uDetail,vM/9.).r;
#endif
  float street=smoothstep(0.,16.,vM.y); /* The sunny ground throws warm light back up, or every wall in the shade would be as blue as the sky. */
  vec3 sky=(uSkyIrr*(.34+.3*up+.16*cs)+(L*max(0.,dot(uSun,uUp))+uSkyIrr)*vec3(.17,.145,.115))*(.62+.38*street), wall=alb/PI*(L*sunny+sky)+alb*lampOn(vRel,n);
  /* Street lamps warm the lowest floors at night. */
  wall+=alb*vec3(1.,.66,.34)*uDark*uLate.y*(uTownK.x>0.?.34:.2)*exp(-max(vM.y,0.)/7.);
  if(w>.004){
    /* Far away nobody sees what a window mirrors, only that it is bluish. */
    vec3 S=uSkyIrr*.3;
#ifndef LITE
    if(away<.99||glass)
#else
    if(glass)
#endif
    { vec3 R=reflect(-V,n); R=normalize(R+uUp*max(0.,.03-dot(R,uUp))); S=skyLookup(R)*uSunE; } float F=.05+.95*pow(1.-max(0.,dot(n,V)),5.); vec3 tone=glass?vC*1.6:vec3(.05,.065,.075);
    vec3 pane=tone/PI*(uSkyIrr*.8+L*sunny*.35)+mix(S,vec3(dot(S,vec3(.33))),.35)*clamp(F+(glass?.16:.05),0.,1.)*(.55+.45*street)+room; wall=mix(wall,pane,w);
  }
  o=vec4(wall,1.);
}`;
/* The same buildings pressed flat onto the ground, away from the sun. How dark it gets goes into the picture's fourth channel, which solid ground has no other use for: there the darkest one wins, so shadows that cross do not add up. */
const SHADE_VS = GROUND_VS + /* glsl */ `
in vec3 position; in vec4 tint,uv; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform vec2 uShow,uRise; out float vK;
void main(){
  float el=dot(uSun,uUp), high=max(uv.y*.05,0.); vec4 w=modelMatrix*vec4(position,1.); vec3 c=modelMatrix[3].xyz+(uEast*uv.z+uNorth*uv.w)*.05; float d=length(c-uUp*max(0.,dot(c,uUp))), far=min(uShow.x*.55,${SHADE_FAR.toFixed(1)}), k=(1.-smoothstep(far*.7,far,d))*mix(uRise.y,uRise.x,step(${TALL.toFixed(1)},tint.a*510.+.6))*smoothstep(.05,.16,el);
  if(k<=.01){ gl_Position=vec4(2.,2.,2.,1.); return; } w.xyz+=uUp*(uv.y*-.05+.25)-(uSun-uUp*el)*high/max(el,.14); vK=k*.72*cloudShadow(c)*ridge(c)*(1.-uOver.w);
  vec4 v=viewMatrix*w; v.xyz*=1.-min(.03,1.2/max(length(v.xyz),1.)+.0012); gl_Position=projectionMatrix*v;
}`;
const SHADE_FS = 'precision highp float; precision highp sampler2D; in float vK; out vec4 o; void main(){ o=vec4(0.,0.,0.,1.-vK); }';
/* Red lamps that warn aircraft. The tallest buildings have flashing ones. */
const TOP_VS = /* glsl */ `precision highp float; precision highp sampler2D; in vec4 position; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform vec2 uShow,uRise; uniform vec3 uUp; uniform float uPx,uDark,uTime; out vec3 vC;
void main(){
  vec4 w=modelMatrix*vec4(position.xyz,1.), v=viewMatrix*w; float d=length(w.xyz), flat1=length(w.xyz-uUp*max(0.,dot(w.xyz,uUp))), seed=fract(position.x*.137+position.y*.071), px=uPx*2.2/max(d,1.), big=clamp(px,2.,8.), beat=position.w>140.?.12+.88*smoothstep(.55,.8,sin(6.283*fract(uTime*.6+seed))):.8;
  float a=uDark*beat*pow(min(1.,px/big),.65)*step(flat1,uShow.y*.84)*step(.98,uRise.x); vC=vec3(1.,.035,.015)*a*2.2; v.xyz*=.994; gl_Position=a<.004?vec4(2.,2.,2.,1.):projectionMatrix*v; gl_PointSize=big*2.6;
}`;
const TOP_FS = 'precision highp float; precision highp sampler2D; in vec3 vC; out vec4 o; void main(){ float r=length(gl_PointCoord-.5)*2.; if(r>1.) discard; float g=1.-r; o=vec4(vC*(exp(-r*r*7.)+.06*g*g),1.); }';
export const CITY_SHADERS: [string, string][] = [[VS, FS], [SHADE_VS, SHADE_FS], [TOP_VS, TOP_FS]];

type Helper = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((e: MessageEvent<CityReply>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
interface Piece { mesh: THREE.Mesh | null; shade: THREE.Mesh | null; /** Red lamps on the tallest. */ tops: THREE.Points | null; tall: boolean; at: V3; upTo: CityMesh['upTo']; show: THREE.Vector2; rise: THREE.Vector2; used: number }
const BUSY = 2;

/** The buildings of the three cities that have them. They come in pieces of about two kilometres, only near a city, and the flight never waits for them. */
export class City {
  readonly group = new THREE.Group(); on = true; /** Buildings throw shadows on the ground. */ shades = true; /** Red lamps on tall buildings. */ beacons = true; private px = { value: 800 }; /** How far to draw everything, how far the skyline, and the lowest building worth drawing, in metres. */ reach = budgetOf('medium', false).city;
  fit(reach: Budget['city']): void { if (reach.low !== this.reach.low) { for (const p of this.pieces.values()) this.drop(p); this.pieces.clear(); this.ready.length = 0; } this.reach = reach; }
  /** Share of the distance that is drawn. Comes down by itself when the computer falls behind. */ share = 1; readonly stats = { pieces: 0, buildings: 0, triangles: 0, waiting: 0 };
  private helper: Helper | null = null; private pieces = new Map<string, Piece>(); private busy = new Set<string>(); private later = new Map<string, number>(); private ready: CityReply[] = []; private missed = 0; private easy = 0; private tick = 0; private lastAt = 0; private wanted: ReturnType<typeof piecesNear> = []; private spawn: () => Helper; private now: () => number;
  /** A graphics chip gets ready for a new kind of shape when it draws the first one, which takes a moment. This one is empty and is drawn behind the loading screen. */ private first: Piece | null;
  constructor(spawn: () => Helper = () => new Worker(new URL('./city.worker.ts', import.meta.url), { type: 'module' }), now: () => number = () => performance.now()) { this.spawn = spawn; this.now = now; const p = this.first = this.build({ pos: new Float32Array(9), face: new Int8Array(12), tint: new Uint8Array(12), uv: new Int16Array(12), index: new Uint32Array([0, 1, 2]), upTo: [], center: [0, 0, 0], radius: 0, count: 0 }, true); p.mesh!.frustumCulled = false; p.show.set(1e9, 1e9); p.rise.set(1, 1); }

  update(cam: V3, at: Lla, rush = false, ppr = 800): void {
    this.px.value = ppr;
    const now = this.now(), dt = clamp((now - this.lastAt) / 1000, 0, 0.1); this.lastAt = now; this.tick++; const all = this.reach.all * this.share, far = this.reach.far * (0.5 + 0.5 * this.share);
    if (this.tick % 12 === 1 || rush) this.plan(at, all, far, now); if (this.first && this.tick > 2) { this.drop(this.first); this.first = null; } if (!this.pieces.size && !this.ready.length) { this.group.visible = this.first !== null; Object.assign(this.stats, { pieces: 0, buildings: 0, triangles: 0, waiting: this.busy.size }); return; }
    // One piece a picture at most, so a new part of the city never costs a visible hitch.
    if (this.ready.length && (rush || this.tick % 3 === 0)) this.put(this.ready.shift()!); this.group.visible = true; let count = 0, tri = 0;
    for (const [key, p] of this.pieces) {
      if (!p.mesh) continue; const m = p.mesh, d = Math.hypot(p.at[0] - cam[0], p.at[1] - cam[1], p.at[2] - cam[2]) - m.geometry.boundingSphere!.radius; m.position.set(p.at[0] - cam[0], p.at[1] - cam[1], p.at[2] - cam[2]); m.visible = d < far; if (p.tops) { p.tops.visible = m.visible && this.beacons && shared.uDark.value > 0.02; p.tops.position.copy(m.position); } if (!m.visible) { p.shade!.visible = false; continue; }
      p.rise.x = Math.min(1, p.rise.x + dt / 1.4); p.rise.y = Math.min(1, p.rise.y + dt / 1.4); p.show.set(all, this.wide(key) ? far : all); let h = TALL; while (h > 0 && worth(h + 1) * all > d) h--; const use = p.upTo[h]; m.renderOrder = 0.5 + Math.max(d, 0) * 1e-6; /* Closest first, so what is behind it costs less. */ m.geometry.setDrawRange(0, use); m.visible = use > 0; if (use) { count += m.userData.count as number; tri += use / 3; } const s = p.shade!; s.visible = m.visible && this.shades && d < Math.min(all * 0.55, SHADE_FAR); s.position.copy(m.position);
    }
    this.stats.pieces = this.pieces.size; this.stats.buildings = count; this.stats.triangles = tri; this.stats.waiting = this.busy.size + this.ready.length;
  }
  private cores = new Set<string>(); private wide(key: string): boolean { return this.cores.has(key); }

  private plan(at: Lla, all: number, far: number, now: number): void {
    /* A key of its own for the airport alone, so switching brings the other version. */ this.wanted = piecesNear(at.lat, at.lon, all, far); if (!this.on) this.wanted = this.wanted.filter((w) => realAt(w.x, w.y)).map((w) => ({ ...w, key: `${w.key}/bare` })); if (this.wanted.length && at.h > 9000) this.wanted = []; this.cores.clear(); for (const w of this.wanted) { if (w.core) this.cores.add(w.key); const p = this.pieces.get(w.key); if (p) p.used = now; }
    for (const w of this.wanted) {
      if (this.busy.size >= BUSY) break; const p = this.pieces.get(w.key); if ((p && (!p.tall || w.tall)) || this.busy.has(w.key) || this.ready.some((r) => r.key === w.key) || (this.later.get(w.key) ?? 0) > now) continue; this.later.delete(w.key); this.busy.add(w.key); this.hire().postMessage({ key: w.key, x: w.x, y: w.y, tall: w.tall, low: this.reach.low, ...(this.on ? {} : { bare: true }) } satisfies CityAsk);
    }
    // A piece stays for a while after it is left behind, in case you turn back.
    for (const [k, p] of this.pieces) if (now - p.used > (this.on ? 20000 : 0)) { this.drop(p); this.pieces.delete(k); }
    if (this.helper && !this.busy.size && !this.wanted.length && !this.pieces.size && !cityAt(at.lat, at.lon, 40)) { this.helper.terminate(); this.helper = null; }
  }
  private hire(): Helper {
    if (this.helper) return this.helper; const h = this.helper = this.spawn();
    h.onmessage = ({ data: r }) => { this.busy.delete(r.key); if (r.ok) { this.missed = 0; this.ready.push(r); return; } this.wait(r.key); };
    // A helper that cannot start leaves the city flat, and is tried again a minute later.
    h.onerror = () => { h.terminate(); this.helper = null; for (const k of this.busy) this.later.set(k, this.now() + 60000); this.busy.clear(); }; return h;
  }
  private wait(key: string): void { this.missed++; this.later.set(key, this.now() + Math.min(5000 * 1.7 ** Math.min(this.missed, 6), 90000)); }

  private put(r: CityReply): void {
    if (!r.ok) return; const old = this.pieces.get(r.key), piece = this.build(r.mesh, r.tall); if (old?.mesh) piece.rise.x = old.rise.x; if (old) this.drop(old); this.pieces.set(r.key, piece);
  }
  private build(M: CityMesh | null, tall: boolean): Piece {
    const piece: Piece = { mesh: null, shade: null, tops: null, tall, at: M?.center ?? [0, 0, 0], upTo: M?.upTo ?? [], show: new THREE.Vector2(), rise: new THREE.Vector2(), used: this.now() };
    if (M) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(M.pos, 3)); g.setAttribute('face', new THREE.BufferAttribute(M.face, 4)); g.setAttribute('tint', new THREE.BufferAttribute(M.tint, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(M.uv, 4)); g.setIndex(new THREE.BufferAttribute(M.pos.length / 3 > 65535 ? M.index : new Uint16Array(M.index), 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), M.radius);
      const m = piece.mesh = new THREE.Mesh(g, leaner(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, uniforms: { ...groundUniforms(), ...pick('uLate', 'uTownA', 'uTownB', 'uTownE', 'uTownN', 'uTownK', 'uTownFar', 'uTownHue'), uShow: { value: piece.show }, uRise: { value: piece.rise } } }))); m.userData.count = M.count; this.group.add(m);
      const s = piece.shade = new THREE.Mesh(g, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: SHADE_VS, fragmentShader: SHADE_FS, side: THREE.DoubleSide, uniforms: { ...groundUniforms(), uShow: { value: piece.show }, uRise: { value: piece.rise } }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.MinEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor })); s.renderOrder = 0.2; this.group.add(s);
      if (M.tops?.length) { const t = new THREE.BufferGeometry(); t.setAttribute('position', new THREE.BufferAttribute(M.tops, 4)); t.boundingSphere = g.boundingSphere; const q = piece.tops = new THREE.Points(t, thrift(overSky(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: TOP_VS, fragmentShader: TOP_FS, uniforms: { ...pick('uUp', 'uDark', 'uTime'), uPx: this.px, uShow: { value: piece.show }, uRise: { value: piece.rise } } }), true))); q.visible = false; this.group.add(q); }
    }
    return piece;
  }
  private drop(p: Piece): void { if (!p.mesh) return; this.group.remove(p.mesh, p.shade!); p.mesh.geometry.dispose(); for (const m of [p.mesh, p.shade!]) (m.material as THREE.Material).dispose(); if (p.tops) { this.group.remove(p.tops); p.tops.geometry.dispose(); (p.tops.material as THREE.Material).dispose(); } p.mesh = p.shade = p.tops = null; }

  /** Draws less of the city when pictures take too long, and slowly more again once they do not. `gpu` is what the graphics chip spends on one, or 0 where the browser hides it: a phone that saves its battery is slow too, but not because of the city. */
  ease(gap: number, gpu = 0, every = FULL): void { const k = every / FULL; if (!this.group.visible || !this.stats.triangles) return; if (gap > 21 * k && (!gpu || gpu > 10 * k)) { this.share = Math.max(0.45, this.share * 0.86); this.easy = 0; } else if ((gap < 17.5 * k || (gpu && gpu < 8 * k)) && this.share < 1 && ++this.easy > 8) { this.share = Math.min(1, this.share + 0.06); this.easy = 0; } }
}
