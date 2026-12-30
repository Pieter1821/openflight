import * as THREE from 'three';
import { llaToEcef, type V3 } from '../sim/geo.ts';
import { BULK, type Item } from '../game/ground.ts';
import { GROUND_VS, groundUniforms } from './groundLight.ts';
import { OWN, type Shape } from './lifeModels.ts';

/* Every kind of person or vehicle is one mesh with its colours in the points, drawn as often as needed in one go. */
const HEAD = /* glsl */ `in vec3 at; in vec4 turn; in vec4 how; uniform mat4 viewMatrix,projectionMatrix;`;
const VS = GROUND_VS + HEAD + /* glsl */ `
in vec3 position,normal,color; uniform float uUnit; out vec3 vRel,vN,vC,vSun,vSky;
void main(){
  vec3 p=position*uUnit, n=normal, c=color*color; float w=turn.z;
  /* Legs and arms swing with the stride. The left leg goes with the right arm. */
  if(w>0.){ float a=-sin(w*3.9)*clamp(p.y*14.,-1.,1.), leg=max(0.,.92-p.z), arm=abs(p.y)>.21?max(0.,min(1.38-p.z,.7))*step(.6,p.z):0.; p.x+=a*leg*.36-a*arm*.4; p.z+=abs(cos(w*3.9))*.025-leg*abs(a)*.02; }
  if(how.x>.5&&p.z>.98&&p.z<1.46&&abs(p.y)<.27) c=p.z>1.12&&p.z<1.19?vec3(.7):vec3(.95,.23,.01);
  if(how.y>.5&&c.b>.06&&c.b>2.2*c.r&&c.b>1.6*c.g&&p.z>2.2) c=vec3(.02,.12,1.)*(1.+34.*step(.5,fract(uTime*1.9+p.y*.31+turn.w)));
  vec3 f=uNorth*turn.x+uEast*turn.y, r=uEast*turn.x-uNorth*turn.y; vRel=at+(f*p.x+r*p.y+uUp*p.z)*how.z; vN=f*n.x+r*n.y+uUp*n.z; vC=c;
  float cs; vSun=sunOn(vRel,cs); vSky=uSkyIrr*(.55+.45*cs)*mix(.62,1.,smoothstep(0.,1.4,p.z)); gl_Position=projectionMatrix*viewMatrix*vec4(vRel,1.);
}`;
const FS = GROUND_VS + /* glsl */ `
in vec3 vRel,vN,vC,vSun,vSky; out vec4 o;
void main(){ vec3 n=normalize(vN), V=normalize(-vRel); if(dot(n,V)<0.) n=-n; float up=dot(n,uUp); vec3 c=vC/PI*(vSun*max(0.,dot(n,uSun))+vSky*(.95+.2*up)+vSun*.045)+vC*lampOn(vRel,n)+vC*uDark*vec3(1.,.84,.6)*(.16+.12*up);
  /* Glass and paint shine a little. */ vec3 H=normalize(V+uSun); c+=vSun*pow(max(0.,dot(n,H)),60.)*.05; o=vec4(c,1.); }`;
/* The shade under each of them. */
const SHADE_VS = GROUND_VS + HEAD + /* glsl */ `
in vec3 position; out vec2 vP; out float vK;
void main(){ float el=dot(uSun,uUp), cs; vec3 f=uNorth*turn.x+uEast*turn.y, r=uEast*turn.x-uNorth*turn.y, sd=uSun-uUp*el, L=sunOn(at,cs); float tall=how.w, sun=smoothstep(.02,.12,el)*cs; vec3 slip=-sd/max(el,.35)*tall*.5*sun; vP=position.xy;
  vK=how.z*(.38+.3*sun)*(1.-uOver.w); vec3 p=at+f*position.x*(turn.w)+r*position.y*(how.x)+slip+uUp*.05; p+=slip*sign(dot(f*position.x*turn.w+r*position.y*how.x,slip))*.8; vec4 v=viewMatrix*vec4(p,1.); v.xyz*=1.-min(.03,.5/max(length(p),1.)); gl_Position=projectionMatrix*v; }`;
const SHADE_FS = /* glsl */ `precision highp float; precision highp sampler2D; in vec2 vP; in float vK; out vec4 o; void main(){ vec2 q=abs(vP); float r=length(max(q-.45,0.))/.55; if(r>1.) discard; o=vec4(vec3(1.-vK*(1.-smoothstep(.2,1.,r))),1.); }`;
export const LIFE_SHADERS: [string, string][] = [[VS, FS], [SHADE_VS, SHADE_FS]];

const UNIT = 32767 / 2000, TALL: Record<string, number> = { bus: 3, tender: 3.2, ambulance: 2.6, stairs: 2.2, cart: 2, loader: 1.6, tug: 1.3, tractor: 1.4, heli: 2.2, cone: 0.5 };
interface Kind { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; n: number; room: number; at: THREE.InstancedBufferAttribute; turn: THREE.InstancedBufferAttribute; how: THREE.InstancedBufferAttribute }

