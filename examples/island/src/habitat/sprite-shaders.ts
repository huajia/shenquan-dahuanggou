// Screen-facing art, rooted in the same world and depth range as the terrain.
// Give the art the depth of an upright cutout instead of the constant depth of
// its foot. Otherwise low grass behind a resident cuts into its raised body.
export const groundedSpriteVertex = /* glsl */ `
precision highp float;
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform vec3 uZOrigin;
uniform vec3 uZAxis;
in vec3 position;
in vec2 uv;
in vec3 aPlace;
in vec4 aFrame;
in vec4 aBox;
in float aFlip;
in float aWater;
in float aId;
out vec2 vUv;
flat out float vId;
out float vWater;
out float vHeight;
out vec3 vWorld;
void main(){
  vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
  vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
  vec3 back=vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]);
  float x=(aBox.x+uv.x*aBox.z)*aFlip;
  float y=aBox.y+uv.y*aBox.w;
  vec3 world=aPlace+right*x+up*y;
  bool submerged=aWater>1.5;
  if(submerged){vec3 along=normalize(vec3(up.x,0.0,up.z)+vec3(0.00001));world=aPlace+right*x+along*y*0.68;}
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.0);
  // Up to 55 degrees this is exactly the depth of a vertical plane. Bound
  // relief near the overhead view so a tall sprite cannot reach through hills.
  float relief=(submerged?0.0:max(0.0,y))*min(1.43,max(0.0,back.y)/max(0.2,up.y));
  vec3 solid=world+back*relief;
  gl_Position.z=dot(solid-uZOrigin,uZAxis)*gl_Position.w;
  vUv=aFrame.xy+uv*aFrame.zw;
  vWorld=world;vWater=aWater;vHeight=y;vId=aId;
}`;

export function spriteGeometryAttributes() {
  return { aPlace: 3, aFrame: 4, aBox: 4, aFlip: 1, aWater: 1, aId: 1 };
}
