import * as THREE from 'three';
import { MOBILE } from '../game/device.ts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DEG } from '../sim/geo.ts';
import { typeAt, type AircraftType, type Section } from '../sim/types.ts';
import { COMBAT, COMBAT_FNS, COMBAT_NAMES, COMBAT_SKIN, Collar, Flame, NOZZLE, numberTexture } from './jet.ts';
import { pictureFor, shellFor, type Piece, type Shell } from './shell.ts';
import { GLOW_LAYER, overSky, shared } from './shared.ts';
import { Captain, fit, type Hands } from './captain.ts';
import { DARK, Lamps, lampShape, spotsOf, type Lit, type Spots } from './lights.ts';

/** Our own aircraft, built in code from the measurements the flight model uses. Body axes: x forward, y right, z down, metres. */
type Sec = Section;
const PART = { body: 0, wing: 1, fin: 2, dark: 3, tyre: 4, metal: 5, cabin: 6, skin: 7, grey: 8, deck: 9, 'skin-fuselage': 10, 'skin-fin': 11, 'skin-wing': 12, 'skin-paint': 13, 'skin-metal': 14, 'skin-rough': 15, 'skin-glass': 16, 'skin-pod': 17 } as const;
type Part = keyof typeof PART;

const tag = (g: THREE.BufferGeometry, p: Part) => {
  const n = g.attributes.position.count; g.setAttribute('part', new THREE.BufferAttribute(new Float32Array(n).fill(PART[p]), 1));
  g.deleteAttribute('uv'); return g.index ? g : mergeGeometries([g]);
};
const cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

function mesh(rows: THREE.Vector3[][], closed: boolean): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [], n = rows[0].length;
  for (const r of rows) for (const p of r) pos.push(p.x, p.y, p.z);
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < (closed ? n : n - 1); j++) {
    const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n; idx.push(a, c, b, b, c, d);
  }
  for (const [r, flip] of [[0, false], [rows.length - 1, true]] as const) {
    const base = pos.length / 3, m = rows[r].reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(n);
    for (const p of rows[r]) pos.push(p.x, p.y, p.z);
    pos.push(m.x, m.y, m.z);
    for (let j = 0; j < n; j++) { const a = base + j, b = base + ((j + 1) % n); if (flip) idx.push(a, base + n, b); else idx.push(a, b, base + n); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
  // Make every surface face outwards, whichever way it was swept.
  let vol = 0; const P = (i: number) => new THREE.Vector3().fromArray(pos, idx[i] * 3);
  for (let i = 0; i < idx.length; i += 3) vol += P(i).dot(P(i + 1).cross(P(i + 2)));
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
  g.setIndex(idx); g.computeVertexNormals(); return g;
}

function loft(secs: Sec[], power = 2.5, ring = 36, sub = 5): THREE.BufferGeometry {
  const rows: THREE.Vector3[][] = [], at = (i: number) => secs[Math.min(Math.max(i, 0), secs.length - 1)];
  for (let i = 0; i < secs.length - 1; i++) for (let s = 0; s < sub + (i === secs.length - 2 ? 1 : 0); s++) {
    const t = s / sub, v = [0, 1, 2, 3].map((k) => cr(at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k], t));
    const row: THREE.Vector3[] = [];
    for (let j = 0; j < ring; j++) {
      const a = (j / ring) * 2 * Math.PI, c = Math.cos(a), d = Math.sin(a), e = 2 / power;
      row.push(new THREE.Vector3(v[0], Math.max(v[1], 0.01) * Math.sign(c) * Math.abs(c) ** e, (v[2] + v[3]) / 2 + ((v[3] - v[2]) / 2) * Math.sign(d) * Math.abs(d) ** e));
    }
    rows.push(row);
  }
  return mesh(rows, true);
}

interface Foil { chord: number; at: THREE.Vector3; twist: number }
/** Sweeps an airfoil between stations, keeping the part of the chord between `from` and `to`. */
function foil(st: Foil[], thick: number, camber: number, from: number, to: number, up: THREE.Vector3, origin = new THREE.Vector3()): THREE.BufferGeometry {
  const N = 14, xs: number[] = []; for (let i = 0; i <= N; i++) xs.push(from + (to - from) * (0.5 - 0.5 * Math.cos((Math.PI * i) / N)));
  const half = (x: number) => 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const mean = (x: number) => (x < 0.4 ? (camber / 0.16) * (0.8 * x - x * x) : (camber / 0.36) * (0.2 + 0.8 * x - x * x));
  return mesh(st.map((s) => {
    const p = (x: number, side: number) => { const c = (0.25 - x) * s.chord, h = (mean(x) + side * Math.max(half(x), 0.0015)) * s.chord, k = Math.cos(s.twist), l = Math.sin(s.twist); return new THREE.Vector3(c * k - h * l * 0, 0, 0).addScaledVector(up, h * k + c * l).add(s.at).sub(origin); };
    // Cut ends get their own corner points, so the flat end does not bend the shading of the skin beside it.
    const cut = (x: number, side: number, open: boolean) => (open ? [p(x, side)] : []);
    return [...xs.map((x) => p(x, 1)), ...cut(to, 1, to < 1), ...cut(to, -1, to < 1), ...[...xs].reverse().map((x) => p(x, -1)), ...cut(from, -1, from > 0), ...cut(from, 1, from > 0)];
  }), true);
}

/** The name on the airliner's side, drawn once. */
let title: THREE.CanvasTexture | null = null;
function titleTexture(): THREE.CanvasTexture {
  if (title) return title; const c = document.createElement('canvas'); c.width = 1024; c.height = 128; const g = c.getContext('2d')!; g.font = '700 118px B612, sans-serif'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText('OpenFlight', 512, 68, 1000);
  title = new THREE.CanvasTexture(c); title.anisotropy = 8; return title;
}
const LINER = /* glsl */ `
        float edge=1.0-smoothstep(-4.,-17.,b.x)*3.4, cut=1.-smoothstep(.05,.22,fw);
        pc=mix(pc,cAcc,smoothstep(edge-fw,edge+fw,b.z)); pc=mix(pc,cDark,1.-smoothstep(.05,.05+fw,abs(b.z-edge+.16)));
        vec2 tu=vec2((b.y<0.?10.2-b.x:b.x-4.2)/6.,(b.z+1.62)/.75); if(tu.x>0.&&tu.x<1.&&tu.y>0.&&tu.y<1.) pc=mix(pc,cDark,texture2D(uTitle,vec2(tu.x,1.-tu.y)).a);
        #define BOX(p,h,r) (length(max(abs(p)-(h)+(r),0.))-(r))
        float seen=smoothstep(.12,.4,fwidth(b.x)), row=step(-12.2,b.x)*step(b.x,10.9)*step(1.3,abs(b.y));
        float win=1.-smoothstep(-.01,.01+fw,BOX(vec2(mod(b.x,.53)-.265,b.z+.5),vec2(.115,.165),.08)); win=mix(win,.38*step(abs(b.z+.5),.165),seen)*row;
        pc=mix(pc,vec3(.018,.024,.03),win);
        for(int i=0;i<2;i++){ float d=abs(BOX(vec2(b.x-(i==0?11.75:-13.1),b.z+.32),vec2(.42,.95),.12)); if(abs(b.y)>.9) pc=mix(pc,pc*.45,(1.-smoothstep(.012,.012+fw,d))*cut); }
        float ang=atan(abs(b.y),b.x-12.9), lim=-.84-.1*smoothstep(.5,1.1,ang);
        if(b.x>13.1&&ang<1.3&&b.z<lim&&b.z>-1.46&&ang>.022&&abs(ang-.56)>.026&&abs(ang-.95)>.03) pc=vec3(.012,.016,.02);`;

/** The look of a detailed aircraft: its own picture for the skin, with our windows, doors, name and colours drawn over it so they stay sharp up close. */
const SKIN = (fuselage: string, fin: string, wing: string) => /* glsl */ `if(vPart>9.5){
        #define BOX(p,h,r) (length(max(abs(p)-(h)+(r),0.))-(r))
        vec3 own=texture2D(uPicture,vSkinUv).rgb; pc=own;
        if(vPart<13.5) pc=own*1.22*cBase;
        if(vPart<10.5){${fuselage}
        } else if(vPart<11.5){${fin} }
        else if(vPart<12.5){${wing}}
        else if(vPart>13.5&&vPart<14.5) pc=max(own,vec3(.09)); else if(vPart>15.5&&vPart<16.5) pc=vec3(.012,.016,.02); else if(vPart>16.5) pc=cDark;
      } else `;
