import { flushSync } from 'react-dom';

// SM3.0: View Transitions API yardimcilari. Tarayici desteklemiyorsa ya da
// kullanici "hareketi azalt" dediyse guncelleme dogrudan yapilir — efekt
// yalnizca bir susleme, hicbir akis ona bagli degil.

type VTDocument = Document & {
  startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
};

export function canViewTransition(): boolean {
  if (typeof document === 'undefined') return false;
  if (!(document as VTDocument).startViewTransition) return false;
  const root = document.documentElement;
  if (root.classList.contains('reduce-motion')) return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  return true;
}

/** React state guncellemesini bir gecisle sarar (varsayilan: yumusak capraz gecis). */
export function withViewTransition(update: () => void, kind: 'fade' | 'room' = 'fade') {
  if (!canViewTransition()) { update(); return; }
  const root = document.documentElement;
  root.dataset.vt = kind;
  const t = (document as VTDocument).startViewTransition!(() => { flushSync(update); });
  t.finished.finally(() => { if (root.dataset.vt === kind) delete root.dataset.vt; });
}

/**
 * Tema degisimi: yeni renkler tiklanan noktadan daire gibi butun ekrana yayilir.
 * x/y verilmezse ekranin ortasindan baslar.
 */
export function themeRipple(update: () => void, x?: number, y?: number) {
  if (!canViewTransition()) { update(); return; }
  const cx = x ?? window.innerWidth / 2;
  const cy = y ?? window.innerHeight / 2;
  const r = Math.hypot(Math.max(cx, window.innerWidth - cx), Math.max(cy, window.innerHeight - cy));
  const root = document.documentElement;
  root.dataset.vt = 'theme';
  const t = (document as VTDocument).startViewTransition!(() => { flushSync(update); });
  t.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${cx}px ${cy}px)`, `circle(${r}px at ${cx}px ${cy}px)`] },
      { duration: 700, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => { /* gecis atlandi */ });
  t.finished.finally(() => { if (root.dataset.vt === 'theme') delete root.dataset.vt; });
}

/**
 * Oda karti -> oda ekrani: tiklanan kart buyuyerek yeni ekrana donusur.
 * source: tiklanan kart; targetSelector: yeni ekranda karta "donusecek" oge.
 */
export function morphInto(source: Element | null, targetSelector: string, update: () => void) {
  if (!canViewTransition() || !source) { update(); return; }
  const root = document.documentElement;
  const src = source as HTMLElement;
  src.style.viewTransitionName = 'room-morph';
  root.dataset.vt = 'room';
  const t = (document as VTDocument).startViewTransition!(() => {
    src.style.viewTransitionName = '';
    flushSync(update);
    const target = document.querySelector<HTMLElement>(targetSelector);
    if (target) target.style.viewTransitionName = 'room-morph';
  });
  t.finished.finally(() => {
    src.style.viewTransitionName = '';
    const target = document.querySelector<HTMLElement>(targetSelector);
    if (target) target.style.viewTransitionName = '';
    if (root.dataset.vt === 'room') delete root.dataset.vt;
  });
}
