/** Thin WebGL2 layer: float render targets, a texture pool and typed uniforms. */
import { FRAGMENTS, type ProgramName, VERTEX } from '../engine/shaders';

export interface Tex { t: WebGLTexture; w: number; h: number; pooled: boolean }
type Value = number | boolean | ArrayLike<number> | number[][];
interface Program { p: WebGLProgram; uniforms: Map<string, { loc: WebGLUniformLocation; type: number }>; samplers: Map<string, { unit: number; target: number }> }
const flat = (v: Value): number[] => (Array.isArray(v) && Array.isArray(v[0]) ? (v as number[][]).flat() : Array.from(v as ArrayLike<number>));

export class GPU {
  readonly gl: WebGL2RenderingContext;
  readonly maxSize: number;
  /** True when 32-bit float targets are available. */
  readonly full: boolean;
  readonly wideGamut: boolean;
  private programs = new Map<ProgramName, Program>();
  private pool: Tex[] = [];
  private fbo: WebGLFramebuffer;

  constructor(readonly canvas: OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    const f32 = gl.getExtension('EXT_color_buffer_float');
    if (!f32 && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('float-targets');
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.wideGamut = 'drawingBufferColorSpace' in gl;
    if (this.wideGamut) { gl.drawingBufferColorSpace = 'display-p3'; }
    this.fbo = gl.createFramebuffer()!;
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.full = f32 ? this.probe(gl.RGBA32F, gl.FLOAT) : false;
    if (!this.full && !this.probe(gl.RGBA16F, gl.HALF_FLOAT)) throw new Error('float-targets');
  }
  private probe(format: number, type: number): boolean {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, 4, 4, 0, gl.RGBA, type, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.deleteTexture(t);
    return ok;
  }

  private program(name: ProgramName): Program {
    const hit = this.programs.get(name);
    if (hit) return hit;
    const gl = this.gl, p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENTS[name]]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${gl.getShaderInfoLog(s)}`);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${gl.getProgramInfoLog(p)}`);
    gl.useProgram(p);
    const uniforms: Program['uniforms'] = new Map(), samplers: Program['samplers'] = new Map();
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) ?? 0;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i)!, key = info.name.replace('[0]', ''), loc = gl.getUniformLocation(p, info.name)!;
      if (info.type === gl.SAMPLER_2D || info.type === gl.SAMPLER_3D || info.type === gl.UNSIGNED_INT_SAMPLER_2D) {
        const unit = samplers.size;
        gl.uniform1i(loc, unit);
        samplers.set(key, { unit, target: info.type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D });
      } else uniforms.set(key, { loc, type: info.type });
    }
    const out = { p, uniforms, samplers };
    this.programs.set(name, out);
    return out;
  }

  target(w: number, h: number): Tex {
    const i = this.pool.findIndex((t) => t.w === w && t.h === h);
    if (i >= 0) return this.pool.splice(i, 1)[0];
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, this.full ? gl.RGBA32F : gl.RGBA16F, w, h);
    this.nearest(gl.TEXTURE_2D);
    return { t, w, h, pooled: true };
  }
  private nearest(target: number) {
    const gl = this.gl;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  free(...list: (Tex | null | undefined)[]) {
    for (const t of list) {
      if (!t) continue;
      if (!t.pooled) { this.gl.deleteTexture(t.t); continue; }
      this.pool.push(t);
      if (this.pool.length > 14) this.gl.deleteTexture(this.pool.shift()!.t);
    }
  }
  trim() { for (const t of this.pool) this.gl.deleteTexture(t.t); this.pool = []; }

  /** Uploads float RGB(A) data or integer samples. `row` allows sub-rectangles of a larger array. */
  upload(data: ArrayBufferView, w: number, h: number, channels: 1 | 2 | 3 | 4, row?: { length: number; x: number; y: number }): Tex {
    const gl = this.gl, t = gl.createTexture()!, c = channels - 1;
    gl.bindTexture(gl.TEXTURE_2D, t);
    const [inner, format, type] = data instanceof Float32Array
      ? [[gl.R32F, gl.RG32F, gl.RGB32F, gl.RGBA32F][c], [gl.RED, gl.RG, gl.RGB, gl.RGBA][c], gl.FLOAT]
      : data instanceof Uint32Array ? [gl.R32UI, gl.RED_INTEGER, gl.UNSIGNED_INT]
        : data instanceof Uint16Array ? [[gl.R16UI, gl.RG16UI, gl.RGB16UI, gl.RGBA16UI][c], [gl.RED_INTEGER, gl.RG_INTEGER, gl.RGB_INTEGER, gl.RGBA_INTEGER][c], gl.UNSIGNED_SHORT]
          : [[gl.R8UI, gl.RG8UI, gl.RGB8UI, gl.RGBA8UI][c], [gl.RED_INTEGER, gl.RG_INTEGER, gl.RGB_INTEGER, gl.RGBA_INTEGER][c], gl.UNSIGNED_BYTE];
    if (row) { gl.pixelStorei(gl.UNPACK_ROW_LENGTH, row.length); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, row.x); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, row.y); }
    const view = data instanceof Uint8ClampedArray ? new Uint8Array(data.buffer, data.byteOffset, data.length) : data;
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, view as ArrayBufferView);
    if (row) { gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); }
    this.nearest(gl.TEXTURE_2D);
    return { t, w, h, pooled: false };
  }
  upload3D(data: Float32Array, n: number): Tex {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, n, n, n, 0, gl.RGBA, gl.FLOAT, data);
    this.nearest(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    return { t, w: n, h: n, pooled: false };
  }

  /** Half-float RGBA volume with linear filtering. */
  uploadVolume(data: Float32Array, w: number, h: number, d: number): Tex {
    const gl = this.gl, t = gl.createTexture()!, T = gl.TEXTURE_3D;
    gl.bindTexture(T, t);
    gl.texImage3D(T, 0, gl.RGBA16F, w, h, d, 0, gl.RGBA, gl.FLOAT, data);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(T, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(T, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    return { t, w, h, pooled: false };
  }

  /**
   * Runs one pass into a new target of the given size, or into the canvas when `size` is null.
   * Heavy passes are drawn in `strips`, one after another: a single draw that runs for seconds makes browsers and drivers reset the GPU.
   */
  run(name: ProgramName, size: { w: number; h: number } | null, textures: Record<string, Tex | null | undefined>, uniforms: Record<string, Value> = {}, strips = 1): Tex {
    const gl = this.gl, prog = this.program(name), out = size ? this.target(size.w, size.h) : null;
    gl.useProgram(prog.p);
    for (const [key, s] of prog.samplers) {
      gl.activeTexture(gl.TEXTURE0 + s.unit);
      gl.bindTexture(s.target, textures[key]?.t ?? null);
    }
    for (const key in uniforms) {
      const u = prog.uniforms.get(key), v = uniforms[key];
      if (!u) continue;
      switch (u.type) {
        case gl.FLOAT: if (typeof v === 'object') gl.uniform1fv(u.loc, flat(v)); else gl.uniform1f(u.loc, v as number); break;
        case gl.BOOL: case gl.INT: gl.uniform1i(u.loc, Number(v)); break;
        case gl.UNSIGNED_INT: gl.uniform1ui(u.loc, (v as number) >>> 0); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, flat(v)); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, flat(v)); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, flat(v)); break;
        case gl.INT_VEC2: gl.uniform2iv(u.loc, flat(v)); break;
        case gl.INT_VEC4: gl.uniform4iv(u.loc, flat(v)); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, true, flat(v)); break;
        default: throw new Error(`${name}.${key}: unsupported uniform`);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? this.fbo : null);
    if (out) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out.t, 0);
    gl.viewport(0, 0, out?.w ?? this.canvas.width, out?.h ?? this.canvas.height);
    if (out && strips > 1) {
      const step = Math.max(1, Math.ceil(out.h / strips));
      gl.enable(gl.SCISSOR_TEST);
      for (let y = 0; y < out.h; y += step) { gl.scissor(0, y, out.w, step); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish(); }
      gl.disable(gl.SCISSOR_TEST);
    } else gl.drawArrays(gl.TRIANGLES, 0, 3);
    return out ?? { t: null as unknown as WebGLTexture, w: this.canvas.width, h: this.canvas.height, pooled: false };
  }

  read(tex: Tex, x = 0, y = 0, w = tex.w, h = tex.h, into?: Float32Array): Float32Array {
    const gl = this.gl, out = into ?? new Float32Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.t, 0);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, out);
    if (gl.isContextLost()) throw new Error('context-lost');
    return out;
  }
}
