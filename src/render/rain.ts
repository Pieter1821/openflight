import * as THREE from 'three';
import { add, clamp, scale, smoothstep, type V3 } from '../sim/geo.ts';
import { GLOW_LAYER, overSky, pick } from './shared.ts';

const COUNT = 4200, BOX = 26;
/** Drops fill a box that moves with the camera. Each one is a short line along the way it moves past you, so rain slants and stretches as you speed up. */
const VS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 seed; in float tip; uniform mat4 viewMatrix,projectionMatrix; uniform vec3 uShift,uRun; uniform float uClose; out float vA;
void main(){ vec3 p=mod(seed*${BOX}.+uShift,${BOX}.)-${BOX / 2}.; float d=length(p); p+=uRun*(tip-.5); vA=(1.-smoothstep(${BOX / 2 - 4}.,${BOX / 2}.,d))*smoothstep(uClose,uClose+1.5,d)*(tip<.5?.15:1.); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const FS = /* glsl */ `
precision highp float; precision highp sampler2D; in float vA; out vec4 o; uniform vec3 uSkyIrr,uSun,uUp; uniform float uSunE,uAmount,uDark,uPower;
void main(){ vec3 c=(uSkyIrr*.42+uSunE*.06*max(0.,dot(uSun,uUp)))+vec3(.07)*uDark; float a=vA*uAmount*.62; o=vec4(c*a,a); }`;

export class Rain {
  readonly mesh: THREE.LineSegments; private shift = { value: new THREE.Vector3() }; private run = { value: new THREE.Vector3() }; private amount = { value: 0 }; private close = { value: 0.4 }; private at: V3 = [0, 0, 0]; private last: V3 | null = null;
  constructor() {
    const g = new THREE.BufferGeometry(), seed = new Float32Array(COUNT * 6), tip = new Float32Array(COUNT * 2); for (let i = 0; i < COUNT; i++) { for (let j = 0; j < 3; j++) seed[i * 6 + j] = seed[i * 6 + 3 + j] = Math.random(); tip[i * 2 + 1] = 1; }
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 3)); g.setAttribute('tip', new THREE.BufferAttribute(tip, 1)); g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
    this.mesh = new THREE.LineSegments(g, overSky(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, uniforms: { ...pick('uSkyIrr', 'uSun', 'uUp', 'uSunE', 'uDark', 'uPower'), uShift: this.shift, uRun: this.run, uAmount: this.amount, uClose: this.close } }), false, true));
    this.mesh.layers.set(GLOW_LAYER); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 6;
  }
  /** `cam` is the camera, `up` points away from the ground, `wind` is the moving air, `below` is how far under the clouds you are in metres. */
  update(dt: number, cam: V3, up: V3, wind: V3, rain: number, below: number, inside: boolean): void {
    const k = rain * smoothstep(-60, 120, below); this.mesh.visible = k > 0.02; if (!this.mesh.visible) { this.last = cam; return; }
    const fall = add(scale(up, -8.5), wind), was = this.last ?? cam; let moved: V3 = [cam[0] - was[0], cam[1] - was[1], cam[2] - was[2]]; if (Math.hypot(...moved) > 60) moved = [0, 0, 0]; this.last = cam;
    // Where the drops went compared with the camera since the last picture.
    const step: V3 = [fall[0] * dt - moved[0], fall[1] * dt - moved[1], fall[2] * dt - moved[2]]; this.at = this.at.map((v, i) => (((v + step[i]) % BOX) + BOX) % BOX) as V3; this.shift.value.set(...this.at);
    const pace = dt > 0 ? 1 / dt : 0, rel = scale(step, pace), speed = Math.hypot(...rel), long = clamp(speed / 55, 0.16, 2.2); if (speed > 0.1) this.run.value.set(...scale(rel, long / speed));
    this.mesh.geometry.setDrawRange(0, 2 * Math.round(COUNT * clamp(0.25 + 0.75 * k, 0, 1))); this.amount.value = 0.45 + 0.55 * k; this.close.value = inside ? 2.6 : 0.4;
  }
}
