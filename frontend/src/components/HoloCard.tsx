import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

// SM3.0: holografik profil karti. Fareyle (ya da Android'de telefonu
// egerek) kart 3D olarak hafifce doner, ustunden gokkusagi bir isik kayar.
// Butun hareket CSS degiskenleriyle (index.css: .holo-card / .holo-shine);
// React her pointermove'da render etmez.

interface Props {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** En fazla donus acisi (derece) */
  intensity?: number;
}

function motionOff() {
  return document.documentElement.classList.contains('reduce-motion') ||
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export default function HoloCard({ children, className = '', style, intensity = 12 }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  const apply = (px: number, py: number, active: boolean) => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--rx', `${((0.5 - py) * intensity).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${((px - 0.5) * intensity).toFixed(2)}deg`);
    el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    el.style.setProperty('--bgx', `${(30 + px * 40).toFixed(1)}%`);
    el.style.setProperty('--bgy', `${(30 + py * 40).toFixed(1)}%`);
    el.style.setProperty('--holo-o', active ? '1' : '0');
    el.classList.toggle('is-tilting', active);
  };

  const onMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' || motionOff()) return;
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    apply((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, true);
  };
  const onLeave = () => apply(0.5, 0.5, false);

  // Telefonda egim sensoru (Android; iOS izin istedigi icin orada sessizce yok)
  useEffect(() => {
    if (!('ondeviceorientation' in window) || !window.matchMedia?.('(pointer: coarse)').matches) return;
    let base: { b: number; g: number } | null = null;
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.beta == null || e.gamma == null || motionOff()) return;
      if (!base) base = { b: e.beta, g: e.gamma };
      const px = Math.min(1, Math.max(0, 0.5 + (e.gamma - base.g) / 40));
      const py = Math.min(1, Math.max(0, 0.5 + (e.beta - base.b) / 40));
      apply(px, py, true);
    };
    window.addEventListener('deviceorientation', onTilt);
    return () => window.removeEventListener('deviceorientation', onTilt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={ref} className={`holo-card relative ${className}`} style={style} onPointerMove={onMove} onPointerLeave={onLeave}>
      {children}
      <span className="holo-shine" aria-hidden />
    </div>
  );
}
