// One opaque depth-tested draw for a textured height mesh. Projection matches H2DCamera.
const vertex = `
attribute vec3 world;
attribute vec3 material;
uniform vec3 target;
uniform vec4 view;
uniform vec4 lens;
uniform vec2 viewport;
uniform vec3 radialWarp;
varying vec3 surface;
varying float cameraDepth;
void main(){
 vec3 p=world-target;
 float horizontal=p.x*view.x-p.z*view.y;
 float forward=p.x*view.y+p.z*view.x;
 float depth=lens.x+forward*view.z-p.y*view.w;
 float x=(lens.z*2./viewport.x-1.)*depth+horizontal*lens.y*2./viewport.x;
 float y=(1.-lens.w*2./viewport.y)*depth+(p.y*view.z+forward*view.w)*lens.y*2./viewport.y;
 vec2 radial=vec2(x,y)-radialWarp.xy*depth;
 float strength=smoothstep(.43,1.11,length(radial/max(depth,20.)))*radialWarp.z*.17;
 gl_Position=vec4(vec2(x,y)+radial*strength,depth-39.99,depth);
 surface=material;
 cameraDepth=depth;
}`;
const fragment = `
precision mediump float;
uniform sampler2D rock;
uniform float directionalGrade;
varying vec3 surface;
varying float cameraDepth;
void main(){
 vec3 color=texture2D(rock,surface.xy).rgb;
 vec3 lit=color*surface.z;
 float key=clamp((surface.z-.52)*1.45,0.,1.);
 vec3 tint=mix(vec3(.76,.88,1.12),vec3(1.24,1.07,.89),key);
 float haze=smoothstep(270.,690.,cameraDepth)*.38;
 vec3 graded=mix(lit*tint,vec3(.20,.19,.23),haze);
 gl_FragColor=vec4(mix(lit,graded,directionalGrade),1.);
}`;

export function createHeightMeshRenderer(
  canvas,
  { allowSoftware = false } = {},
) {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    depth: true,
    premultipliedAlpha: true,
  });
  if (!gl) return null;
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "";
  if (
    !allowSoftware &&
    /swiftshader|llvmpipe|software rasterizer|basic render driver/i.test(
      renderer,
    )
  ) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  function shader(type, text) {
    const part = gl.createShader(type);
    gl.shaderSource(part, text);
    gl.compileShader(part);
    if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) {
      gl.deleteShader(part);
      return null;
    }
    return part;
  }
  const vs = shader(gl.VERTEX_SHADER, vertex),
    fs = shader(gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const buffer = gl.createBuffer(),
    texture = gl.createTexture();
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [name, offset] of [
    ["world", 0],
    ["material", 12],
  ]) {
    const attr = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr, 3, gl.FLOAT, false, 24, offset);
  }
  const [target, view, lens, viewport, grade, radialWarp] = [
    "target",
    "view",
    "lens",
    "viewport",
    "directionalGrade",
    "radialWarp",
  ].map((name) => gl.getUniformLocation(program, name));
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    gl.LINEAR_MIPMAP_LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.enable(gl.DEPTH_TEST);
  let previousMesh,
    previousImage,
    invalid = false;
  const lost = () => {
    invalid = true;
  };
  canvas.addEventListener("webglcontextlost", lost);
  return {
    dispose() {
      invalid = true;
      canvas.removeEventListener("webglcontextlost", lost);
      gl.deleteBuffer(buffer);
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    },
    draw({
      mesh,
      image,
      camera,
      look,
      width,
      height,
      dpr,
      directionalGrade = 0,
      warp,
    }) {
      if (invalid || gl.isContextLost() || !image) return false;
      const w = Math.ceil(width * dpr),
        h = Math.ceil(height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      if (mesh !== previousMesh) {
        gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
        previousMesh = mesh;
      }
      if (image !== previousImage) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          image,
        );
        gl.generateMipmap(gl.TEXTURE_2D);
        previousImage = image;
      }
      gl.uniform3fv(target, look);
      gl.uniform1f(grade, directionalGrade);
      if (warp)
        gl.uniform3f(
          radialWarp,
          (warp[0] * 2) / width - 1,
          1 - (warp[1] * 2) / height,
          warp[2],
        );
      else gl.uniform3f(radialWarp, 0, 0, 0);
      const { yaw, elevation, distance, focal, cx, cy } = camera;
      gl.uniform4f(
        view,
        Math.cos(yaw),
        Math.sin(yaw),
        Math.cos(elevation),
        Math.sin(elevation),
      );
      gl.uniform4f(lens, distance, focal, cx, cy);
      gl.uniform2f(viewport, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 6);
      return true;
    },
  };
}
