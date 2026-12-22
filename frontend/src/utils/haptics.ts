// SM3.0: telefonda kisa dokunsal geri bildirim (Vibration API).
// Android Chrome destekler; iPhone Safari desteklemez, orada sessizce hicbir
// sey olmaz. "Hareketi azalt" acikken de titresim yok.
export function haptic(pattern: number | number[] = 12) {
  if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  if (!window.matchMedia?.('(pointer: coarse)').matches) return;
  if (document.documentElement.classList.contains('reduce-motion')) return;
  try { navigator.vibrate(pattern); } catch { /* izin yok */ }
}
