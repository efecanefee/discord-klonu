import { memo, useEffect, useRef, useState, type ReactNode } from 'react';

// SM3.0: canli arka plan. Temanin renklerinden (zemin + iki vurgu) uretilen,
// cok yavas akan bir "mesh gradyan" — WebGL fragment shader'i.
//
// Maliyet bilerek dusuk tutuldu:
//  - tuval ekranin ~%35'i cozunurlukte cizilir (gradyan zaten yumusak, CSS buyutur)
//  - saniyede en fazla 30 kare, sekme gizliyken hic cizmez
//  - "hareketi azalt" acikken tek kare cizer ve durur
// WebGL yoksa ya da baglam kurulamazsa `fallback` (eski lav lambasi) gosterilir.

const VERT = `
attribute vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }
`;

const FRAG = `
precision mediump float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uPointer;
uniform vec3 uBg;
uniform vec3 uA;
uniform vec3 uB;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.02; a *= 0.5; }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 q = uv * vec2(uRes.x / uRes.y, 1.0) * 1.6;
  float t = uTime * 0.035;

  // Alan bukme: iki katman fbm birbirini iter, renk lekeleri akar.
  vec2 w = vec2(fbm(q + vec2(0.0, t)), fbm(q + vec2(5.2, -t)));
  float n = fbm(q + 2.2 * w + vec2(t * 0.7, t * 0.4));
  float m = fbm(q * 0.8 - 1.7 * w + vec2(-t, t * 0.5));

  vec3 col = uBg;
  col = mix(col, uA, smoothstep(0.40, 0.95, n) * 0.72);
  col = mix(col, uB, smoothstep(0.48, 1.00, m) * 0.5);

  // Ust kosede hafif isik, alt kenara dogru koyulasma (icerik okunur kalsin)
  col += uA * 0.16 * smoothstep(0.9, 0.0, distance(uv, vec2(0.1, 1.05)));
  col *= mix(0.72, 1.0, smoothstep(0.0, 0.6, uv.y));

  // Imlecin cevresinde yumusak bir parilti
  float d = distance(uv * vec2(uRes.x / uRes.y, 1.0), uPointer * vec2(uRes.x / uRes.y, 1.0));
  col += uB * 0.10 * smoothstep(0.45, 0.0, d);

  // Ince gren — renk bantlanmasini kirar
  col += (hash(gl_FragCoord.xy + uTime) - 0.5) * 0.018;
  gl_FragColor = vec4(col, 1.0);
}
`;

// Herhangi bir CSS rengini [0..1] RGB'ye cevirir (hex, rgb(), "r, g, b" listesi).
function toRgb(value: string, probe: CanvasRenderingContext2D): [number, number, number] {
  const v = value.trim();
  const list = v.match(/^(\d+)\s*,\s*(\d+)\s*,\s*(\d+)$/);
  if (list) return [+list[1] / 255, +list[2] / 255, +list[3] / 255];
  probe.fillStyle = '#000';
  probe.fillStyle = v || '#000';
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return [d[0] / 255, d[1] / 255, d[2] / 255];
}

function readPalette(probe: CanvasRenderingContext2D) {
  const cs = getComputedStyle(document.documentElement);
  return {
    bg: toRgb(cs.getPropertyValue('--bg-base'), probe),
    a: toRgb(cs.getPropertyValue('--accent-rgb'), probe),
    b: toRgb(cs.getPropertyValue('--accent-light-rgb'), probe),
  };
}

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
  return sh;
}

const ShaderBackground = memo(function ShaderBackground({ fallback }: { fallback?: ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
    if (!gl) { setFailed(true); return; }

    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) { setFailed(true); return; }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { setFailed(true); return; }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uPointer = gl.getUniformLocation(prog, 'uPointer');
    const uBg = gl.getUniformLocation(prog, 'uBg');
    const uA = gl.getUniformLocation(prog, 'uA');
    const uB = gl.getUniformLocation(prog, 'uB');

    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = probeCanvas.height = 1;
    const probe = probeCanvas.getContext('2d', { willReadFrequently: true })!;

    // Renkler tema degisince yumusakca yeni degerlere kayar.
    let target = readPalette(probe);
    const cur = { bg: [...target.bg], a: [...target.a], b: [...target.b] };
    const observer = new MutationObserver(() => { target = readPalette(probe); kick(); });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-accent', 'class', 'style'] });

    const pointer = { x: 0.5, y: 0.7, tx: 0.5, ty: 0.7 };
    const onMove = (e: PointerEvent) => {
      pointer.tx = e.clientX / window.innerWidth;
      pointer.ty = 1 - e.clientY / window.innerHeight;
    };
    window.addEventListener('pointermove', onMove, { passive: true });

    const SCALE = 0.35;
    const resize = () => {
      const w = Math.max(1, Math.round(window.innerWidth * SCALE));
      const h = Math.max(1, Math.round(window.innerHeight * SCALE));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };
    resize();
    window.addEventListener('resize', resize);

    const reduced = () =>
      document.documentElement.classList.contains('reduce-motion') ||
      document.documentElement.classList.contains('simple-mode') ||
      !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let raf = 0;
    let last = 0;
    const start = performance.now() - 40_000; // ilk karede desen zaten olgun
    const lerp = (a: number[], b: number[], k: number) => { for (let i = 0; i < 3; i++) a[i] += (b[i] - a[i]) * k; };

    const draw = (now: number) => {
      lerp(cur.bg, target.bg, 0.08); lerp(cur.a, target.a, 0.08); lerp(cur.b, target.b, 0.08);
      pointer.x += (pointer.tx - pointer.x) * 0.05;
      pointer.y += (pointer.ty - pointer.y) * 0.05;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, (now - start) / 1000);
      gl.uniform2f(uPointer, pointer.x, pointer.y);
      gl.uniform3fv(uBg, cur.bg); gl.uniform3fv(uA, cur.a); gl.uniform3fv(uB, cur.b);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const loop = (now: number) => {
      raf = 0;
      if (document.hidden) return;
      if (now - last >= 33) { last = now; draw(now); }
      if (reduced()) {
        // Hareketsiz: renk gecisi bitene kadar birkac kare daha, sonra dur.
        settle++;
        if (settle < 40) raf = requestAnimationFrame(loop);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    let settle = 0;
    function kick() {
      settle = 0;
      if (!raf) raf = requestAnimationFrame(loop);
    }
    const onVis = () => { if (!document.hidden) kick(); };
    document.addEventListener('visibilitychange', onVis);
    kick();

    const onLost = (e: Event) => { e.preventDefault(); setFailed(true); };
    canvas.addEventListener('webglcontextlost', onLost);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
      canvas.removeEventListener('webglcontextlost', onLost);
    };
  }, []);

  if (failed) return <>{fallback}</>;
  return <canvas ref={canvasRef} className="shader-bg" aria-hidden />;
});

export default ShaderBackground;