/** Swaps the painted colours of a picture for those of the livery: red becomes the accent, gold and black the dark colour, white the base. */
const TINT = /* glsl */ `
vec3 tint(vec3 o,float full){ float r=max(o.r,.001), a=smoothstep(.45,.68,(o.r-o.g)/r)*step(.012,o.r), k=1.-smoothstep(.05,.1,max(o.r,max(o.g,o.b))), g=smoothstep(.32,.5,(o.r-o.b)/r); vec3 c=mix(o*1.22*cBase,cDark,max(k,g)); return mix(c,cAcc*clamp(.45+.55*o.r/full,.5,1.25),a); }`;
const plain = (full: string) => ` pc=tint(own,${full});`;
const SKINS: Record<string, string> = {
  tourer: SKIN(plain('.14'), plain('.14'), plain('.14')), bush: SKIN(plain('.3'), plain('.3'), plain('.3')), swift: SKIN(plain('.55'), plain('.55'), plain('.55')),
  aerobat: SKIN(` pc=tint(own,.55); float mid=.1-.03*b.x, wide=mix(.1,.3,smoothstep(1.2,-4.,b.x)), d=b.z-mid; pc=mix(pc,cAcc,smoothstep(-wide,-wide+fw,d)); pc=mix(pc,cDark,1.-smoothstep(.022,.022+fw,abs(d+wide+.05)));`,
    ` pc=mix(cAcc,cBase,smoothstep(-1.02,-1.02-fw,b.z)*(1.-smoothstep(-1.12,-1.12-fw,b.z)));`,
    ` pc=tint(own,.55); float t=abs(b.y)+b.x*.45, w=fwidth(t); if(abs(b.y)>.8){ pc=mix(pc,cAcc,smoothstep(2.75,2.75+w,t)); pc=mix(pc,cDark,smoothstep(2.5,2.5+w,t)*(1.-smoothstep(2.62,2.62+w,t))); }`),
  jet: SKIN(` vec3 s=cBase; if(uCamo>.5){ vec2 v=vec2(b.x*.62+sin(b.y*1.3+b.z)*.5,b.y*.8+b.z*1.1+sin(b.x*.9)*.45); float n1=soft(vec3(v,1.7)), n2=soft(vec3(v*1.15+9.3,5.2)), e=fw*.5+.012; s=mix(s,cCamoA,smoothstep(.54-e,.54+e,n1)); s=mix(s,cCamoB,smoothstep(.6-e,.6+e,n2)); }
          float k=pow(clamp(dot(own,vec3(.333))/.22,0.,3.),mix(.62,.35,uCamo)); pc=s*k; pc*=.93+.14*soft(vec3(b.x*.8,b.y*6.,b.z*6.));
          vec2 tu=vec2(b.y<0.?-4.35-b.x:b.x+5.65,b.z+2.42)/vec2(1.3,.29); if(abs(b.y)<.3&&tu.x>0.&&tu.x<1.&&tu.y>0.&&tu.y<1.) pc=mix(pc,cDark,.85*texture2D(uTitle,vec2(tu.x,1.-tu.y)).a);`, '', ''),
  airliner: SKIN(` float edge=1.-smoothstep(-4.,-17.,b.x)*3.4; pc=mix(pc,cAcc,smoothstep(edge-fw,edge+fw,b.z)); pc=mix(pc,cDark,1.-smoothstep(.05,.05+fw,abs(b.z-edge+.16)));
          vec2 tu=vec2((b.y<0.?10.2-b.x:b.x-4.2)/6.,(b.z+1.62)/.75); if(tu.x>0.&&tu.x<1.&&tu.y>0.&&tu.y<1.) pc=mix(pc,cDark,texture2D(uTitle,vec2(tu.x,1.-tu.y)).a);`, ` float s=b.x-b.z*.9; pc=mix(cAcc,cDark,smoothstep(-12.2-fw,-12.2,s)*(1.-smoothstep(-11.6,-11.6+fw,s)));`, ' pc=own;'),
  delta: SKIN(`          float row=(step(10.6,b.x)*step(b.x,21.9)+step(-7.2,b.x)*step(b.x,8.1))*step(.9,abs(b.y)), far=smoothstep(.1,.36,fwidth(b.x)), wz=b.z+.37;
          float win=1.-smoothstep(-.01,.01+fw,BOX(vec2(mod(b.x,.52)-.26,wz),vec2(.085,.115),.06)); pc=mix(pc,vec3(.018,.024,.03),mix(win,.24*step(abs(wz),.115),far)*row);
          float line=.56+.0016*(b.x-10.)*(b.x-10.)*step(10.,b.x); float mark=step(abs(b.x-5.),40.); pc=mix(pc,cAcc,(1.-smoothstep(.075,.075+fw,abs(b.z-line)))*mark); pc=mix(pc,cDark,(1.-smoothstep(.014,.014+fw,abs(b.z-line-.13)))*mark);
          vec2 tu=vec2((b.y<0.?21.4-b.x:b.x-15.1)/6.3,(b.z+.2)/.7); if(tu.x>0.&&tu.x<1.&&tu.y>0.&&tu.y<1.) pc=mix(pc,cDark,texture2D(uTitle,vec2(tu.x,1.-tu.y)).a);
          for(int i=0;i<3;i++){ float d=abs(BOX(vec2(b.x-(i==0?23.2:i==1?9.35:-8.6),b.z+.2),vec2(.36,.74),.12)); if(abs(b.y)>.8) pc*=1.-.45*(1.-smoothstep(.01,.01+fw,d))*(1.-smoothstep(.05,.22,fw)); }
`, ` float s=b.x-b.z*1.35, w=fwidth(s); pc=mix(pc,cAcc,1.-smoothstep(-9.9,-9.9+w,s)); pc=mix(pc,cDark,smoothstep(-9.62-w,-9.62,s)*(1.-smoothstep(-9.3,-9.3+w,s)));`, ''),
  narrow: SKIN(`
          float row=step(-13.7,b.x)*step(b.x,9.75)*step(1.2,abs(b.y)), far=smoothstep(.12,.4,fwidth(b.x)), wz=b.z+1.22;
          pc=mix(pc,cAcc,smoothstep(.27,.27+fw,b.z)); pc=mix(pc,cDark,smoothstep(.45,.45+fw,b.z));
          float win=1.-smoothstep(-.01,.01+fw,BOX(vec2(mod(b.x,.53)-.265,wz),vec2(.115,.165),.08)); pc=mix(pc,vec3(.018,.024,.03),mix(win,.38*step(abs(wz),.165),far)*row);
          vec2 tu=vec2((b.y<0.?9.6-b.x:b.x-2.9)/6.7,(b.z+.97)/.84); if(tu.x>0.&&tu.x<1.&&tu.y>0.&&tu.y<1.) pc=mix(pc,cDark,texture2D(uTitle,vec2(tu.x,1.-tu.y)).a);
          for(int i=0;i<4;i++){ bool big=i==0||i==3; float d=abs(BOX(vec2(b.x-(i==0?11.35:i==1?1.93:i==2?1.05:-15.),b.z+(big?.62:.98)),big?vec2(.44,.84):vec2(.27,.55),.12)); if(abs(b.y)>.8) pc*=1.-.5*(1.-smoothstep(.01,.01+fw,d))*(1.-smoothstep(.05,.22,fw)); }`,
    ` float s=b.x-b.z*.85, w=fwidth(s); pc=mix(pc,cAcc,1.-smoothstep(-14.3,-14.3+w,s)); pc=mix(pc,cDark,smoothstep(-13.95-w,-13.95,s)*(1.-smoothstep(-13.6,-13.6+w,s)));`, ' pc=own;'),
};

export interface Livery { base: number; accent: number; dark: number; camo?: [number, number] }
export const LIVERIES: Livery[] = [
  { base: 0xf1eee4, accent: 0xd8541f, dark: 0x1d2a33 }, { base: 0xf4f4f0, accent: 0x146c74, dark: 0x16262b }, { base: 0xf0c23b, accent: 0x20303a, dark: 0x20303a },
  { base: 0xe9ecec, accent: 0x2a4fa8, dark: 0x18233f }, { base: 0xb9322b, accent: 0xf2ece0, dark: 0x2a1716 }, { base: 0x3f5a48, accent: 0xe8dcc0, dark: 0x1c2720 },
];
export const PAINTS = ['Signal orange', 'Lagoon', 'Sunflower', 'Cobalt', 'Rosso', 'Olive'];
/** Numbers from 16 up carry a pilot's own colour as red, green and blue. */
export function liveryOf(n: number): Livery {
  if (n < 16) return LIVERIES[n % LIVERIES.length]; const base = (n - 16) & 0xffffff, light = ((base >> 16) * 0.3 + ((base >> 8) & 255) * 0.59 + (base & 255) * 0.11) / 255; return { base, accent: light > 0.45 ? 0x22313a : 0xf1eee4, dark: 0x18232a };
}

/** The paints a type can wear. A military jet only comes in service colours, and starts in matte grey. */
export const paintsOf = (T: AircraftType): { list: Livery[]; names: string[]; own: boolean } => (T.combat ? { list: COMBAT, names: COMBAT_NAMES, own: false } : { list: LIVERIES, names: PAINTS, own: true });
export const liveryFor = (T: AircraftType, n: number): Livery => (T.combat ? COMBAT[n] ?? COMBAT[0] : liveryOf(n));

