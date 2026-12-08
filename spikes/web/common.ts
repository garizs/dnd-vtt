/** Helpers shared by the spike pages. */

export interface DeviceInfo {
  label: string;
  ua: string;
  screen: { width: number; height: number; dpr: number };
  viewport: { width: number; height: number };
  deviceMemoryGB: number | null;
  cores: number | null;
  webgl2: boolean;
  maxTexture: number | null;
  gpu: string | null;
}

export function store(key: string, value?: string): string {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key) ?? '';
  } catch {
    return value ?? '';
  }
}

export function deviceInfo(): DeviceInfo {
  let webgl2 = false;
  let maxTexture: number | null = null;
  let gpu: string | null = null;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      webgl2 = true;
      maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* no WebGL */
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    label: store('deviceLabel'),
    ua: navigator.userAgent,
    screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio },
    viewport: { width: innerWidth, height: innerHeight },
    deviceMemoryGB: nav.deviceMemory ?? null,
    cores: navigator.hardwareConcurrency ?? null,
    webgl2,
    maxTexture,
    gpu,
  };
}

export function runId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** POST /api/report. A `runId` makes later reports of the same run overwrite the earlier file. */
export async function sendReport(kind: string, data: Record<string, unknown>): Promise<string> {
  const res = await fetch('/api/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, ...data }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = (await res.json()) as { file: string };
  return j.file;
}

export function wsUrl(): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

export function heapMB(): number | null {
  const m = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return m ? m.usedJSHeapSize / 1048576 : null;
}

export function $(sel: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
}

/** Device label input bound to localStorage («Телефон Вани, Redmi Note 10»). */
export function bindLabel(input: HTMLInputElement): void {
  input.value = store('deviceLabel');
  input.addEventListener('change', () => store('deviceLabel', input.value.trim()));
}
