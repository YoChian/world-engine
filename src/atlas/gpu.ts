import { type Camera, type Tile, dotCamera } from './camera.ts'
import { basis } from '../planet/geo.ts'
const quad = `#version 300 es
void main(){
 vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
 gl_Position=vec4(p,0.,1.);
}`
const globe = `#version 300 es
precision highp float;
uniform sampler2D surface;
uniform float size;
uniform vec2 center;
uniform vec3 up;
uniform vec3 east;
uniform vec3 north;
uniform float light;
out vec4 color;
const float PI=3.14159265359;
void main(){
 vec2 q=(gl_FragCoord.xy-center)*(2./size);
 float r=length(q);
 float feather=2./size;
 if(r>1.+feather)discard;
 float z=sqrt(max(0.,1.-r*r));
 vec3 p=normalize(east*q.x+north*q.y+up*z);
 float lon=atan(p.y,p.x),lat=asin(clamp(p.z,-1.,1.));
 vec2 uv=vec2(.5+lon/(2.*PI),.5-lat/PI);
 vec2 dx=dFdx(uv),dy=dFdy(uv);
 dx.x-=round(dx.x);dy.x-=round(dy.x);
 vec3 albedo=textureGrad(surface,uv,dx,dy).rgb;
 float sun=clamp(dot(vec3(q,z),vec3(-.31,.41,.87)),0.,1.);
 float limb=pow(1.-z,3.4);
 vec3 sky=vec3(.37,.78,.98);
 vec3 lit=albedo*(.69+.39*sun);
 lit=mix(lit,sky,(.35+.29*sun)*limb)+vec3(.015,.045,.075)*pow(1.-z,1.4);
 lit+=vec3(.30,.53,.64)*pow(1.-z,13.);
 float alpha=1.-smoothstep(1.-feather,1.+feather,r);
 color=vec4(mix(albedo,lit,light),alpha);
}`
const terrain = `#version 300 es
precision highp float;
layout(location=0) in vec3 site;
uniform vec2 center;
uniform vec2 screen;
uniform float size;
uniform vec4 angle;
uniform float vertical;
out vec2 uv;
out vec3 position;
void main(){
 uv=site.xy;
 vec2 grid=(site.xy-.5)*vec2(1.,.75);
 float z=site.z*vertical;
 float x=dot(grid,vec2(angle.x,-angle.y));
 float y=dot(grid,vec2(angle.y,angle.x));
 float down=y*angle.w-z*angle.z;
 float near=y*angle.z+z*angle.w;
 float w=1.-near/${dotCamera};
 gl_Position=vec4((2.*center/screen-1.)*w+vec2(x,-down)*2.*size/screen,-near*.50,w);
 position=vec3(grid.x,-grid.y,z);
}`
const shade = `#version 300 es
precision highp float;
in vec2 uv;
in vec3 position;
uniform sampler2D surface;
uniform float light;
out vec4 color;
void main(){
 vec3 base=texture(surface,uv).rgb;
 vec3 normal=normalize(cross(dFdx(position),dFdy(position)));
 if(normal.z<0.)normal=-normal;
 float sun=dot(normal,vec3(-.43,.53,.73));
 float brightness=clamp(.70+.44*sun,.47,1.16);
 color=vec4(base*mix(1.,brightness,light),1.);
}`
type GL = WebGL2RenderingContext
function compile(gl: GL, vs: string, fs: string) {
  const program = gl.createProgram()!
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? '绘制程序编译失败')
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? '绘制程序链接失败')
  return program
}
export class Hardware {
  gl: GL
  sphere: WebGLProgram
  tile: WebGLProgram
  mesh: WebGLVertexArrayObject
  indices: WebGLBuffer
  points: WebGLBuffer
  texture: WebGLTexture
  source?: HTMLCanvasElement
  geometry?: Tile
  constructor(gl: GL) {
    this.gl = gl
    this.sphere = compile(gl, quad, globe)
    this.tile = compile(gl, terrain, shade)
    this.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    const ext = gl.getExtension('EXT_texture_filter_anisotropic')
    if (ext)
      gl.texParameterf(
        gl.TEXTURE_2D,
        ext.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(4, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
      )
    this.mesh = gl.createVertexArray()!
    gl.bindVertexArray(this.mesh)
    this.indices = gl.createBuffer()!
    this.points = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.points)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0)
    gl.enableVertexAttribArray(0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices)
    gl.bindVertexArray(null)
  }
  draw(
    c: Camera,
    surface: HTMLCanvasElement,
    ratio: number,
    tile: Tile | undefined,
    triangles: Uint32Array,
    light: number,
  ) {
    const gl = this.gl,
      w = gl.drawingBufferWidth,
      h = gl.drawingBufferHeight
    if (gl.isContextLost()) throw Error('显卡上下文暂时不可用')
    gl.viewport(0, 0, w, h)
    if (surface !== this.source) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, tile ? gl.CLAMP_TO_EDGE : gl.REPEAT)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, surface)
      gl.generateMipmap(gl.TEXTURE_2D)
      this.source = surface
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const program = tile ? this.tile : this.sphere
    gl.useProgram(program)
    const u = (key: string) => gl.getUniformLocation(program, key)
    const { cx, cy, size } = c.scene()
    gl.uniform1f(u('size'), size * ratio)
    gl.uniform2f(u('center'), cx * ratio, h - cy * ratio)
    gl.uniform1f(u('light'), light)
    if (!tile) {
      gl.bindVertexArray(null)
      gl.disable(gl.DEPTH_TEST)
      const { up, east, north } = basis(c.center)
      gl.uniform3fv(u('up'), up)
      gl.uniform3fv(u('east'), east)
      gl.uniform3fv(u('north'), north)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    } else {
      gl.enable(gl.DEPTH_TEST)
      gl.bindVertexArray(this.mesh)
      if (this.geometry !== tile) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.points)
        gl.bufferData(gl.ARRAY_BUFFER, tile.vertices, gl.STATIC_DRAW)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW)
        this.geometry = tile
      }
      gl.uniform2f(u('screen'), w, h)
      gl.uniform4f(u('angle'), Math.cos(c.yaw), Math.sin(c.yaw), Math.cos(c.tilt), Math.sin(c.tilt))
      gl.uniform1f(u('vertical'), c.vertical)
      gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_INT, 0)
      gl.bindVertexArray(null)
    }
  }
}
