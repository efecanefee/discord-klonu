// SM3.0: "Kendi rengin". Kullanicinin sectigi tek renkten butun tema paleti
// (zemin, yuzeyler, metin, vurgu, soundboard) uretilir. Hesap OKLCH uzayinda:
// ayni aciklik degerleri her renk tonunda gozle ayni parlaklikta gorunur, bu
// yuzden hangi renk secilirse secilsin yazilar okunur kalir.
// Degerler <html>'e satir ici CSS degiskeni olarak yazilir; hazir temaya
// donulunce hepsi silinir.

type RGB = [number, number, number];

function srgbToLinear(c: number) { return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
function linearToSrgb(c: number) { return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; }

export function hexToRgb(hex: string): RGB | null {
  const m = hex.trim().replace('#', '').match(/^([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToOklch([r, g, b]: RGB): [number, number, number] {
  const lr = srgbToLinear(r / 255), lg = srgbToLinear(g / 255), lb = srgbToLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const H = (Math.atan2(B, A) * 180) / Math.PI;
  return [L, C, (H + 360) % 360];
}

function oklchToLinear(L: number, C: number, H: number): RGB {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// Ekranin gosterebildigi renk araligina sigana kadar doygunlugu azalt.
function oklchToRgb(L: number, C: number, H: number): RGB {
  let c = C;
  for (let i = 0; i < 24; i++) {
    const lin = oklchToLinear(L, c, H);
    if (lin.every(v => v >= -0.0005 && v <= 1.0005)) {
      return lin.map(v => Math.round(Math.min(1, Math.max(0, linearToSrgb(Math.max(0, v)))) * 255)) as RGB;
    }
    c *= 0.88;
  }
  const lin = oklchToLinear(L, 0, H);
  return lin.map(v => Math.round(Math.min(1, Math.max(0, linearToSrgb(Math.max(0, v)))) * 255)) as RGB;
}

const hex = (c: RGB) => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
const list = (c: RGB) => c.join(', ');

export const CUSTOM_VARS = [
  '--accent', '--accent-hover', '--accent-rgb', '--accent-light', '--accent-light-rgb', '--accent-fill-end',
  '--bg-base', '--bg-surface', '--bg-card', '--border-main', '--text-main', '--text-muted',
  '--panel-deep', '--panel-raised', '--panel-line', '--modal-bg', '--modal-line', '--profile-aside',
  '--glass-tint-rgb', '--glass-solid-rgb', '--shine-a', '--shine-b',
  '--sb-from', '--sb-to', '--sb-rgb', '--sb-to-rgb',
] as const;

/** Tek renkten tam palet. Gecersiz renkte null doner. */
export function buildCustomPalette(input: string): Record<(typeof CUSTOM_VARS)[number], string> | null {
  const rgb = hexToRgb(input);
  if (!rgb) return null;
  const [, c0, h] = rgbToOklch(rgb);
  // Neredeyse gri secilirse de hafif bir ton kalsin
  const C = Math.max(0.06, Math.min(c0, 0.22));
  const tint = Math.min(0.03, C * 0.18);

  const accent = oklchToRgb(0.6, C, h);
  const hover = oklchToRgb(0.52, C, h);
  const light = oklchToRgb(0.72, C * 0.9, h);
  const surface = oklchToRgb(0.185, tint, h);
  const sbFrom = oklchToRgb(0.68, 0.2, (h + 40) % 360);
  const sbTo = oklchToRgb(0.76, 0.16, (h + 320) % 360);

  return {
    '--accent': hex(accent),
    '--accent-hover': hex(hover),
    '--accent-rgb': list(accent),
    '--accent-light': hex(light),
    '--accent-light-rgb': list(light),
    '--accent-fill-end': hex(oklchToRgb(0.66, C, h)),
    '--bg-base': hex(oklchToRgb(0.14, tint, h)),
    '--bg-surface': hex(surface),
    '--bg-card': hex(oklchToRgb(0.215, tint * 1.2, h)),
    '--border-main': hex(oklchToRgb(0.3, tint * 1.5, h)),
    '--text-main': hex(oklchToRgb(0.95, 0.012, h)),
    '--text-muted': hex(oklchToRgb(0.66, 0.03, h)),
    '--panel-deep': hex(oklchToRgb(0.13, tint, h)),
    '--panel-raised': hex(oklchToRgb(0.21, tint * 1.2, h)),
    '--panel-line': hex(oklchToRgb(0.34, tint * 1.6, h)),
    '--modal-bg': hex(surface),
    '--modal-line': hex(oklchToRgb(0.34, tint * 1.6, h)),
    '--profile-aside': hex(oklchToRgb(0.14, tint, h)),
    '--glass-tint-rgb': list(surface),
    '--glass-solid-rgb': list(surface),
    '--shine-a': hex(light),
    '--shine-b': hex(oklchToRgb(0.88, 0.08, h)),
    '--sb-from': hex(sbFrom),
    '--sb-to': hex(sbTo),
    '--sb-rgb': list(sbFrom),
    '--sb-to-rgb': list(sbTo),
  };
}

// OLED secildiginde zemin/yuzey degerleri OLED'in saf siyahinda kalir,
// yalnizca vurgu ve parilti renkleri ozel renkten gelir.
const ACCENT_ONLY = new Set<string>(['--accent', '--accent-hover', '--accent-rgb', '--accent-light', '--accent-light-rgb',
  '--accent-fill-end', '--shine-a', '--shine-b', '--sb-from', '--sb-to', '--sb-rgb', '--sb-to-rgb']);

export function applyCustomPalette(color: string | null, oled = false) {
  const root = document.documentElement;
  const palette = color ? buildCustomPalette(color) : null;
  for (const v of CUSTOM_VARS) {
    if (palette && (!oled || ACCENT_ONLY.has(v))) root.style.setProperty(v, palette[v]);
    else root.style.removeProperty(v);
  }
}