/** A phone leaves out the layer of varnish, and everybody else's aircraft is plainly lit by the sun and the sky. */
type Coating = 'varnish' | 'paint' | 'plain';
function paint(l: Livery, T: AircraftType, inside = { value: 0 }, burn = { value: 0 }, coat: Coating = MOBILE ? 'paint' : 'varnish'): THREE.Material {
  const skinned = !!pictureFor(T.id), base = { roughness: T.combat ? 0.66 : 0.38, metalness: 0, side: THREE.DoubleSide } as const, m = coat === 'plain' ? new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }) : coat === 'paint' ? new THREE.MeshStandardMaterial(base) : new THREE.MeshPhysicalMaterial({ ...base, clearcoat: T.combat ? 0 : 0.6, clearcoatRoughness: 0.12 });
  m.onBeforeCompile = (s) => {
    if (coat === 'plain') { s.uniforms.uSkyIrr = shared.uSkyIrr; s.uniforms.uUp = shared.uUp; }
    if (T.deck) s.uniforms.uTitle = { value: titleTexture() }; if (T.combat) Object.assign(s.uniforms, { uTitle: { value: numberTexture() }, uBurn: burn, uCamo: { value: l.camo ? 1 : 0 }, cCamoA: { value: new THREE.Color(l.camo?.[0] ?? 0) }, cCamoB: { value: new THREE.Color(l.camo?.[1] ?? 0) } }); const picture = pictureFor(T.id); if (picture) s.uniforms.uPicture = picture; s.uniforms.uInside = inside; s.uniforms.uDark = shared.uDark; s.uniforms.uCab = { value: new THREE.Vector3(T.cabin.front, T.cabin.back, T.cabin.sill) }; s.uniforms.uTrim = { value: new THREE.Vector3(T.wing.half * 0.84, T.fin.z, T.fin.x) }; s.uniforms.cBase = { value: new THREE.Color(l.base) }; s.uniforms.cAcc = { value: new THREE.Color(l.accent) }; s.uniforms.cDark = { value: new THREE.Color(l.dark) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float part; attribute vec3 bodyPos; varying float vPart; varying vec3 vBody,vTop; attribute vec2 skinUv; varying vec2 vSkinUv;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart=part; vSkinUv=skinUv; vBody=bodyPos; vTop=normalMatrix*vec3(0.,0.,-1.);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 cBase,cAcc,cDark; uniform float uInside,uDark; uniform vec3 uCab,uTrim;${coat === 'plain' ? ' uniform vec3 uSkyIrr,uUp;' : ''}${T.deck ? ' uniform sampler2D uTitle;' : ''}${skinned ? ' uniform sampler2D uPicture;' : ''} varying vec2 vSkinUv; varying float vPart; varying vec3 vBody,vTop;${T.combat ? COMBAT_FNS : ''}${skinned ? TINT : ''}`).replace('#include <color_fragment>', /* glsl */ `
      vec3 pc=cBase; vec3 b=vBody, fb=fwidth(b), flat3=cross(dFdx(b),dFdy(b)); float dim=0., fw=fb.z+fb.x*.3+.002;
      ${T.combat ? `${skinned ? SKINS[T.id] : ''}if(vPart<2.5||(vPart>6.5&&vPart<7.5)){${COMBAT_SKIN}
      }` : `${skinned ? SKINS[T.id] : ''}if(vPart<.5){${T.shell ? '' : T.deck ? LINER : `
        float line=-.02-.055*(b.x+1.)-.05*smoothstep(-1.5,-5.,b.x), hw=mix(.05,.11,smoothstep(2.2,-4.5,b.x));
        pc=mix(pc,cAcc,1.-smoothstep(hw,hw+fw,abs(b.z-line)));
        pc=mix(pc,cDark,1.-smoothstep(.012,.012+fw,abs(b.z-line-hw-.055)));
        pc=mix(pc,cAcc,smoothstep(uTrim.z,uTrim.z-fw,b.x));
        if(b.x>uCab.x+.06&&b.x<uCab.x+1.24&&b.z<uCab.z+.115) pc=cDark*.7;`}
      } else if(vPart<1.5){${T.deck ? ' pc=vec3(.42,.44,.46);' : ` float tip=uTrim.x, t=smoothstep(tip,tip+fw,abs(b.y)); pc=mix(pc,cAcc,t); pc=mix(pc,cDark,smoothstep(tip-.12-fw,tip-.12,abs(b.y))*(1.-smoothstep(tip-.06,tip-.06+fw,abs(b.y))));`} }
      else if(vPart<2.5) pc=${T.shell ? 'cAcc; else if(vPart<2.5) pc=' : ''}mix(cAcc,cBase,smoothstep(uTrim.y-.67,uTrim.y-.67-fw,b.z)*(1.-smoothstep(uTrim.y-.84-fw,uTrim.y-.84,b.z)));`}
      else if(vPart<3.5) pc=vec3(.025); else if(vPart<4.5) pc=vec3(.012); else if(vPart<5.5) pc=vec3(${T.combat ? ".2,.185,.175" : ".55"}); else if(vPart<6.5) pc=vec3(.05,.045,.04); else if(vPart<7.5) pc=cBase; else if(vPart<8.5) pc=vec3(.42,.44,.46); else pc=vec3(.17,.185,.195);
      ${T.shell && !T.deck ? `if(uInside>.5&&vPart>9.5&&b.x>uCab.y-1.2&&abs(b.y)<${(0.64 * T.cabin.scale).toFixed(2)}&&(b.x<uCab.x+.02||(b.x<uCab.x+${(0.9 * T.cabin.scale).toFixed(2)}&&b.z<uCab.z-.02))) discard;` : T.shell ? 'if(uInside>.5&&(vPart<5.5||vPart>9.5)&&b.x>uCab.y-.1) discard;' : T.deck ? 'if(uInside>.5&&vPart<.5&&b.x>uCab.y-.1) discard;' : `if(vPart<.5&&b.x<uCab.x&&b.x>uCab.y&&b.z<uCab.z) discard;
      if(uInside>.5&&vPart<.5&&(gl_FrontFacing||b.z<uCab.z+.36)&&b.x<uCab.x-.04&&b.x>uCab.y-.12) discard;
      if(vPart<.5&&(!gl_FrontFacing||(b.x<uCab.x+.08&&b.x>uCab.y-.07&&b.z<uCab.z+.115))) { pc=vec3(.035,.034,.033); dim=1.; }`}
      if((vPart>5.5&&vPart<6.5)||(vPart>8.5&&vPart<9.5)) dim=1.;
      diffuseColor.rgb=pc;`).replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      /* The blunt back edges of wings and flaps are a few millimetres high. From a distance they borrow the light of the skin beside them, or they would show as rows of dark dots. */
      if(vPart>.5&&vPart<1.5&&abs(flat3.z)<.4*length(flat3)) normal=normalize(mix(normal,vTop*sign(dot(vTop,vViewPosition)),smoothstep(.004,.014,max(fb.x,max(fb.y,fb.z)))));`).replace('#include <emissivemap_fragment>', T.combat ? '#include <emissivemap_fragment>\n{ float back=-6.-vBody.x, r=length(vBody.yz-vec2(0.,-.02)); if(uBurn>0.&&vBody.x<-5.){ float in1=((vPart>2.5&&vPart<3.5)||(vPart>13.5&&vPart<14.5)?1.:0.)*step(r,.46); float hub=.22+.78*smoothstep(.1,.19,r)*(.55+.45*smoothstep(.05,.0,abs(r-.29))), vane=.7+.3*abs(sin(atan(vBody.y,vBody.z+.02)*9.)); totalEmissiveRadiance+=in1*mix(vec3(1.5,.34,.08),vec3(2.6,1.15,.5),uBurn)*uBurn*smoothstep(.85,.0,back)*mix(hub*vane,1.,uBurn*uBurn)+uBurn*uBurn*vec3(.28,.3,1.)*.35*exp(-pow((vBody.x+6.6)*1.3,2.)-r*1.3); } }' : '#include <emissivemap_fragment>').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${skinned ? nightOf(T) : ''}${coat === 'plain' ? ' totalEmissiveRadiance+=diffuseColor.rgb*uSkyIrr*(.21+.1*dot(normal,(viewMatrix*vec4(uUp,0.)).xyz));' : ''}`).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif(vPart>2.5&&vPart<6.5) roughnessFactor=vPart>4.5&&vPart<5.5?.3:.85;\nif(vPart>13.5&&vPart<16.5) roughnessFactor=vPart<14.5?.34:vPart<15.5?.9:.05;').replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif(vPart>13.5&&vPart<14.5) metalnessFactor=.75;').replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nif(dim>.5){\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat=0.;\n#endif\nmaterial.roughness=1.; }').replace('#include <opaque_fragment>', 'if(dim>.5) outgoingLight*=.42;\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => coat + (skinned ? `openflight-paint-${T.id}` : T.shell ? 'openflight-paint-shell' : T.deck ? 'openflight-paint-liner' : T.combat ? 'openflight-paint-combat' : 'openflight-paint');
  return m;
}

export interface Pose { aileron: number; elevator: number; rudder: number; flaps: number; rpm: number; dt: number; gear?: [number, number, number]; steer?: number; up?: boolean; /** Lights that are switched on. */ lit?: Lit; /** Afterburner, engine glow and airbrake, 0 to 1. */ burner?: number; glow?: number; airbrake?: number; /** Cloud forming around the aircraft near the speed of sound, 0 to 1, and how bright daylight makes it. */ collar?: number; day?: number }

/** What shines by itself at night: rows of cabin windows, the lights on an airliner's fin, and the dim green strips a fighter keeps formation by. */
const rows = (span: string, pitch: number, z: number, w: number, h: number) => `if(vPart>9.5&&vPart<10.5){ float at=${span}*step(.9,abs(b.y)), far=smoothstep(.1,.38,fwidth(b.x)), wz=b.z-(${z.toFixed(3)}), n=floor(b.x/${pitch.toFixed(3)});
  float win=1.-smoothstep(-.01,.01+fw,BOX(vec2(mod(b.x,${pitch.toFixed(3)})-${(pitch / 2).toFixed(4)},wz),vec2(${w.toFixed(3)},${h.toFixed(3)}),.05)), awake=fract(sin(n*12.98+sign(b.y)*4.1)*43758.5);
  totalEmissiveRadiance+=vec3(1.,.66,.33)*uDark*at*mix(win*(.12+.88*step(.3,awake))*(.7+.3*awake),${((w * 2 * 0.7) / pitch).toFixed(3)}*step(abs(wz),${h.toFixed(3)}),far)*.2; }`;
const NIGHT: Record<string, string> = {
  narrow: rows('step(-13.7,b.x)*step(b.x,9.75)', 0.53, -1.22, 0.115, 0.165), delta: rows('(step(10.6,b.x)*step(b.x,21.9)+step(-7.2,b.x)*step(b.x,8.1))', 0.52, -0.37, 0.085, 0.115),
  // These windows are small dark panes of the drawn shape itself. Ahead of them is the flight deck, which stays dark.
  airliner: 'if(b.x<12.3&&(vPart>15.5&&vPart<16.5||vPart>14.5&&vPart<15.5&&b.z>-.7&&b.z<-.3&&abs(b.y)>1.5&&abs(b.y)<2.&&dot(pc,vec3(.333))<.08)){ float n=floor(b.x<.2?(b.x+10.905)/.4795+.5:(b.x-4.8)/.519+60.5), awake=fract(sin(n*12.98+sign(b.y)*4.1)*43758.5); totalEmissiveRadiance+=vec3(1.,.66,.33)*uDark*(.12+.88*step(.3,awake))*(.7+.3*awake)*.2; }',
  jet: `{ float s=0.; if(abs(b.y)>.3&&abs(b.y)<1.){ s=max(s,1.-smoothstep(0.,.02+fw,BOX(vec2(b.x-5.1,b.z+.12),vec2(.5,.028),.02))); s=max(s,1.-smoothstep(0.,.02+fw,BOX(vec2(b.x+3.6,b.z+.1),vec2(.5,.028),.02))); } else s=max(s,1.-smoothstep(0.,.02+fw,BOX(vec2(b.x+5.35,b.z+2.75),vec2(.4,.028),.02)));
    totalEmissiveRadiance+=vec3(.36,.8,.2)*s*uDark*.13*(1.-uInside); }`,
};
const nightOf = (T: AircraftType): string => `{ ${NIGHT[T.id] ?? ''}${T.deck ? ' if(vPart>10.5&&vPart<11.5) totalEmissiveRadiance+=pc*vec3(1.,.95,.86)*uDark*.3*smoothstep(uTrim.y-' + (T.fin.h * 1.5).toFixed(2) + ',uTrim.y-.4,b.z);' : ''} }`;

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 0, -1);
/** Wing, tail and fin stations, from the same numbers the flight model cuts into strips. */
const wingAt = (T: AircraftType, y: number): Foil => { const W = T.wing, a = Math.abs(y), k = a / W.half; return { chord: W.root - (W.root - W.tip) * k, at: V(W.x - W.sweep * k, y, W.z - a * Math.tan(W.dihedral * DEG)), twist: (W.inc - W.twist * k) * DEG }; };
const tailAt = (T: AircraftType, y: number): Foil => { const a = Math.abs(y); return { chord: T.tail.root - T.tail.taper * a, at: V(T.tail.x - T.tail.sweep * a, y, T.tail.z), twist: 0 }; };
const finAt = (T: AircraftType, h: number): Foil => ({ chord: T.fin.root - T.fin.taper * h, at: V(T.fin.x - T.fin.sweep * h, 0, T.fin.z - h), twist: 0 });

const withBody = (g: THREE.BufferGeometry, at = new THREE.Vector3()) => {
  const p = g.attributes.position, b = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { b[i * 3] = p.getX(i) + at.x; b[i * 3 + 1] = p.getY(i) + at.y; b[i * 3 + 2] = p.getZ(i) + at.z; }
  g.setAttribute('bodyPos', new THREE.BufferAttribute(b, 3)); return g;
};

/** `trim` is the cockpit surround, drawn only from the pilot's seat so it can never show through the skin. */
/** One small light. */
function bulb(T: AircraftType, at: THREE.Vector3, col: number[]): THREE.BufferGeometry { const g = new THREE.SphereGeometry(0.035 * Math.max(1, T.size * 0.6), 10, 8); g.translate(at.x, at.y, at.z); g.deleteAttribute('uv'); g.deleteAttribute('normal'); const n = g.attributes.position.count; g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, q) => col[q % 3]), 3)); return g; }
/** Navigation lights, as on every real aircraft: red on the left, green on the right, white at the back. */
const bulbs = (T: AircraftType, s: Spots, k: number): THREE.BufferGeometry => mergeGeometries(([[s.left, [7, 0.25, 0.15]], [s.right, [0.1, 6, 1.4]], [s.tail, [5, 5, 4.6]]] as const).map(([at, col]) => bulb(T, V(...at), col.map((c) => c * k))))!;
/** The glow of all lights, one shape for every aircraft that looks the same. */
const glows = new WeakMap<object, THREE.BufferGeometry>();
const glowOf = (T: AircraftType, key: object, spots: () => Spots): THREE.BufferGeometry => { let g = glows.get(key); if (!g) glows.set(key, (g = lampShape(T, spots()))); return g; };
interface Built { spots: Spots; hull: THREE.BufferGeometry; cabin: THREE.BufferGeometry | null; trim: THREE.BufferGeometry; lamps: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; moving: { name: string; g: THREE.BufferGeometry; at: THREE.Vector3; axis: THREE.Vector3 }[]; prop: THREE.BufferGeometry; wheel: THREE.BufferGeometry; nose: THREE.BufferGeometry }
const cache = new Map<AircraftType, Built>();
/** A tube between two points. */
function rod(a: THREE.Vector3, b: THREE.Vector3, w: number, flat = 1): THREE.BufferGeometry {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(w, w, d.length(), 10); g.scale(1, 1, flat); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())); const m = a.clone().add(b).multiplyScalar(0.5); return g.translate(m.x, m.y, m.z);
}
/** Everything turned about the x axis: engine cowls and exhausts. Points are radius, then distance forward. */
const turned = (p: [number, number][], x: number, y: number, z: number) => { const g = new THREE.LatheGeometry(p.map(([r, h]) => new THREE.Vector2(r, h)), 40); g.rotateZ(-Math.PI / 2); return g.translate(x, y, z); };
/** A hollow exhaust: burnt metal petals outside, a dark tube inside, and the flame holder at the bottom of it. */
const nozzleSize = (T: AircraftType) => (T.engine.kind === 'jet' ? T.engine.diameter * 1.41 : 1);
function nozzle(T: AircraftType): THREE.BufferGeometry[] {
  const x = 0, { back, throat, lip } = NOZZLE, out = [tag(turned([[0.345, 0.14], [0.372, 0.0], [0.365, -0.2], [lip + 0.028, -back], [lip, -back]], x, 0, 0.02), 'metal'), tag(turned([[lip, -back], [0.3, -0.3], [throat, -0.02]], x, 0, 0.02), 'dark'), tag(turned([[throat + 0.02, -0.02], [0.17, -0.05], [0.16, -0.03], [0.08, -0.05], [0.001, -0.1]], x, 0, 0.02), 'dark')];
  for (let i = 0; i < 14; i++) { const a = (i / 14) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a); out.push(tag(rod(V(x - 0.02, c * 0.374, 0.02 + s * 0.374), V(x - back, c * (lip + 0.03), 0.02 + s * (lip + 0.03)), 0.008), 'dark')); }
  const k = nozzleSize(T), end = T.body[T.body.length - 1]; for (const g of out) g.translate(0, 0, -0.02).scale(k, k, k).translate(T.engine.x, 0, (end[2] + end[3]) / 2); return out;
}
/** A flat four-sided panel hanging down from the line a to b. */
function slab(a: THREE.Vector3, b: THREE.Vector3, down: number): THREE.BufferGeometry { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([a.x, a.y, a.z, b.x, b.y, b.z, a.x, a.y, a.z + down, b.x, b.y, b.z + down], 3)); g.setIndex([0, 2, 1, 1, 2, 3]); g.computeVertexNormals(); return g; }
/** Wheel centres: third wheel, left, right. */
const wheelsOf = (T: AircraftType): [x: number, y: number, z: number, size: number][] => { const G = T.gear, z = G.z - 0.187 * G.tyre; return [[G.nose, 0, G.noseZ - 0.187 * G.noseTyre, G.noseTyre], [G.main, -G.y, z, G.tyre], [G.main, G.y, z, G.tyre]]; };
const bellyAt = (T: AircraftType, x: number) => { let k = 0; while (k < T.body.length - 2 && T.body[k + 1][0] > x) k++; const [p, q] = [T.body[k], T.body[k + 1]]; return p[3] + ((q[3] - p[3]) * (p[0] - x)) / (p[0] - q[0]); };

/** Parts only the airliner has: under-wing engines, winglets, belly fairing and flap track covers. */
function linerParts(T: AircraftType): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [], W = T.wing, E = T.engine, pod = E.kind === 'jet' && E.pods; if (!pod) return out;
  out.push(tag(loft([[6.4, 0.9, 1.1, 1.86], [4.8, 1.9, 0.7, 2.14], [1, 2.12, 0.5, 2.22], [-3.2, 2.02, 0.6, 2.14], [-5.8, 0.9, 1.1, 1.84]], 2.6, 32, 5), 'grey'));
  for (const s of [-1, 1]) {
    const y = pod.y * s, z = pod.z, x = E.x;
    out.push(tag(turned([[0.9, 0.55], [0.885, 1.1], [0.91, 1.45]], x, y, z), 'dark'), tag(turned([[0.91, 1.45], [0.95, 1.58], [1.0, 1.615], [1.05, 1.58], [1.085, 1.45]], x, y, z), 'metal'), tag(turned([[1.085, 1.45], [1.15, 0.9], [1.17, 0.3], [1.1, -0.6], [0.88, -1.5]], x, y, z), 'fin'));
    out.push(tag(turned([[0.02, 0.58], [0.9, 0.56]], x, y, z), 'dark'), tag(turned([[0.88, -1.48], [0.6, -1.3]], x, y, z), 'dark'), tag(turned([[0.62, -1.0], [0.56, -1.9], [0.44, -2.2], [0.3, -2.25], [0.16, -2.6], [0.01, -2.8]], x, y, z), 'metal'));
    out.push(tag(loft([[x + 0.9, 0.03, z - 1.2, z - 1.0], [x - 0.3, 0.12, z - 1.34, z - 0.9], [x - 1.8, 0.15, z - 1.36, z - 0.6], [x - 3.6, 0.05, z - 1.1, z - 0.6]], 3, 20, 4).translate(0, y, 0), 'grey'));
    const tip = wingAt(T, W.half * s), wl = [0, 0.12, 0.45, 1].map((k): Foil => ({ chord: 1.36 - 0.78 * k, at: tip.at.clone().add(V(-0.05 - 1.5 * k, (0.5 * Math.min(1, k * 3) + 0.2 * k) * s, -2.3 * k ** 1.25)), twist: 0 })); out.push(tag(foil(wl, 0.09, 0, 0, 1, V(0, -s, 0)), 'fin'));
    for (const at of [3.9, 7.6, 10.6]) { const w = wingAt(T, at * s), te = w.at.x - 0.75 * w.chord; out.push(tag(loft([[1.5, 0.03, 0.04, 0.1], [0.7, 0.12, -0.02, 0.3], [0, 0.11, 0.02, 0.32], [-0.75, 0.02, 0.12, 0.18]], 2.2, 16, 4).translate(te, at * s, w.at.z), 'grey')); }
  }
  return out;
}

/** Parts only the fighter has: side inlets, the thin blades in front of the wing, wingtip rails and two small fins below the tail. */
function fighterParts(T: AircraftType): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [], W = T.wing;
  for (const s of [-1, 1]) {
    out.push(tag(loft([[2.72, 0.25, -0.38, 0.42], [2.2, 0.31, -0.43, 0.55], [0.8, 0.34, -0.45, 0.62], [-1.2, 0.27, -0.44, 0.56], [-3, 0.1, -0.2, 0.3], [-3.6, 0.02, 0, 0.08]], 4, 28, 5).translate(0, 0.83 * s, 0), 'body'));
    // The dark mouth of the inlet, raked back at the bottom, with a gap that keeps slow air off the body.
    const mouth = new THREE.BoxGeometry(0.03, 0.4, 0.68); mouth.rotateY(-0.16); mouth.translate(2.76, 0.85 * s, 0.02); out.push(tag(mouth, 'dark')); const lip = new THREE.BoxGeometry(0.24, 0.03, 0.72); lip.translate(2.72, 0.62 * s, 0.02); out.push(tag(lip, 'body'));
    const blade = [[0.95, 2.55, 1.2], [1.16, 2.35, 1.1], [1.32, 1.85, 1.0], [1.62, 1.28, 0.95]].map(([y, front, back]): Foil => ({ chord: front - back, at: V(front - 0.25 * (front - back), y * s, W.z - 0.02), twist: 0 })); out.push(tag(foil(blade, 0.035, 0, 0, 1, UP), 'wing'));
    const tip = wingAt(T, W.half * s), rail = V(tip.at.x + 0.62, W.half * s, tip.at.z); out.push(tag(rod(rail, V(tip.at.x - 1.15, W.half * s, tip.at.z), 0.045), 'grey'), tag(new THREE.ConeGeometry(0.045, 0.3, 10).rotateZ(-Math.PI / 2).translate(rail.x + 0.15, rail.y, rail.z), 'grey'));
    out.push(tag(foil([0, 0.62].map((h): Foil => ({ chord: 1.15 - 0.6 * h, at: V(-4.35 - 0.55 * h, (0.4 + 0.28 * h) * s, 0.42 + h), twist: 0 })), 0.05, 0, 0, 1, V(0, 1, 0)), 'fin'));
  }
  return out;
}

/** The airliner's flight deck, measured from the pilot's eye: window posts, glare shield, side consoles and the centre pedestal. */
function flightDeck(T: AircraftType): THREE.BufferGeometry {
  const [x, , z] = T.eye, g: THREE.BufferGeometry[] = [], box = (dx: number, y: number, dz: number, w: number, d: number, h: number) => { const b = new THREE.BoxGeometry(w, d, h); b.translate(x + dx, y, z + dz); g.push(tag(b, 'deck')); }, P = (dx: number, y: number, dz: number) => V(x + dx, y, z + dz), bar = (a: THREE.Vector3, b: THREE.Vector3, w = 0.035) => g.push(tag(rod(a, b, w, 1.5), 'cabin'));
  box(0.99, 0, 0.3, 0.28, 2.3, 0.04); box(0.94, 0, 0.25, 0.12, 0.7, 0.07); box(1.03, 0, 0.83, 0.04, 2.5, 1.0); box(0.4, 0, 1.14, 1.0, 0.42, 0.5); for (const k of [-0.05, 0.05]) { box(0.45, k, 0.86, 0.03, 0.03, 0.14); box(0.45, k, 0.78, 0.05, 0.07, 0.05); }
  box(-0.1, 0, -0.66, 1.3, 1.9, 0.05); box(-0.2, 0, 1.2, 2.8, 3, 0.04); box(-1.45, 0, 0.2, 0.04, 3, 2.2);
  bar(P(1.42, 0, 0.32), P(0.72, 0, -0.62), 0.03);
  for (const s of [-1, 1]) {
    const lo = [P(1.42, 0, 0.32), P(1.12, 1.02 * s, 0.32), P(0.36, 1.36 * s, 0.3), P(-0.7, 1.5 * s, 0.3)], hi = [P(0.72, 0, -0.62), P(0.52, 0.86 * s, -0.6), P(0.02, 1.08 * s, -0.57), P(-0.8, 1.16 * s, -0.55)];
    for (let i = 0; i < 3; i++) { bar(lo[i], lo[i + 1]); bar(hi[i], hi[i + 1]); bar(lo[i + 1], hi[i + 1], 0.045); g.push(tag(slab(lo[i], lo[i + 1], 1), 'cabin')); } g.push(tag(slab(lo[3], P(-1.45, 1.5 * s, 0.3), 1), 'cabin'), tag(slab(P(-0.8, 1.16 * s, -0.55), P(-1.45, 1.5 * s, -0.6), 1.2), 'cabin'));
    box(0.05, 1.2 * s, 0.7, 1.7, 0.34, 0.6); box(-0.42, 0.53 * s, 0.72, 0.5, 0.5, 0.14); box(-0.72, 0.53 * s, 0.3, 0.14, 0.5, 0.86); box(-0.74, 0.53 * s, -0.16, 0.1, 0.28, 0.22);
  }
  return mergeGeometries(g)!;
}
/** Where the live instrument picture sits: distance forward, left, right, top, bottom. */
const panelOf = (T: AircraftType): [number, number, number, number, number] => { const C = T.cabin, k = C.scale; return T.deck ? [T.eye[0] + 1.0, -0.93, 0.93, T.eye[2] + 0.335, T.eye[2] + 1.09] : [C.front - 0.088 * k, -0.47 * k, 0.47 * k, C.sill - 0.108 * k, C.sill + 0.278 * k]; };

function build(T: AircraftType): Built {
  const old = cache.get(T); if (old) return old;
  const W = T.wing, E = T.engine, G = T.gear, half = W.half, jet = E.kind === 'jet', belly = (x: number) => bellyAt(T, x), dragger = G.nose < G.main;
  const hull = [tag(T.deck ? loft(T.body, 2, 56, 6) : loft(T.body), 'body')], [f0, f1] = W.flap, [a0, a1] = W.ail, end = a1;
  if (T.deck) hull.push(...linerParts(T));
  else if (!jet) {
    hull.push(tag(loft([[2.62, 0.02, -0.02, 0.02], [2.52, 0.11, -0.11, 0.11], [2.4, 0.18, -0.18, 0.18], [2.27, 0.215, -0.215, 0.215]], 2, 24).translate(E.x - 2.4, 0, 0), 'fin'));
    // Cooling air inlets either side of the propeller hub.
    for (const s of [-1, 1]) { const g = new THREE.SphereGeometry(1, 16, 10); g.scale(0.05, 0.09, 0.075); g.translate(T.body[1][0] + 0.02, T.body[1][1] * 0.72 * s, -0.04); hull.push(tag(g, 'dark')); }
  } else {
    hull.push(...(T.combat ? nozzle(T) : [tag(rod(V(E.x - 0.16, 0, 0.02), V(E.x + 0.15, 0, 0.02), E.diameter / 2), 'dark')]), tag(rod(V(T.body[0][0] - 0.1, 0, 0.05), V(T.body[0][0] + 0.7, 0, 0.05), 0.014), 'metal'));
    if (T.combat) hull.push(...fighterParts(T));
    else for (const s of [-1, 1]) { hull.push(tag(loft([[1.05, 0.15, -0.3, 0.2], [0.7, 0.2, -0.35, 0.27], [-0.4, 0.21, -0.35, 0.3], [-1.6, 0.13, -0.28, 0.24], [-2.5, 0.03, -0.1, 0.08]], 3, 24).translate(0, 0.64 * s, 0), 'body')); const lip = new THREE.BoxGeometry(0.02, 0.24, 0.4); lip.translate(1.06, 0.64 * s, -0.05); hull.push(tag(lip, 'dark')); }
  }
  if (T.struts) {
    // A real high-wing cabin: roof fairing that slopes down to the tail, and a window frame instead of a bubble.
    hull.push(tag(loft([[-1.12, 0.545, -1.2, -0.3], [-1.5, 0.52, -1.14, -0.3], [-2.3, 0.4, -0.9, -0.3], [-3.2, 0.25, -0.66, -0.28], [-4.1, 0.12, -0.47, -0.25]], 3.4, 28, 4), 'skin'));
    for (const s of [-1, 1]) { const p = (x: number, y: number, z: number) => V(x, y * s, z), f = (a: THREE.Vector3, b: THREE.Vector3) => hull.push(tag(rod(a, b, 0.02, 1.5), 'skin')); f(p(1.04, 0.45, -0.5), p(0.5, 0.545, -1.15)); f(p(0.42, 0.565, -0.5), p(0.42, 0.55, -1.15)); f(p(-0.5, 0.57, -0.5), p(-0.5, 0.555, -1.15)); f(p(1.04, 0.45, -0.5), p(0.42, 0.565, -0.5)); f(p(0.42, 0.565, -0.5), p(-1.14, 0.56, -0.5)); }
  }
  for (const s of [-1, 1]) {
    const st = (a: number[]) => a.map((y) => wingAt(T, y * s)), k = half / 5.5, wz = G.z - 0.187 * G.tyre;
    hull.push(tag(foil(st([0, 0.55 * k, 1.5 * k, 2.9 * k, 4 * k, end + 0.05]), W.thick, W.camber, 0, T.combat ? 0.765 : 0.75, UP), 'wing'), tag(foil(st([0, f0 * 0.8, f0 - 0.02]), W.thick, W.camber, 0.75, 1, UP), 'wing'));
    const cap = half - end, shape = T.deck || T.combat ? [1, 1, 0.97, 0.9] : [1, 0.97, 0.86, 0.6]; hull.push(tag(foil(st([end + 0.02, end + cap * 0.5, end + cap * 0.82, half]).map((f, i) => ({ ...f, chord: f.chord * shape[i], at: f.at.clone().add(V([0, -0.01, -0.06, -0.16][i], 0, 0)) })), W.thick * 0.87, W.camber, 0, 1, UP), 'wing'));
    if (!T.combat) hull.push(tag(foil([0, 0.35, 0.7, 1].map((y) => tailAt(T, y * s * T.tail.half)), 0.1, 0, 0, 0.6, UP), 'wing'));
    if (!G.folds) {
      const hub = V(G.main, G.y * s, wz);
      if (T.struts) for (const x of [0.55, -0.4]) hull.push(tag(rod(V(x, 0.34 * s, belly(x) - 0.06), hub, 0.032, 1.4), 'skin')); else { const y = Math.max(0.3, G.y - 0.5) * s; hull.push(tag(rod(V(G.main + 0.02, y, Math.max(W.z, 0.3)), hub, 0.042, 1), dragger ? 'skin' : 'metal')); }
    }
    if (T.struts) { const y = half * 0.56 * s, w = wingAt(T, y); hull.push(tag(rod(V(0.12, 0.5 * s, 0.38), V(w.at.x + 0.1, y, w.at.z + 0.1), 0.03, 1.9), 'skin'), tag(rod(V(-0.35, 0.5 * s, 0.4), V(w.at.x - 0.6, y, w.at.z + 0.08), 0.024, 1.7), 'skin')); }
    if (G.spats) { const spat = tag(loft([[0.52, 0.03, 1.0, 1.1], [0.38, 0.1, 0.9, 1.2], [0.1, 0.125, 0.86, 1.23], [-0.25, 0.09, 0.9, 1.14], [-0.65, 0.02, 0.98, 1.04]], 2.2, 20, 4), 'body'); spat.translate(G.main, G.y * s, G.z - 1.327); hull.push(spat); }
    if (!jet) { const x = T.cabin.front + 0.79, ex = new THREE.CylinderGeometry(0.035, 0.035, 0.3, 8); ex.rotateZ(0.5); ex.translate(x, 0.22 * s, belly(x) + 0.08); hull.push(tag(ex, 'metal')); }
  }
  if (dragger) hull.push(tag(rod(V(G.nose + 0.45, 0, belly(G.nose + 0.45) - 0.03), V(G.nose + 0.02, 0, G.noseZ - 0.187 * G.noseTyre), 0.018, 2), 'metal'));
  hull.push(tag(foil([-0.12, 0.3, 0.8, T.fin.h].map((h) => finAt(T, h)), T.combat ? 0.05 : 0.1, 0, 0, T.combat ? 0.655 : 0.64, V(0, 1, 0)), 'fin'));
  if (!T.deck) { const pw = wingAt(T, -half * 0.655); hull.push(tag(rod(V(pw.at.x + pw.chord * 0.2, pw.at.y, pw.at.z + 0.06), V(pw.at.x + pw.chord * 0.25 + 0.22, pw.at.y, pw.at.z + 0.06), 0.012), 'metal')); }
  const H = mergeGeometries(hull.map((g) => withBody(g)))!;

  // Seats and dashboard show through the canopy. Walls, sills and window frame belong to the trim. Laid out once, then scaled into each fuselage.
  const C = T.cabin, solo = T.eye[1] === 0, seats: THREE.BufferGeometry[] = [], trims: THREE.BufferGeometry[] = [], box = (to: THREE.BufferGeometry[], x: number, y: number, z: number, w: number, d: number, h: number, r = 0) => { const g = new THREE.BoxGeometry(w, d, h); g.rotateY(r); g.translate(x, y, z); to.push(tag(g, 'cabin')); };
  const wide = solo ? 0.74 : 0.9; box(seats, 0.72, 0, -0.545, 0.36, wide, 0.022); box(seats, 0.6, 0, -0.36, 0.04, wide, 0.4); if (!solo) box(seats, 0.2, 0, -0.02, 0.5, 0.16, 0.3);
  const row = (solo ? (T.eye[0] - C.front) / C.scale + 0.96 : 0) - 0.02, rows = [row];
  for (const x of rows) for (const s of solo ? [0] : [-1, 1]) { box(seats, x + 0.05, 0.27 * s, -0.24, 0.03, 0.03, 0.34, 0.25); box(seats, x - 0.53, 0.27 * s, -0.12, 0.5, 0.42, 0.12); box(seats, x - 0.83, 0.27 * s, -0.42, 0.12, 0.42, 0.68, 0.18); }
  const bow = (x: number, h: number, top: number, w: number) => { const g = new THREE.TorusGeometry(1, w, 6, 28, Math.PI); g.rotateX(-Math.PI / 2); g.rotateZ(Math.PI / 2); g.scale(1, h, top); g.translate(x, 0, -0.5); trims.push(tag(g, 'cabin')); };
  if (!T.struts || T.shell) bow(0.1, 0.55, 0.6, 0.018); if (!solo && (!T.struts || T.shell)) bow(-0.42, 0.55, 0.61, 0.022);
  box(trims, 0.72, 0, -0.565, 0.44, 0.96, 0.022); const deep = (C.front - C.back) / C.scale; for (const s of [-1, 1]) { box(trims, 0.75 - deep / 2, 0.555 * s, -0.462, deep, 0.06, 0.055); box(trims, 0.7 - deep / 2, 0.55 * s, -0.24, deep * 0.85, 0.03, 0.42); }
  box(trims, 0.65 - deep / 2, 0, 0.2, deep * 0.95, 1.06, 0.03); box(trims, 0.61, 0, 0, 0.03, 1.06, 0.4); if (T.shell) { box(trims, 0.7, 0, 0.09, 0.02, 1.34, 1.04); for (const s of [-1, 1]) box(trims, 0.55, 0.56 * s, 0.09, 0.32, 0.03, 1.04); }
  const fit = (g: THREE.BufferGeometry[]) => { const m = mergeGeometries(g)!; m.scale(C.scale, C.scale, C.scale); return withBody(m.translate(C.front - 0.66 * C.scale, 0, C.sill + 0.445 * C.scale)); };

  const moving: Built['moving'] = [];
  const surf = (name: string, st: Foil[], t: number, camber: number, hinge: number, to: number, up: THREE.Vector3, part: Part, pivot = hinge) => {
    const h = (f: Foil) => f.at.clone().add(V((0.25 - pivot) * f.chord, 0, 0)).addScaledVector(up, (0.25 - pivot) * f.chord * Math.sin(f.twist)), at = h(st[0]);
    moving.push({ name, at, axis: h(st[st.length - 1]).sub(at).normalize(), g: withBody(tag(foil(st, t, camber, hinge, to, up, at), part), at) });
  };
  for (const s of [-1, 1]) {
    const k = s < 0 ? 'L' : 'R', th = W.thick * 0.967, mid = (p: number, q: number) => [p, (p + q) / 2, q].map((y) => wingAt(T, y * s));
    surf('flap' + k, mid(f0, f1), th, W.camber, 0.742, 1, UP, 'wing'); surf('aileron' + k, mid(a0, a1), th, W.camber, 0.742, 1, UP, 'wing');
    // A fighter turns its whole tailplane, not just the back edge.
    if (T.combat) { const at = tailAt(T, 0.7 * s), st = [0.42, 1.2, 2, T.tail.half].map((y) => tailAt(T, y * s)); surf('elevator' + k, st, 0.05, 0, 0, 1, UP, 'wing'); const m = moving[moving.length - 1], shift = V(at.at.x - 0.15 * at.chord, 0, at.at.z).sub(m.at).setY(0); m.g.translate(-shift.x, 0, -shift.z); m.at.add(shift); m.axis.set(0, s, 0); }
    else surf('elevator' + k, [T.deck ? 0.14 : 0.06, 0.52, 0.99].map((y) => tailAt(T, y * s * T.tail.half)), 0.094, 0, 0.592, 1, UP, 'wing');
  }
  if (T.combat) { const g = new THREE.BoxGeometry(1.25, 0.4, 0.035); g.translate(-0.625, 0, 0); const at = V(-0.35, 0, -0.628); moving.push({ name: 'airbrake', at, axis: V(0, 1, 0), g: withBody(tag(g, 'body'), at) }); }
  surf('rudder', [-0.05, 0.6, T.fin.h - 0.02].map((h) => finAt(T, h)), T.combat ? 0.047 : 0.094, 0, 0.632, 1, V(0, 1, 0), 'fin');

  let spin: THREE.BufferGeometry;
  if (jet) {
    // Fan: twisted blades and a hub, seen through the engine inlet.
    const fan: THREE.BufferGeometry[] = [], hub = new THREE.ConeGeometry(0.24, 0.42, 20); hub.rotateZ(-Math.PI / 2); hub.translate(0.16, 0, 0); fan.push(tag(hub, 'metal'));
    for (let i = 0; i < 20; i++) { const b = new THREE.BoxGeometry(0.03, 0.66, 0.15); b.rotateY(0.7); b.translate(0, 0.55, 0); b.rotateX((i / 20) * 2 * Math.PI); fan.push(tag(b, 'metal')); } spin = mergeGeometries(fan)!;
  } else spin = mergeGeometries(Array.from({ length: E.blades }, (_, i) => { const g = foil([0.14, 0.35, 0.65, 0.88, 0.95].map((q, k) => ({ chord: [0.11, 0.16, 0.15, 0.1, 0.05][k], at: V(0, (q * E.diameter) / 1.92, 0), twist: 0 })), 0.12, 0.03, 0, 1, V(0, 0, 1)); g.rotateY(Math.PI / 2 - 0.42); g.rotateX((i / E.blades) * 2 * Math.PI); return tag(g, 'dark'); }))!;
  const tyre = (y: number) => { const w = new THREE.TorusGeometry(0.125, 0.062, 12, 24); w.rotateX(Math.PI / 2); const h = new THREE.CylinderGeometry(0.09, 0.09, 0.07, 16); return [tag(w.translate(0, y, 0), 'tyre'), tag(h.translate(0, y, 0), 'metal')]; }, wheel = mergeGeometries(G.twin ? [...tyre(-0.15), ...tyre(0.15), tag(rod(V(0, -0.15, 0), V(0, 0.15, 0), 0.03), 'metal')] : tyre(0))!;
  const long = T.deck ? 2.1 : T.combat ? 1.3 : 0.62, fat = T.deck ? 3 : 1, leg = new THREE.CylinderGeometry(0.035 * fat, 0.03 * fat, long, 12); leg.rotateX(Math.PI / 2); leg.translate(0, 0, -long / 2 - (T.deck ? 0 : 0.11));
  const spots = spotsOf(T, H.attributes.position), tip = (s: number): [number, number, number] => { const w = wingAt(T, half * s); return [w.at.x + w.chord * 0.12, w.at.y + (T.combat ? 0.06 : 0.02) * s, w.at.z]; }, back = T.body[T.body.length - 1]; Object.assign(spots, { left: tip(-1), right: tip(1), tail: [back[0], 0, (back[2] + back[3]) / 2] });
  const built: Built = {
    spots, hull: H, cabin: T.deck ? null : fit(seats), trim: T.deck ? withBody(flightDeck(T)) : fit(trims), lamps: bulbs(T, spots, 1), moving, prop: withBody(spin), nose: withBody(tag(leg, 'metal')), wheel: withBody(wheel),
    glass: T.glass.length ? loft(T.glass, T.struts ? 5 : 2.3, 36, 6) : null,
  };
  cache.set(T, built); return built;
}

/** An aircraft from a model file, ready for our paint: what stays still, the wheels, and the control surfaces. */
interface Skin { prop: THREE.BufferGeometry | null; glass: THREE.BufferGeometry | null; far: THREE.BufferGeometry | null; still: THREE.BufferGeometry; gear: THREE.BufferGeometry; moving: { name: string; g: THREE.BufferGeometry; at: THREE.Vector3; axis: THREE.Vector3 }[] }
const skins = new WeakMap<Shell, Skin>();
function skinOf(s: Shell): Skin {
  let k = skins.get(s); if (k) return k; const join = (p: Piece[], at = V(0, 0, 0)) => mergeGeometries(p.map(({ coat, g }) => withBody(tag(g.clone().translate(-at.x, -at.y, -at.z), coat), at)))!;
  k = { prop: s.prop.length && s.hub ? join(s.prop, V(s.hub[0], 0, s.hub[1])) : null, glass: s.glass.length ? join(s.glass) : null, far: s.far.length ? join(s.far) : null, still: join(s.still), gear: join(s.gear), moving: s.moving.map(({ does, at, axis, pieces }, n) => ({ name: does === 'rudder' ? `rudder${n || ''}` : `${does === 'tailplane' ? 'elevator' : does}${axis.y < 0 ? 'L' : 'R'}${does === 'elevon' || does === 'flap' ? n : ''}`, at, axis, g: join(pieces, at) })) }; skins.set(s, k); return k;
}
/** Shapes an aircraft ahead of time, so its first appearance in the sky costs nothing. */
export function prepare(kind: number): void { if (!typeAt(kind).shell) liteAircraft(kind, 0); }
const lite = new Map<AircraftType, THREE.BufferGeometry>();
export type Lite = THREE.Mesh & { lamps: Lamps };
/** The whole aircraft as one mesh and one draw call, for planes too far away to see details move. */
export function liteAircraft(kind: number, livery: number): Lite {
  const T = typeAt(kind), b = build(T); let g = lite.get(T);
  if (!g) lite.set(T, (g = mergeGeometries([b.hull, ...b.moving.map((m) => m.g.clone().translate(m.at.x, m.at.y, m.at.z)), ...(T.gear.folds ? [] : wheelsOf(T).map(([x, y, z, k]) => b.wheel.clone().scale(k, k, k).translate(x, y, z)))])!));
  const m = new THREE.Mesh(g, paintFor(T, livery)) as Lite; m.frustumCulled = false; m.lamps = new Lamps(T, glowOf(T, b, () => b.spots)); m.add(m.lamps.mesh);
  if (T.shell) void shellFor(T.id).then((s) => { if (!s) return; let whole = far.get(s); if (!whole) { const k = skinOf(s); far.set(s, (whole = k.far ?? mergeGeometries([k.still, ...k.moving.map((p) => p.g.clone().translate(p.at.x, p.at.y, p.at.z))])!)); } m.geometry = whole; m.lamps.mesh.geometry = glowOf(T, s, () => spotsOf(T, skinOf(s).still.attributes.position)); }); return m;
}
const far = new WeakMap<Shell, THREE.BufferGeometry>();
/** Paint shared by everyone who wears it, and how many do. Pilots can mix any colour, so paint nobody wears any more is thrown away. */
const paints = new Map<string, { m: THREE.Material; worn: number }>();
const paintFor = (T: AircraftType, i: number) => { const k = `${T.id}${i}`; let p = paints.get(k); if (!p) paints.set(k, (p = { m: paint(liveryFor(T, i), T, undefined, undefined, MOBILE ? 'plain' : 'varnish'), worn: 0 })); p.worn++; return p.m; };
const takeOff = (T: AircraftType, i: number) => { const k = `${T.id}${i}`, p = paints.get(k); if (p && --p.worn <= 0) { paints.delete(k); p.m.dispose(); } };
/** Gives up a mesh from `liteAircraft`. Its shape is kept for the next one of that type. */
export function dropLite(kind: number, livery: number): void { takeOff(typeAt(kind), livery); }
const lampPaint = new THREE.MeshBasicMaterial({ vertexColors: true });

export class AircraftModel {
  /** Children are in body axes; set position (camera-relative) and quaternion on this group. */
  readonly group = new THREE.Group(); readonly type: AircraftType;
  private parts = new Map<string, { m: THREE.Mesh; axis: THREE.Vector3 }>(); private at: [number, number, number, number][];
  private props: THREE.Mesh[] = []; private disc: THREE.Mesh | null = null; private wheels: THREE.Object3D[] = []; private glass: THREE.Mesh | null = null; /** Seats and dashboard of our own, only for the pilot when the drawn aircraft has its own. */ private seats: THREE.Mesh | null = null; private trim: THREE.Mesh; private panel: THREE.Mesh | null = null;
  /** Wheels of an aircraft from a model file: all in one piece. */ private legs: THREE.Group | null = null;
  private angle = 0; private fold = 0; private inside = { value: 0 }; private burn = { value: 0 }; private flame: Flame | null = null; private collar: Collar | null = null;

  private own: boolean; private livery: number; private gone = false; private lights: THREE.BufferGeometry | null = null; private glow: Lamps;
  /** `own` gives the player's aircraft its own paint, so sitting inside it does not affect anyone else's. */
  constructor(kind: number, livery: number, own = false) {
    this.own = own; this.livery = livery; const T = (this.type = typeAt(kind)), b = build(T), E = T.engine, mat = own ? paint(liveryFor(T, livery), T, this.inside, this.burn) : paintFor(T, livery), add = (g: THREE.BufferGeometry, to: THREE.Object3D = this.group) => { const m = new THREE.Mesh(g, mat); to.add(m); return m; };
    const hull = add(b.hull); if (b.cabin) this.seats = add(b.cabin); this.trim = add(b.trim); this.trim.visible = false; const lamps = new THREE.Mesh(b.lamps, lampPaint); this.group.add(lamps);
    for (const s of b.moving) { const m = add(s.g); m.position.copy(s.at); this.parts.set(s.name, { m, axis: s.axis }); }
    if (E.kind !== 'jet') {
      const p = add(b.prop); p.position.set(E.x, 0, 0); this.props.push(p);
      this.disc = new THREE.Mesh(new THREE.CircleGeometry(E.diameter / 2, 40).rotateY(Math.PI / 2), overSky(new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: { a: { value: 0 }, size: { value: E.diameter / 2 } },
        vertexShader: 'varying vec2 v; uniform float size; void main(){ v=position.yz/size; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: 'varying vec2 v; uniform float a; void main(){ float r=length(v); float t=smoothstep(.92,.94,r)*(1.-smoothstep(.97,1.,r)); gl_FragColor=vec4(mix(vec3(.05),vec3(1.2,.95,.35),t),a*(.07+.03*sin(atan(v.y,v.x)*2.)+t*.09)*(1.-smoothstep(.98,1.,r))*smoothstep(.15,.3,r)); }',
      }))); this.disc.layers.set(GLOW_LAYER);
      this.disc.position.set(E.x + 0.02, 0, 0); this.group.add(this.disc);
    } else if (E.pods) for (const s of [-1, 1]) { const p = add(b.prop); p.position.set(E.x + 0.72, E.pods.y * s, E.pods.z); this.props.push(p); }
    if (T.combat) { const end = T.body[T.body.length - 1], k = nozzleSize(T); this.flame = new Flame(E.x - 0.03 * k, 0, (end[2] + end[3]) / 2, k, shared.uNight); this.collar = new Collar(-0.6, 3.1); this.group.add(this.flame.mesh, this.collar.mesh); }
    this.at = wheelsOf(T); this.at.forEach(([x, y, z, k], i) => { const w = new THREE.Group(); w.position.set(x, y, z); add(b.wheel, w).scale.setScalar(k); if (T.gear.folds || (!i && T.gear.nose > T.gear.main)) add(b.nose, w); this.wheels.push(w); this.group.add(w); });
    if (b.glass) { this.glass = new THREE.Mesh(b.glass, overSky(MOBILE ? new THREE.MeshStandardMaterial({ color: T.combat ? 0x8a8168 : 0x9fb4b8, opacity: 0.3, roughness: 0.04, metalness: 0 }) : new THREE.MeshPhysicalMaterial({ color: T.combat ? 0x8a8168 : 0x9fb4b8, opacity: 0.3, roughness: 0.04, metalness: 0, clearcoat: 1 }))); this.glass.layers.set(GLOW_LAYER); this.glass.renderOrder = 2; this.group.add(this.glass); }
    this.glow = new Lamps(T, glowOf(T, b, () => b.spots), own); this.group.add(this.glow.mesh);
    this.group.traverse((o) => { o.frustumCulled = false; }); if (T.shell) this.wear(T, hull, lamps);
  }
  /** Swaps the built shape for the one from the file once that is here. Until then nothing shows, and if it never comes the built one does. */
  private wear(T: AircraftType, hull: THREE.Mesh, lamps: THREE.Mesh): void {
    this.glow.mesh.visible = false; const built: THREE.Object3D[] = [hull, lamps, ...[...this.parts.values()].map((p) => p.m), ...this.props, ...this.wheels], own = [this.glass, this.seats, this.disc].filter((o) => o !== null); for (const o of [...built, ...own]) o.visible = false;
    void shellFor(T.id).then((s) => {
      if (this.gone) return;
      if (!s) { for (const o of [...built, ...own, this.glow.mesh]) o.visible = true; this.seats = null; this.room = this.glass ? [this.glass.geometry] : null; return; } this.group.remove(...built); this.parts.clear(); this.props = []; this.wheels = [];
      const k = skinOf(s), add = (g: THREE.BufferGeometry, to: THREE.Object3D) => { const m = new THREE.Mesh(g, this.trim.material); m.frustumCulled = false; to.add(m); return m; };
      // Its lights sit on the wingtips and the tail of the drawn shape.
      const spots = spotsOf(T, k.still.attributes.position), lights = new THREE.Mesh(bulbs(T, spots, 0.43), lampPaint); lights.frustumCulled = false; this.lights = lights.geometry; this.group.add(lights); this.glow.mesh.geometry = glowOf(T, s, () => spots); this.glow.mesh.visible = !this.inside.value;
      if (k.prop && s.hub) { const [x, z, r] = s.hub, p = add(k.prop, this.group); p.position.set(x, 0, z); this.props.push(p); if (this.disc) { this.disc.position.set(x + 0.02, 0, z); this.disc.scale.setScalar((2 * r) / (T.engine.diameter)); this.disc.visible = true; } }
      const pilot = this.inside.value > 0.5; if (this.seats) this.seats.visible = pilot; if (this.glass) { if (k.glass) this.glass.geometry = k.glass; this.glass.visible = !!k.glass && !pilot; }
      if (!T.deck) this.room = k.glass ? [k.still, k.glass] : [k.still]; add(k.still, this.group); add(k.gear, (this.legs = new THREE.Group())); this.group.add(this.legs); for (const p of k.moving) { const m = add(p.g, this.group); m.position.copy(p.at); this.parts.set(p.name, { m, axis: p.axis }); }
    });
  }
  private crew: Captain[] = []; private room: THREE.BufferGeometry[] | null = null; /** Left out of the shadow, which knows nothing of joints. */ get people(): THREE.Object3D[] { return this.crew.map((c) => c.mesh); }
  /** The captain in the seat, and on a flight deck a second pilot. The windows of the airliners and the Bush are too dark to look into, so from outside nobody is drawn there. */
  man(dt: number, on: boolean, hands: Hands): void {
    if (on && !this.crew.length && !this.gone) { const T = this.type; this.crew = T.deck ? [new Captain(T), new Captain(T, true)] : [new Captain(T)]; for (const c of this.crew) this.group.add(c.mesh); }
    if (on && this.room && this.crew.length) { const seat = fit(this.type, this.room); for (const c of this.crew) c.seat = seat; this.room = null; }
    for (const c of this.crew) if ((c.mesh.visible = on && (hands.inside || !(this.type.deck || this.type.id === 'bush')))) c.update(dt, hands);
  }
  set cockpit(on: boolean) { if (this.glass) this.glass.visible = !on; if (this.seats && this.type.shell && this.legs) this.seats.visible = on; this.trim.visible = on; if (on || this.inside.value) this.glow.mesh.visible = !on; this.inside.value = on ? 1 : 0; if (this.panel) this.panel.visible = on; }
  /** Hangs the live instrument picture on the dashboard. */
  addPanel(tex: THREE.Texture): void {
    const [x, l, r, t, b] = panelOf(this.type), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([x, l, t, x, r, t, x, l, b, x, r, b], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2)); g.setIndex([0, 2, 1, 1, 2, 3]);
    this.panel = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, color: new THREE.Color(1.35, 1.35, 1.35) })); this.panel.frustumCulled = false; this.panel.visible = false; this.group.add(this.panel);
  }
  /** Frees what only this aircraft uses on the graphics chip. Shapes are shared by every aircraft of a type, so they stay. */
  dispose(): void {
    if (this.gone) return; this.gone = true; for (const c of this.crew) c.dispose(); if (this.own) (this.trim.material as THREE.Material).dispose(); else takeOff(this.type, this.livery); this.lights?.dispose(); this.glow.dispose(); if (this.glass) (this.glass.material as THREE.Material).dispose();
    for (const m of [this.disc, this.panel, this.flame?.mesh, this.collar?.mesh]) if (m) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } this.group.removeFromParent(); this.group.clear();
  }
  repaint(livery: number): void { const m = paint(liveryFor(this.type, livery), this.type, this.inside, this.burn), old = this.trim.material as THREE.Material; this.group.traverse((o) => { if (o instanceof THREE.Mesh && o.material === old) o.material = m; }); old.dispose(); }

  pose(p: Pose): void {
    const T = this.type, set = (n: string, a: number) => { const s = this.parts.get(n); if (s) s.m.quaternion.setFromAxisAngle(s.axis, a); };
    // Hinge axes point outboard, so left and right need opposite signs for the same movement.
    set('aileronL', -p.aileron); set('aileronR', -p.aileron); set('elevatorL', p.elevator); set('elevatorR', -p.elevator);
    // The back edge of a delta wing works as ailerons and elevators at once.
    for (const [n, s] of this.parts) if (n.startsWith('flap')) set(n, s.axis.y < 0 ? p.flaps : -p.flaps); else if (n.startsWith('elevon')) set(n, (s.axis.y < 0 ? 1 : -1) * p.elevator - p.aileron); else if (n.startsWith('rudder')) set(n, p.rudder);
    this.glow.set(p.lit ?? DARK); this.angle += ((p.rpm * 2 * Math.PI) / 60) * p.dt * (this.disc ? 1 : 0.13); const blur = Math.min(1, Math.max(0, (p.rpm - 350) / 500));
    for (const m of this.props) { m.rotation.x = this.angle; m.visible = !this.disc || blur < 0.95; } if (this.disc) (this.disc.material as THREE.ShaderMaterial).uniforms.a.value = blur * (this.inside.value ? 0.4 : 1);
    if (this.flame) { this.burn.value = Math.max(p.burner ?? 0, 0.3 * (p.glow ?? 0)); this.flame.update(p.burner ?? 0, p.dt); this.collar!.update(this.inside.value ? 0 : p.collar ?? 0, p.day ?? 1, p.dt); set('airbrake', -(p.airbrake ?? 0) * 52 * DEG); }
    const want = T.gear.folds && p.up ? 1 : 0; this.fold += Math.sign(want - this.fold) * Math.min(p.dt * (T.deck ? 0.25 : 0.6), Math.abs(want - this.fold));
    const g = p.gear ?? [0, 0, 0]; this.wheels.forEach((w, i) => { w.position.z = this.at[i][2] - g[i] - this.fold * (T.deck ? 2.3 : T.combat ? 1.3 : 0.95); w.visible = this.fold < 0.98; }); if (this.legs) { this.legs.position.z = -this.fold * 3 - Math.min(g[1], g[2]); this.legs.visible = this.fold < 0.98; } if (this.wheels.length) this.wheels[0].rotation.z = (T.gear.nose < T.gear.main ? -1 : 1) * (p.steer ?? 0);
  }
}
