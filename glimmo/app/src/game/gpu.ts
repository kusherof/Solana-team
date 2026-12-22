// Какой видеокартой рисует браузер. Название остаётся на этом устройстве и никуда не отправляется.
let known: string | undefined;

export function gpuName(): string {
  if (known !== undefined) return known;
  known = "";
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    if (gl) known = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || "");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    /* пусто */
  }
  return known;
}

/** ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU (0x000025A2) Direct3D11 …) → NVIDIA GeForce RTX 3050 Laptop GPU */
export function gpuShort(n = gpuName()): string {
  const s = /^ANGLE \([^,]*, ?(.*)\)$/.exec(n)?.[1] ?? n;
  return s.replace(/^ANGLE Metal Renderer: /, "").replace(/ ?\(0x[0-9a-f]+\).*$/i, "").replace(/ (Direct3D|OpenGL|D3D|vs_).*$/i, "").replace(/,.*$/, "").trim();
}

/** soft — рисует процессор, built — встроенная в процессор видеокарта, ok — всё остальное. */
export function gpuKind(n = gpuName()): "soft" | "built" | "ok" {
  if (/swiftshader|basic render|llvmpipe|softpipe/i.test(n)) return "soft";
  if (/nvidia|geforce|\bRTX\b|\bRX ?\d|\bArc\b.*\b[AB]\d{3}/i.test(n)) return "ok";
  if (/intel|radeon(\(tm\))? (vega|graphics|\d{3}M)/i.test(n)) return "built";
  return "ok";
}
