import { invoke } from "@tauri-apps/api/core";

const TRANSPARENCY_KEY = "nemu.glass-transparency";
const FRAME_INTERVAL = 80;
const SURFACE_COUNT = 12;

const vertexSource = `
attribute vec2 corner;
varying vec2 uv;
void main() {
  gl_Position = vec4(corner, 0.0, 1.0);
  uv = vec2(corner.x + 1.0, 1.0 - corner.y) * 0.5;
}
`;

const fragmentSource = `
precision mediump float;
varying vec2 uv;
uniform sampler2D backdrop;
uniform vec2 viewport;
uniform vec4 surfaces[${SURFACE_COUNT}];
uniform float radii[${SURFACE_COUNT}];
uniform float transparency;

// The lens is flat in the center and curved near its rim.
float roundedDistance(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

void main() {
  vec2 position = uv * viewport;
  vec2 displacement = vec2(0.0);
  float coverage = 0.0;
  for (int i = 0; i < ${SURFACE_COUNT}; i++) {
    vec4 rect = surfaces[i];
    if (rect.z <= 0.0) continue;
    vec2 halfSize = rect.zw * 0.5;
    vec2 p = position - rect.xy - halfSize;
    float r = min(radii[i], min(halfSize.x, halfSize.y));
    float edge = roundedDistance(p, halfSize, r);
    float weight = (1.0 - smoothstep(0.0, 19.0, -edge)) * (1.0 - smoothstep(-1.0, 1.0, edge));
    if (weight > coverage) {
      vec2 normal = vec2(
        roundedDistance(p + vec2(1.0, 0.0), halfSize, r) - edge,
        roundedDistance(p + vec2(0.0, 1.0), halfSize, r) - edge
      );
      displacement = normal * (12.0 * weight);
      coverage = weight;
    }
  }
  if (coverage <= 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  // Sample only the desktop pixels. The shader emits no simulated light.
  vec3 color = texture2D(backdrop, uv - displacement / viewport).bgr;
  vec3 tint = vec3(16.0, 18.0, 24.0) / 255.0;
  gl_FragColor = vec4(mix(tint, color, transparency), coverage * min(1.0, transparency * 1.5));
}
`;

export function setupGlass(native: boolean) {
  const root = document.documentElement;
  const slider = document.querySelector<HTMLInputElement>("#glass-transparency")!;
  const value = document.querySelector<HTMLOutputElement>("#glass-value")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#glass-lens")!;
  const saved = localStorage.getItem(TRANSPARENCY_KEY);
  if (saved !== null && /^\d{1,3}$/.test(saved)) slider.value = saved;
  root.classList.toggle("native-glass", native);
  slider.disabled = !native;
  canvas.hidden = true;
  const draw = native ? makeRenderer(canvas) : undefined;
  let timer: number | undefined;
  let busy = false;
  let captureRequested = false;

  function showTransparency() {
    value.value = `${slider.value}%`;
    slider.setAttribute("aria-valuetext", value.value);
    root.style.setProperty("--glass-transparency", String(slider.valueAsNumber / 100));
  }

  function shouldCapture() {
    return draw !== undefined && slider.valueAsNumber > 0 && document.hasFocus() && !document.hidden;
  }

  async function refresh() {
    if (timer !== undefined) window.clearTimeout(timer);
    if (busy) return;
    const enabled = shouldCapture();
    if (!enabled) canvas.hidden = true;
    if (!enabled && !captureRequested) return;

    busy = true;
    captureRequested = enabled;
    try {
      const frame = await invoke<ArrayBuffer>("glass_backdrop", { enabled });
      if (enabled && shouldCapture() && draw && draw(frame, slider.valueAsNumber / 100)) {
        canvas.hidden = false;
      } else {
        canvas.hidden = true;
      }
    } catch (error) {
      canvas.hidden = true;
      console.error("Could not refresh glass backdrop", error);
    } finally {
      busy = false;
      if (shouldCapture() || captureRequested) timer = window.setTimeout(refresh, FRAME_INTERVAL);
    }
  }

  showTransparency();
  slider.addEventListener("input", () => {
    localStorage.setItem(TRANSPARENCY_KEY, slider.value);
    showTransparency();
    void refresh();
  });
  window.addEventListener("focus", refresh);
  window.addEventListener("blur", refresh);
  document.addEventListener("visibilitychange", refresh);
  void refresh();
}

function makeRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: false, antialias: false });
  if (!gl) return;
  const program = gl.createProgram();
  if (!program) return;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader));
      return;
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const viewport = gl.getUniformLocation(program, "viewport");
  const surfaces = gl.getUniformLocation(program, "surfaces[0]");
  const radii = gl.getUniformLocation(program, "radii[0]");
  const opacity = gl.getUniformLocation(program, "transparency");
  const rects = new Float32Array(SURFACE_COUNT * 4);
  const corners = new Float32Array(SURFACE_COUNT);
  const panels = Array.from(document.querySelectorAll(".panel, .composer"));

  return (frame: ArrayBuffer, transparency: number) => {
    if (frame.byteLength < 8 || gl.isContextLost()) return false;
    const header = new DataView(frame);
    const width = header.getUint32(0, true);
    const height = header.getUint32(4, true);
    if (!width || !height || frame.byteLength !== 8 + width * height * 4) return false;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    rects.fill(0);
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;
    rects.set([0, 0, viewWidth, viewHeight], 0);
    corners[0] = 10;
    let index = 1;
    for (const panel of panels) {
      const bounds = panel.getBoundingClientRect();
      if (!bounds.width || bounds.bottom <= 0 || bounds.top >= viewHeight || index >= SURFACE_COUNT) continue;
      rects.set([bounds.left, bounds.top, bounds.width, bounds.height], index * 4);
      corners[index] = Number.parseFloat(getComputedStyle(panel).borderTopLeftRadius) || 0;
      index++;
    }
    gl.uniform2f(viewport, viewWidth, viewHeight);
    gl.uniform4fv(surfaces, rects);
    gl.uniform1fv(radii, corners);
    gl.uniform1f(opacity, transparency);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(frame, 8));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  };
}
