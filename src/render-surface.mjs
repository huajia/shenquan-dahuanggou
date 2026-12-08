import { canvasResolution, resizeCanvasBuffer } from "./canvas-compat.mjs";
// New renderer entry: real GPU sprite batches by default, no DOM or built-in skin.
const vertex = `attribute vec2 p;attribute vec2 uv;attribute vec4 tint;uniform vec2 viewport;varying vec2 vuv;varying vec4 vtint;void main(){gl_Position=vec4(p.x/viewport.x*2.0-1.0,1.0-p.y/viewport.y*2.0,0.0,1.0);vuv=uv;vtint=tint;}`;
const fragment = `precision mediump float;uniform sampler2D image;varying vec2 vuv;varying vec4 vtint;void main(){gl_FragColor=texture2D(image,vuv)*vtint;}`;
function shader(gl, type, source) {
  const s = gl.createShader(type);
  if (!s) throw Error("Shader allocation failed");
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw Error("Shader compile failed: " + message);
  }
  return s;
}
const inView = (s, w, h) =>
  s.x + s.width > 0 && s.x < w && s.y + s.height > 0 && s.y < h;
const whiteTint = Object.freeze([1, 1, 1, 1]),
  fullUV = Object.freeze([0, 0, 1, 1]);
function shape(s) {
  const c = s.color ?? whiteTint;
  return (
    Number.isFinite(s.x) &&
    Number.isFinite(s.y) &&
    Number.isFinite(s.width) &&
    Number.isFinite(s.height) &&
    s.width > 0 &&
    s.height > 0 &&
    c.length === 4 &&
    Number.isFinite(c[0]) &&
    Number.isFinite(c[1]) &&
    Number.isFinite(c[2]) &&
    Number.isFinite(c[3])
  );
}
function writeVertex(data, at, x, y, u, v, color) {
  data[at] = x;
  data[at + 1] = y;
  data[at + 2] = u;
  data[at + 3] = v;
  data[at + 4] = color[0];
  data[at + 5] = color[1];
  data[at + 6] = color[2];
  data[at + 7] = color[3];
}
export class WebGLSprites {
  constructor(
    canvas,
    gl,
    {
      capacity = 2048,
      maxTextureBytes = 32 * 1024 * 1024,
      onLost = () => {},
      onRestored = () => {},
    } = {},
  ) {
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 16384 ||
      !Number.isFinite(maxTextureBytes) ||
      maxTextureBytes < 4
    )
      throw Error("Invalid GPU budget");
    Object.assign(this, {
      canvas,
      gl,
      capacity,
      maxTextureBytes,
      onLost,
      onRestored,
    });
    this.closed = false;
    this.lost = false;
    this.sources = new Map();
    this.textureBytes = 0;
    this.frame = 0;
    this.data = new Float32Array(capacity * 4 * 8);
    this.count = 0;
    this.bound = null;
    this.width = 1;
    this.height = 1;
    this.backend = "webgl";
    this.lostEvent = (e) => {
      e.preventDefault();
      this.lost = true;
      this.count = 0;
      this.bound = null;
      this.lastSource = null;
      this.sources.clear();
      this.textureBytes = 0;
      this.onLost();
    };
    this.restoredEvent = () => {
      if (this.closed) return;
      this.sources.clear();
      this.textureBytes = 0;
      this.lost = false;
      try {
        this.init();
        this.onRestored();
      } catch (error) {
        this.lost = true;
        this.onLost(error);
      }
    };
    try {
      this.init();
    } catch (e) {
      this.dispose();
      throw e;
    }
    canvas.addEventListener("webglcontextlost", this.lostEvent);
    canvas.addEventListener("webglcontextrestored", this.restoredEvent);
  }
  init() {
    const g = this.gl;
    let vs, fs;
    try {
      vs = shader(g, g.VERTEX_SHADER, vertex);
      fs = shader(g, g.FRAGMENT_SHADER, fragment);
      this.program = g.createProgram();
      g.attachShader(this.program, vs);
      g.attachShader(this.program, fs);
      g.linkProgram(this.program);
      if (!g.getProgramParameter(this.program, g.LINK_STATUS))
        throw Error("Shader link failed: " + g.getProgramInfoLog(this.program));
    } finally {
      if (vs) g.deleteShader(vs);
      if (fs) g.deleteShader(fs);
    }
    this.buffer = g.createBuffer();
    if (!this.buffer) throw Error("GPU buffer allocation failed");
    g.bindBuffer(g.ARRAY_BUFFER, this.buffer);
    g.bufferData(g.ARRAY_BUFFER, this.data.byteLength, g.DYNAMIC_DRAW);
    g.useProgram(this.program);
    this.indices = g.createBuffer();
    if (!this.indices) throw Error("GPU index buffer allocation failed");
    const indices = new Uint16Array(this.capacity * 6);
    for (let quad = 0; quad < this.capacity; quad++) {
      const first = quad * 4,
        at = quad * 6;
      indices[at] = first;
      indices[at + 1] = first + 1;
      indices[at + 2] = first + 2;
      indices[at + 3] = first + 2;
      indices[at + 4] = first + 1;
      indices[at + 5] = first + 3;
    }
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, this.indices);
    g.bufferData(g.ELEMENT_ARRAY_BUFFER, indices, g.STATIC_DRAW);
    this.textureLimit = g.getParameter(g.MAX_TEXTURE_SIZE);
    for (const [name, size, offset] of [
      ["p", 2, 0],
      ["uv", 2, 8],
      ["tint", 4, 16],
    ]) {
      const at = g.getAttribLocation(this.program, name);
      if (at < 0) throw Error("Missing shader input: " + name);
      g.enableVertexAttribArray(at);
      g.vertexAttribPointer(at, size, g.FLOAT, false, 32, offset);
    }
    this.viewportUniform = g.getUniformLocation(this.program, "viewport");
    g.uniform1i(g.getUniformLocation(this.program, "image"), 0);
    g.activeTexture(g.TEXTURE0);
    g.enable(g.BLEND);
    g.blendFuncSeparate(
      g.SRC_ALPHA,
      g.ONE_MINUS_SRC_ALPHA,
      g.ONE,
      g.ONE_MINUS_SRC_ALPHA,
    );
    g.disable(g.DEPTH_TEST);
    g.disable(g.CULL_FACE);
    g.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.white = {
      width: 1,
      height: 1,
      data: new Uint8Array([255, 255, 255, 255]),
    };
    this.metrics = {
      submitted: 0,
      culled: 0,
      sprites: 0,
      drawCalls: 0,
      uploads: 0,
      vertexUploadBytes: 0,
      textureBytes: 0,
    };
  }
  resize({ width, height, dpr = globalThis.devicePixelRatio || 1 }) {
    if (![width, height].every((v) => Number.isFinite(v) && v > 0))
      throw Error("Invalid logical surface size");
    this.flush();
    const r = canvasResolution({ width, height }, dpr);
    this.width = width;
    this.height = height;
    const changed = resizeCanvasBuffer(this.canvas, r);
    if (changed) this.gl.viewport(0, 0, r.width, r.height);
    return changed;
  }
  begin({ clear = [0, 0, 0, 0] } = {}) {
    if (this.closed || this.lost) return false;
    if (clear.length !== 4 || !clear.every(Number.isFinite))
      throw Error("Invalid clear color");
    this.flush();
    this.frame++;
    this.metrics = {
      submitted: 0,
      culled: 0,
      sprites: 0,
      drawCalls: 0,
      uploads: 0,
      vertexUploadBytes: 0,
      textureBytes: this.textureBytes,
    };
    const g = this.gl;
    g.useProgram(this.program);
    g.uniform2f(this.viewportUniform, this.width, this.height);
    g.clearColor(...clear);
    g.clear(g.COLOR_BUFFER_BIT);
    this.bound = null;
    return true;
  }
  texture(source) {
    const prior = this.sources.get(source);
    if (prior) {
      if (this.lastSource !== source) {
        this.sources.delete(source);
        this.sources.set(source, prior);
        this.lastSource = source;
      }
      return prior.texture;
    }
    const g = this.gl,
      width = source.naturalWidth ?? source.videoWidth ?? source.width,
      height = source.naturalHeight ?? source.videoHeight ?? source.height;
    if (
      ![width, height].every((v) => Number.isFinite(v) && v > 0) ||
      width > this.textureLimit ||
      height > this.textureLimit
    )
      throw Error("Texture not decoded or exceeds GPU limit");
    const bytes = width * height * 4;
    if (bytes > this.maxTextureBytes)
      throw Error("Texture exceeds memory budget");
    this.flush();
    while (this.textureBytes + bytes > this.maxTextureBytes) {
      const oldest = this.sources.keys().next();
      if (oldest.done) throw Error("No evictable texture");
      this.release(oldest.value);
    }
    const texture = g.createTexture();
    if (!texture) throw Error("Texture allocation failed");
    try {
      g.bindTexture(g.TEXTURE_2D, texture);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      if (source.data)
        g.texImage2D(
          g.TEXTURE_2D,
          0,
          g.RGBA,
          width,
          height,
          0,
          g.RGBA,
          g.UNSIGNED_BYTE,
          source.data,
        );
      else
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source);
      if (g.getError() !== g.NO_ERROR) throw Error("Texture upload failed");
    } catch (e) {
      g.deleteTexture(texture);
      throw e;
    }
    this.lastSource = source;
    this.sources.set(source, { texture, bytes });
    this.textureBytes += bytes;
    this.metrics.uploads++;
    return texture;
  }
  sprite(s) {
    if (this.closed || this.lost) return false;
    if (!shape(s)) throw Error("Invalid sprite geometry/color");
    this.metrics.submitted++;
    if (!inView(s, this.width, this.height)) {
      this.metrics.culled++;
      return false;
    }
    const source = s.image ?? this.white,
      texture = this.texture(source);
    if (this.bound !== texture || this.count >= this.capacity) this.flush();
    this.bound = texture;
    const { x, y, width: w, height: h } = s,
      [u0, v0, u1, v1] = s.uv ?? fullUV,
      color = s.color ?? whiteTint;
    if (
      !Number.isFinite(u0) ||
      !Number.isFinite(v0) ||
      !Number.isFinite(u1) ||
      !Number.isFinite(v1)
    )
      throw Error("Invalid sprite UV");
    const at = this.count * 32,
      data = this.data;
    writeVertex(data, at, x, y, u0, v0, color);
    writeVertex(data, at + 8, x + w, y, u1, v0, color);
    writeVertex(data, at + 16, x, y + h, u0, v1, color);
    writeVertex(data, at + 24, x + w, y + h, u1, v1, color);
    this.count++;
    this.metrics.sprites++;
    return true;
  }
  flush() {
    if (!this.count || this.closed || this.lost) return;
    const g = this.gl;
    g.bindTexture(g.TEXTURE_2D, this.bound);
    g.bindBuffer(g.ARRAY_BUFFER, this.buffer);
    const vertices = this.data.subarray(0, this.count * 32);
    g.bufferSubData(g.ARRAY_BUFFER, 0, vertices);
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, this.indices);
    g.drawElements(g.TRIANGLES, this.count * 6, g.UNSIGNED_SHORT, 0);
    this.metrics.vertexUploadBytes += vertices.byteLength;
    this.metrics.drawCalls++;
    this.count = 0;
  }
  end() {
    this.flush();
    this.metrics.textureBytes = this.textureBytes;
    return this.snapshot();
  }
  release(source) {
    const row = this.sources.get(source);
    if (!row) return false;
    this.flush();
    this.gl.deleteTexture(row.texture);
    this.sources.delete(source);
    if (this.lastSource === source) this.lastSource = null;
    this.textureBytes -= row.bytes;
    this.bound = null;
    return true;
  }
  snapshot() {
    return {
      backend: this.backend,
      lost: this.lost,
      closed: this.closed,
      ...this.metrics,
      textureBytes: this.textureBytes,
    };
  }
  dispose() {
    if (this.closed) return;
    this.count = 0;
    this.closed = true;
    this.lastSource = null;
    this.canvas.removeEventListener("webglcontextlost", this.lostEvent);
    this.canvas.removeEventListener("webglcontextrestored", this.restoredEvent);
    for (const row of this.sources.values()) this.gl.deleteTexture(row.texture);
    this.sources.clear();
    this.textureBytes = 0;
    if (this.indices) this.gl.deleteBuffer(this.indices);
    if (this.buffer) this.gl.deleteBuffer(this.buffer);
    if (this.program) this.gl.deleteProgram(this.program);
  }
}
export class CanvasSprites {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    if (!this.ctx) throw Error("Canvas2D unavailable");
    this.backend = "canvas2d";
    this.width = 1;
    this.height = 1;
    this.closed = false;
  }
  resize({ width, height, dpr = globalThis.devicePixelRatio || 1 }) {
    const r = canvasResolution({ width, height }, dpr);
    if (!r) throw Error("Invalid surface size");
    this.width = width;
    this.height = height;
    return resizeCanvasBuffer(this.canvas, r);
  }
  begin({ clear = [0, 0, 0, 0] } = {}) {
    if (this.closed) return false;
    const c = this.ctx;
    c.setTransform(
      this.canvas.width / this.width,
      0,
      0,
      this.canvas.height / this.height,
      0,
      0,
    );
    c.clearRect(0, 0, this.width, this.height);
    if (clear[3]) {
      c.fillStyle = `rgba(${clear[0] * 255},${clear[1] * 255},${clear[2] * 255},${clear[3]})`;
      c.fillRect(0, 0, this.width, this.height);
    }
    this.metrics = { submitted: 0, culled: 0, sprites: 0, drawCalls: 0 };
    return true;
  }
  sprite(s) {
    if (this.closed) return false;
    if (!shape(s)) throw Error("Invalid sprite");
    this.metrics.submitted++;
    if (!inView(s, this.width, this.height)) {
      this.metrics.culled++;
      return false;
    }
    const c = this.ctx,
      color = s.color ?? [1, 1, 1, 1];
    c.globalAlpha = color[3];
    if (s.image) {
      if (color.slice(0, 3).some((v) => v !== 1))
        throw Error(
          "Canvas fallback does not support tinted textures; provide precolored images",
        );
      if (s.uv) {
        const [u, v, u1, v1] = s.uv,
          w = s.image.naturalWidth ?? s.image.width,
          h = s.image.naturalHeight ?? s.image.height;
        c.drawImage(
          s.image,
          u * w,
          v * h,
          (u1 - u) * w,
          (v1 - v) * h,
          s.x,
          s.y,
          s.width,
          s.height,
        );
      } else c.drawImage(s.image, s.x, s.y, s.width, s.height);
    } else {
      c.fillStyle = `rgb(${color[0] * 255},${color[1] * 255},${color[2] * 255})`;
      c.fillRect(s.x, s.y, s.width, s.height);
    }
    c.globalAlpha = 1;
    this.metrics.sprites++;
    this.metrics.drawCalls++;
    return true;
  }
  end() {
    return this.snapshot();
  }
  snapshot() {
    return { backend: this.backend, closed: this.closed, ...this.metrics };
  }
  dispose() {
    this.closed = true;
  }
  release() {
    return false;
  }
}
export function createRenderSurface({
  createCanvas = () => document.createElement("canvas"),
  backend = "auto",
  ...options
} = {}) {
  if (!["auto", "webgl", "canvas2d"].includes(backend))
    throw Error("Unknown renderer backend");
  let canvas = createCanvas(),
    reason = null;
  if (backend !== "canvas2d") {
    try {
      const gl = canvas.getContext("webgl", {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
      });
      if (!gl) throw Error("WebGL context unavailable");
      const renderer = new WebGLSprites(canvas, gl, options);
      return {
        canvas,
        renderer,
        backend: renderer.backend,
        fallbackReason: null,
      };
    } catch (e) {
      if (backend === "webgl") throw e;
      reason = e.message;
      const old = canvas;
      try {
        old
          .getContext("webgl")
          ?.getExtension("WEBGL_lose_context")
          ?.loseContext();
      } catch {}
      canvas = createCanvas();
      if (canvas === old)
        throw Error(
          "Fallback requires a fresh canvas; a context cannot switch from WebGL to 2D",
        );
    }
  }
  const renderer = new CanvasSprites(canvas);
  return {
    canvas,
    renderer,
    backend: renderer.backend,
    fallbackReason: reason,
  };
}
