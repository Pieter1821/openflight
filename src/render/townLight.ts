/** The light that towns throw on the ground, on the water and under the clouds. It comes from two maps seen from above, `streets.ts` keeps them: one close by that shows single streets, and one far around that shows towns. Red in them is orange light, green is white light. `uTownK` holds how bright it is, whether the close map is there, and how strongly water and clouds pick it up; `uTownFar` lets the wide map come in slowly. */
export const TOWN_GLSL = /* glsl */ `
uniform sampler2D uTownA,uTownB; uniform vec4 uTownE[2],uTownN[2],uTownK; uniform float uTownFar; uniform vec3 uTownHue[2];
vec3 townHue(vec2 t){ return uTownHue[0]*t.r+uTownHue[1]*t.g; }
float townIn(vec2 p,float a,float b){ vec2 e=abs(p-.5); return 1.-smoothstep(a,b,max(e.x,e.y)); }
/* On the ground, sharp enough to see the streets. */
vec3 townAt(vec3 rel){
  vec2 a=vec2(dot(rel,uTownE[0].xyz)+uTownE[0].w,dot(rel,uTownN[0].xyz)+uTownN[0].w), b=vec2(dot(rel,uTownE[1].xyz)+uTownE[1].w,dot(rel,uTownN[1].xyz)+uTownN[1].w);
  vec2 t=texture(uTownB,b).rg*townIn(b,.44,.5)*uTownFar, s=texture(uTownA,a).rg; return townHue(mix(t,s,townIn(a,.4,.49)*uTownK.y))*uTownK.x;
}
/* Blurred, for whatever sees many streets at once. */
vec3 townSoft(vec3 rel,float lod){ vec2 b=vec2(dot(rel,uTownE[1].xyz)+uTownE[1].w,dot(rel,uTownN[1].xyz)+uTownN[1].w); return townHue(textureLod(uTownB,b,lod).rg*townIn(b,.44,.5)*uTownFar)*uTownK.x; }
vec3 townNear(vec3 rel,float lod){ vec2 a=vec2(dot(rel,uTownE[0].xyz)+uTownE[0].w,dot(rel,uTownN[0].xyz)+uTownN[0].w); return townHue(textureLod(uTownA,a,lod).rg*townIn(a,.4,.49))*uTownK.x*uTownK.y; }
`;