/** Draws the people and vehicles at the gates. The models are fetched the first time they are needed. */
export class Life {
  readonly group = new THREE.Group(); /** How far people are drawn, in metres. Vehicles go three times as far. */ reach = 420; readonly stats = { drawn: 0 };
  private kinds = new Map<string, Kind>(); private state: 'none' | 'busy' | 'ready' | 'failed' = 'none'; private skin = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide, uniforms: { ...groundUniforms(), uUnit: { value: UNIT } } });
  private dark = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: SHADE_VS, fragmentShader: SHADE_FS, uniforms: groundUniforms(), side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  private url: string;
  constructor(url = '/models/apron.bin') { this.url = url; this.group.visible = false; }

  private add(name: string, geo: THREE.InstancedBufferGeometry, skin: THREE.Material): Kind { const mesh = new THREE.Mesh(geo, skin); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = skin === this.dark ? 0.35 : 0.3; this.group.add(mesh); const k = { mesh, geo, n: 0, room: 0 } as unknown as Kind; this.room(k, 8); this.kinds.set(name, k); return k; }
  private room(k: Kind, n: number): void { k.room = n; const old = k.at ? [k.at, k.turn, k.how] : []; k.at = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); k.turn = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); k.how = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); [k.at, k.turn, k.how].forEach((a, i) => { if (old[i]) (a.array as Float32Array).set(old[i].array as Float32Array); a.setUsage(THREE.DynamicDrawUsage); k.geo.setAttribute(['at', 'turn', 'how'][i], a); }); if (old.length) k.geo.dispose(); }
  private async load(): Promise<void> {
    this.state = 'busy'; const own = (s: Shape): THREE.InstancedBufferGeometry => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(s.p.map((v) => v / UNIT), 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(s.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(s.c, 3)); g.setIndex(s.i); return g; };
    for (const [name, make] of Object.entries(OWN)) this.add(name, own(make()), this.skin); const card = new THREE.InstancedBufferGeometry(); card.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); card.setIndex([0, 1, 2, 0, 2, 3]); this.add('shade', card, this.dark);
    try {
      const r = await fetch(this.url); if (!r.ok) throw new Error(String(r.status)); const b = await r.arrayBuffer(), n = new DataView(b).getUint32(0, true), list = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))) as { name: string; v: number; n: number; i: number; m: number }[], V = list.reduce((s, h) => s + h.n, 0), M = list.reduce((s, h) => s + h.m, 0), at = 4 + n, pos = new Int16Array(b, at, V * 3), ix = new Uint16Array(b, at + V * 6, M), nor = new Int8Array(b, at + V * 6 + M * 2, V * 3), col = new Uint8Array(b, at + V * 9 + M * 2, V * 3);
      for (const h of list) { const g = new THREE.InstancedBufferGeometry(), pad = (src: Int8Array | Uint8Array) => { const out = src instanceof Int8Array ? new Int8Array(h.n * 4) : new Uint8Array(h.n * 4); for (let i = 0; i < h.n; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = src[(h.v + i) * 3 + k]; return out; }, wide = new Int16Array(h.n * 4); for (let i = 0; i < h.n; i++) for (let k = 0; k < 3; k++) wide[i * 4 + k] = pos[(h.v + i) * 3 + k]; g.setAttribute('position', new THREE.BufferAttribute(wide, 4, true)); g.setAttribute('normal', new THREE.BufferAttribute(pad(nor), 4, true)); g.setAttribute('color', new THREE.BufferAttribute(pad(col), 4, true)); g.setIndex(new THREE.BufferAttribute(ix.slice(h.i, h.i + h.m), 1)); this.add(h.name, g, this.skin); }
    } catch { /* The vehicles made here still work without the file. */ } this.state = 'ready';
  }

  update(items: Item[], cam: V3, ground: (lat: number, lon: number) => number): void {
    this.group.visible = items.length > 0; this.stats.drawn = 0; if (!items.length) return; if (this.state === 'none') void this.load(); if (this.state !== 'ready') return; for (const k of this.kinds.values()) k.n = 0; const shade = this.kinds.get('shade')!;
    for (const i of items) {
      const k = this.kinds.get(i.kind); if (!k || i.size <= 0.01) continue; const h = ground(i.lat, i.lon) + i.up, p = llaToEcef(i.lat, i.lon, h), x = p[0] - cam[0], y = p[1] - cam[1], z = p[2] - cam[2], d = Math.hypot(x, y, z), car = BULK[i.kind]; if (d > (car ? this.reach * 3 : this.reach)) continue;
      const c = Math.cos(i.hdg), s = Math.sin(i.hdg); this.put(k, x, y, z, c, s, i.walk > 0 ? (i.walk % 1.6110731) + 0.001 : 0, (i.lat * 1e6) % 1, i.vest ? 1 : 0, i.flash ? 1 : 0, i.size, 0); if (d < 260 || car) this.put(shade, x, y, z, c, s, 0, car ? car[0] + 0.25 : 0.32, car ? car[1] + 0.25 : 0.32, 0, i.size, i.up ? 0 : TALL[i.kind] ?? 1.7); this.stats.drawn++;
    }
    for (const k of this.kinds.values()) { k.geo.instanceCount = k.n; k.mesh.visible = k.n > 0; if (k.n) for (const a of [k.at, k.turn, k.how]) { a.clearUpdateRanges(); a.addUpdateRange(0, k.n * a.itemSize); a.needsUpdate = true; } }
  }
  private put(k: Kind, x: number, y: number, z: number, c: number, s: number, walk: number, w: number, a: number, b: number, size: number, tall: number): void { if (k.n >= k.room) this.room(k, k.room * 2); const i = k.n++; k.at.setXYZ(i, x, y, z); k.turn.setXYZW(i, c, s, walk, w); k.how.setXYZW(i, a, b, size, tall); }
}
