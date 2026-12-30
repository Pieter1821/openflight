/** Shadows that mountains throw over the land behind them. The heights are laid out along the light, so one walk down each row finds everything that is in the shade. No graphics in here, so it can be tested. */
export const MAP = 512;
/** How wide the fine and the coarse map are, in metres. */
export const NEAR = 15000, FAR = 64000;
/** `lat` and `lon` are the middle, `e` and `n` the way the light travels over the ground, and `tan` how steeply it falls. */
export interface RidgeAsk { lat: number; lon: number; e: number; n: number; tan: number }
export interface RidgeReply extends RidgeAsk { data: Uint8Array }

/** Walks down each row. `over` becomes how far the shadow reaches above the ground, below zero where the sun shines, and `top` the height of its upper edge. */
export function sweep(h: Float32Array, N: number, step: number, tan: number, start: ((row: number) => number) | null, over: Float32Array, top: Float32Array): void {
  const fall = step * tan; for (let j = 0; j < N; j++) { let t = start ? start(j) : -1e9; for (let i = 0, k = j * N; i < N; i++, k++) { t -= fall; const g = h[k]; over[k] = t - g; if (g > t) t = g; top[k] = t; } }
}
/** Both maps in one picture: fine in red up to 64 m either way, coarse in green up to 128 m, and in blue the whole height of the shadow in steps of 8 m, for aircraft. */
export function ridges(ask: RidgeAsk, land: (e: number, n: number, fine: boolean) => number): RidgeReply {
  const N = MAP, data = new Uint8Array(N * N * 4), h = new Float32Array(N * N), over = new Float32Array(N * N), top = new Float32Array(N * N), wide = new Float32Array(N * N);
  const fill = (W: number, fine: boolean) => { for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) { const u = ((i + 0.5) / N - 0.5) * W, v = ((j + 0.5) / N - 0.5) * W; h[k] = land(u * ask.e - v * ask.n, u * ask.n + v * ask.e, fine); } };
  fill(FAR, false); sweep(h, N, FAR / N, ask.tan, null, over, wide); for (let k = 0; k < N * N; k++) { data[k * 4 + 1] = Math.min(Math.max(127.5 + over[k], 0), 255); data[k * 4 + 2] = Math.min(Math.max(over[k] / 8, 0), 255); data[k * 4 + 3] = 255; }
  // A ridge outside the fine map still throws its shadow into it.
  const x = ((0.5 - NEAR / FAR / 2) * N) | 0; fill(NEAR, true); sweep(h, N, NEAR / N, ask.tan, (j) => { const y = (0.5 + ((j + 0.5) / N - 0.5) * (NEAR / FAR)) * N - 0.5, a = Math.floor(y), b = y - a; return wide[a * N + x] * (1 - b) + wide[(a + 1) * N + x] * b; }, over, top); for (let k = 0; k < N * N; k++) data[k * 4] = Math.min(Math.max(127.5 + over[k] * 2, 0), 255);
  return { ...ask, data };
}
/** 1 in the sun, 0 in the shade of a hill. `rel` is seen from the camera, in metres. */
export const RIDGE_GLSL = /* glsl */ `
uniform sampler2D uRidge; uniform vec4 uRidgeAt; uniform float uRidgeOn;
float ridge(vec3 rel){
  if(uRidgeOn<=0.) return 1.; vec2 g=vec2(dot(rel,uEast),dot(rel,uNorth)), q=vec2(dot(g,uRidgeAt.zw),dot(g,vec2(-uRidgeAt.w,uRidgeAt.z)))+uRidgeAt.xy, a=q/${NEAR.toFixed(1)}, b=q/${FAR.toFixed(1)};
  float m=max(abs(a.x),abs(a.y)), w=max(abs(b.x),abs(b.y)), k=smoothstep(.42,.49,m), s=0.; if(w>=.5) return 1.;
  if(k<1.) s=smoothstep(.6,5.,(textureLod(uRidge,a+.5,0.).r-.5)*127.5); if(k>0.) s=mix(s,smoothstep(3.,22.,(textureLod(uRidge,b+.5,0.).g-.5)*255.),k);
  return 1.-s*uRidgeOn*(1.-smoothstep(.42,.5,w));
}`;
