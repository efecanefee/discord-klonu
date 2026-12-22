import { memo, useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

// SM3.0 maskotu: Tifanny. Logodaki kulaklikli plastik sandalye, tek SVG.
// Renkler temadan gelir (--accent / --accent-light / --accent-hover /
// --bg-base), yani her temada kendiliginden boyanir.
//
// Etkilesim (mikro-etkilesim):
//   tetikleyici: imlec hareketi (sayfanin her yerinde) / Tifanny'nin uzerine gelmek / dokunmak
//   kural:       gozbebekleri imlece bakar ama goz akinin disina cikmaz; imlec 4 sn
//                hareketsiz kalirsa bakis yavasca ortaya doner
//   geri bildirim: uzerine gelince (telefonda dokununca 1.4 sn) gozler "^^" olur,
//                agiz kocaman gulumser, yanaklar kizarir, kucuk bir ziplama
// "Hareketi azalt" acikken goz takibi ve ziplama kapanir, gulumseme kalir.
//
// Pozlar (mood) — o an olan seye gore secilir, rastgele degil:
//   idle      — hafifce suzulur, goz kirpar; arada kendi kendine bir sey yapar
//               (etrafina bakar, dans eder, gerinir, takla atar). 45 sn hic
//               hareket olmazsa uyuyakalir, imlec oynayinca uyanir.
//   waiting   — sunucu uyanirken: ziplar, mikrofondan ses dalgalari cikar
//   wave      — kolunu sallar (selam)
//   hint      — basinin ustunde ampul yanar, yukari bakar (ipucu veriyor)
//   mail      — elinde zarf, sevincli (okunmamis mesaj var)
//   music     — kafa sallar, kulakligindan notalar cikar (arkada sesli oda acik)
//   celebrate — parti sapkasi ve konfeti
//   sleep     — gozler kapali, Zzz
// Tiklayinca: ziplar, kalp cikarir ya da kutlama yapar (sirayla).

export type TifannyMood = 'idle' | 'waiting' | 'wave' | 'hint' | 'mail' | 'music' | 'celebrate' | 'sleep';
type IdleAction = 'none' | 'look' | 'dance' | 'stretch' | 'flip' | 'jump';

interface Props {
  size?: number;
  mood?: TifannyMood;
  className?: string;
  /** Disaridan mutlu yuz (ornegin okunmamis mesaj varken) */
  cheer?: boolean;
  /** Ilk goruldugunde bir kez el sallar */
  greet?: boolean;
  /** Bostayken kendi kendine hareket etsin mi (kucuk yerlerde kapatilabilir) */
  playful?: boolean;
}

// ---- Tum Tifanny'ler icin tek bir pointermove dinleyicisi ----
type Listener = (x: number, y: number) => void;
const listeners = new Set<Listener>();
let lastPointer: { x: number; y: number } | null = null;
let lastActivity = Date.now();
if (typeof window !== 'undefined') {
  const bump = () => { lastActivity = Date.now(); };
  window.addEventListener('keydown', bump, { passive: true });
  window.addEventListener('pointerdown', bump, { passive: true });
}
function onGlobalMove(e: PointerEvent) {
  lastPointer = { x: e.clientX, y: e.clientY };
  lastActivity = Date.now();
  listeners.forEach(l => l(e.clientX, e.clientY));
}
function subscribe(l: Listener) {
  if (listeners.size === 0) window.addEventListener('pointermove', onGlobalMove, { passive: true });
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) window.removeEventListener('pointermove', onGlobalMove);
  };
}

// Goz merkezleri (viewBox koordinatlari)
const EYES = [{ cx: 50, cy: 49 }, { cx: 70, cy: 49 }];
const PUPIL_TRAVEL = 2.6; // gozbebegi goz akinda en fazla bu kadar kayar

const MOUTH = {
  neutral: 'M54 60.5 Q60 64.5 66 60.5 Q60 62.5 54 60.5 Z',
  smile: 'M50.5 58.5 Q60 72 69.5 58.5 Q60 62 50.5 58.5 Z',
  open: 'M54.5 60 Q60 67 65.5 60 Q60 61.5 54.5 60 Z',
  sleep: 'M57.5 61 Q60 63.5 62.5 61 Q60 60 57.5 61 Z',
  oh: 'M57 60 Q60 66 63 60 Q60 58.5 57 60 Z',
};

const SLEEP_AFTER_MS = 45_000;
const IDLE_ACTIONS: IdleAction[] = ['look', 'dance', 'stretch', 'flip', 'jump', 'look'];
const ACTION_MS: Record<IdleAction, number> = { none: 0, look: 2600, dance: 2200, stretch: 1300, flip: 900, jump: 700 };

// Govdenin poz/aksiyon hareketleri (alt-orta noktadan doner)
const BODY_MOTION: Record<string, { animate: Record<string, number[] | number>; transition: Record<string, unknown> }> = {
  none: { animate: { rotate: 0, x: 0, y: 0, scaleX: 1, scaleY: 1 }, transition: { duration: 0.4 } },
  dance: { animate: { rotate: [0, -7, 7, -7, 7, 0], x: [0, -2, 2, -2, 2, 0] }, transition: { duration: 2.2, ease: 'easeInOut' } },
  stretch: { animate: { scaleY: [1, 0.9, 1.1, 1], scaleX: [1, 1.06, 0.95, 1] }, transition: { duration: 1.3, ease: 'easeInOut' } },
  flip: { animate: { scaleX: [1, -1, 1], y: [0, -6, 0] }, transition: { duration: 0.9, ease: 'easeInOut' } },
  jump: { animate: { y: [0, 3, -16, 0], scaleY: [1, 0.9, 1.05, 1] }, transition: { duration: 0.7, ease: 'easeOut' } },
  music: { animate: { rotate: [-4, 4] }, transition: { duration: 0.5, repeat: Infinity, repeatType: 'reverse', ease: 'easeInOut' } },
  celebrate: { animate: { y: [0, -8, 0], rotate: [0, -5, 5, 0] }, transition: { duration: 0.8, repeat: Infinity, repeatDelay: 0.3 } },
  sleep: { animate: { scaleY: [1, 1.025, 1], rotate: 3 }, transition: { duration: 3, repeat: Infinity, ease: 'easeInOut' } },
  mail: { animate: { y: [0, -3, 0] }, transition: { duration: 1, repeat: Infinity, ease: 'easeInOut' } },
};

const Tifanny = memo(function Tifanny({ size = 96, mood = 'idle', className = '', cheer = false, greet = false, playful = true }: Props) {
  const reduce = useReducedMotion();
  const animate = !reduce;
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const pupilRefs = useRef<(SVGGElement | null)[]>([]);
  const [hovered, setHappy] = useState(false);
  const [action, setAction] = useState<IdleAction>('none');
  const [sleeping, setSleeping] = useState(false);
  const [greeting, setGreeting] = useState(greet);
  const [reaction, setReaction] = useState<'none' | 'jump' | 'heart' | 'celebrate'>('none');
  const reactionIdx = useRef(0);
  const forcedLook = useRef<{ x: number; y: number } | null>(null);
  const tapTimer = useRef<number | null>(null);

  // Gecerli poz: disaridan verilen poz her zaman kazanir; bostayken
  // tepki > selam > uyku sirasiyla.
  const pose: TifannyMood = mood !== 'idle' ? mood
    : reaction === 'celebrate' ? 'celebrate'
    : greeting ? 'wave'
    : sleeping ? 'sleep'
    : 'idle';
  const happy = (hovered || cheer || pose === 'celebrate' || pose === 'mail' || reaction === 'heart') && pose !== 'sleep';

  // Ilk selam
  useEffect(() => {
    if (!greet) return;
    const t = window.setTimeout(() => setGreeting(false), 3000);
    return () => clearTimeout(t);
  }, [greet]);

  // Uyuyakalma: 45 sn hic etkinlik yoksa
  useEffect(() => {
    if (mood !== 'idle' || reduce) return;
    const id = window.setInterval(() => {
      setSleeping(Date.now() - lastActivity > SLEEP_AFTER_MS);
    }, 2000);
    const unsub = subscribe(() => setSleeping(s => (s ? false : s)));
    return () => { clearInterval(id); unsub(); };
  }, [mood, reduce]);

  // Bostayken arada bir kendi kendine bir sey yap
  useEffect(() => {
    if (mood !== 'idle' || !playful || reduce || sleeping) return;
    let t1 = 0, t2 = 0, t3 = 0;
    const schedule = () => {
      t1 = window.setTimeout(() => {
        const next = IDLE_ACTIONS[Math.floor(Math.random() * IDLE_ACTIONS.length)];
        setAction(next);
        if (next === 'look') {
          forcedLook.current = { x: -PUPIL_TRAVEL, y: 0 };
          t3 = window.setTimeout(() => { forcedLook.current = { x: PUPIL_TRAVEL, y: 0 }; }, 1100);
        }
        t2 = window.setTimeout(() => { setAction('none'); forcedLook.current = null; schedule(); }, ACTION_MS[next]);
      }, 7000 + Math.random() * 8000);
    };
    schedule();
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); forcedLook.current = null; setAction('none'); };
  }, [mood, playful, reduce, sleeping]);

  // Ipucu verirken ampule (yukari) bakar
  useEffect(() => {
    if (pose === 'hint') forcedLook.current = { x: 0.8, y: -PUPIL_TRAVEL };
    else if (pose === 'mail') forcedLook.current = { x: 0, y: PUPIL_TRAVEL * 0.8 };
    else if (action !== 'look') forcedLook.current = null;
  }, [pose, action]);

  const react = () => {
    lastActivity = Date.now();
    setSleeping(false);
    const order = ['jump', 'heart', 'celebrate'] as const;
    const r = order[reactionIdx.current++ % order.length];
    setReaction(r);
    if (r === 'jump') setAction('jump');
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => { setReaction('none'); setAction('none'); }, r === 'celebrate' ? 2200 : 1400);
  };

  // Goz takibi: React render etmeden, rAF ile dogrudan transform yazilir.
  useEffect(() => {
    if (reduce) return;
    const svg = svgRef.current;
    if (!svg) return;
    const target = { x: 0, y: 0 };
    const cur = { x: 0, y: 0 };
    let raf = 0;
    let idleTimer = 0;

    const tick = () => {
      const f = forcedLook.current;
      const tx = f ? f.x : target.x, ty = f ? f.y : target.y;
      cur.x += (tx - cur.x) * 0.2;
      cur.y += (ty - cur.y) * 0.2;
      pupilRefs.current.forEach(p => p?.setAttribute('transform', `translate(${cur.x.toFixed(2)} ${cur.y.toFixed(2)})`));
      raf = f || Math.abs(tx - cur.x) + Math.abs(ty - cur.y) > 0.02 ? requestAnimationFrame(tick) : 0;
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };

    const look = (x: number, y: number) => {
      const r = svg.getBoundingClientRect();
      if (r.width === 0) return; // gorunmuyor
      // Gozlerin ekrandaki ortasi (viewBox 120x132)
      const ex = r.left + (60 / 120) * r.width;
      const ey = r.top + (49 / 132) * r.height;
      const dx = x - ex, dy = y - ey;
      const dist = Math.hypot(dx, dy) || 1;
      // Yakindaki imlece daha az, uzaktakine tam bakar
      const k = Math.min(1, dist / 160) * PUPIL_TRAVEL;
      target.x = (dx / dist) * k;
      target.y = (dy / dist) * k * 0.8;
      kick();
      clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => { target.x = 0; target.y = 0; kick(); }, 4000);
    };

    if (lastPointer) look(lastPointer.x, lastPointer.y);
    const unsub = subscribe(look);
    // Zorla bakis (ipucu, etrafa bakma) imlec oynamasa da uygulansin
    const poll = window.setInterval(() => { if (forcedLook.current) kick(); }, 250);
    return () => { unsub(); cancelAnimationFrame(raf); clearTimeout(idleTimer); clearInterval(poll); };
  }, [reduce]);

  useEffect(() => () => { if (tapTimer.current) clearTimeout(tapTimer.current); }, []);

  const onTap = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') setHappy(true);
    react();
  };

  const bob = pose === 'waiting'
    ? { y: [0, -7, 0], rotate: [0, -2, 2, 0] }
    : { y: [0, -3, 0] };
  const bobTransition = pose === 'waiting'
    ? { duration: 0.9, repeat: Infinity, ease: 'easeInOut' as const }
    : { duration: 3.2, repeat: Infinity, ease: 'easeInOut' as const };

  const mouth = pose === 'sleep' ? MOUTH.sleep
    : happy ? MOUTH.smile
    : pose === 'waiting' || pose === 'music' ? MOUTH.open
    : pose === 'hint' ? MOUTH.oh
    : MOUTH.neutral;
  const bodyKey = mood !== 'idle' || pose !== 'idle' ? pose : action;
  const body = BODY_MOTION[bodyKey] ?? BODY_MOTION.none;
  const g = (n: string) => `tf-${n}-${uid}`;

  return (
    <motion.svg
      ref={svgRef}
      viewBox="0 0 120 132"
      width={size}
      height={size * 1.1}
      className={`tifanny ${className}`}
      role="img"
      aria-label="Tifanny"
      onPointerEnter={(e) => { if (e.pointerType !== 'touch') setHappy(true); }}
      onPointerLeave={() => setHappy(false)}
      onPointerDown={onTap}
      animate={animate ? bob : undefined}
      transition={bobTransition}
      style={{ overflow: 'visible', filter: 'drop-shadow(0 10px 24px rgba(var(--accent-rgb),0.45))' }}
    >
      <defs>
        {/* Plastik govde: ustte acik, altta koyu ton */}
        <linearGradient id={g('body')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--accent-light)' }} />
          <stop offset="55%" style={{ stopColor: 'var(--accent)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--accent-hover)' }} />
        </linearGradient>
        <linearGradient id={g('seat')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--accent-light)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--accent)' }} />
        </linearGradient>
        <linearGradient id={g('leg')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" style={{ stopColor: 'var(--accent)' }} />
          <stop offset="70%" style={{ stopColor: 'var(--accent-hover)' }} />
        </linearGradient>
        <radialGradient id={g('cup')} cx="35%" cy="30%" r="80%">
          <stop offset="0%" style={{ stopColor: 'var(--accent-light)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--accent-hover)' }} />
        </radialGradient>
      </defs>

      {/* Zemin golgesi */}
      <motion.ellipse cx="60" cy="128" rx="34" ry="3.5" fill="rgba(0,0,0,0.45)"
        animate={animate ? { scaleX: pose === 'waiting' ? [1, 0.82, 1] : [1, 0.94, 1] } : undefined}
        transition={bobTransition} style={{ transformOrigin: '60px 128px' }} />

      {/* Ziplama: mutluyken kucuk bir hop */}
      <motion.g key={bodyKey} animate={animate ? body.animate : undefined} transition={body.transition} style={{ transformOrigin: '60px 126px' }}>
      <motion.g animate={animate && happy ? { y: [0, -5, 0] } : { y: 0 }} transition={{ duration: 0.45, ease: 'easeOut' }}>

        {/* Arka bacaklar (golgede) */}
        <path d="M41 92 H48 L47 121 C47 123 45.5 124 44 124 C42.5 124 41 123 41 121 Z" fill="var(--accent-hover)" />
        <path d="M72 92 H79 V121 C79 123 77.5 124 76 124 C74.5 124 73 123 73 121 Z" fill="var(--accent-hover)" />

        {/* Sirtlik */}
        <path d="M33 79 V42 C33 23 44 15 60 15 C76 15 87 23 87 42 V79 Z" fill={`url(#${g('body')})`} />
        {/* Kenar parlakligi ve ic kivrim */}
        <path d="M36.5 76 V43 C36.5 26 46 19 60 19 C74 19 83.5 26 83.5 43 V76" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />
        <path d="M40 30 C43 22 50 19 56 18.5" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="2.2" strokeLinecap="round" />
        {/* Sirtlik yariklari (icten golgeli) */}
        {[{ x: 46.5, y: 24, h: 12 }, { x: 58, y: 22, h: 14 }, { x: 69.5, y: 24, h: 12 }].map((s, i) => (
          <g key={i}>
            <rect x={s.x} y={s.y} width="4" height={s.h} rx="2" fill="var(--bg-base)" opacity="0.9" />
            <rect x={s.x + 0.6} y={s.y + s.h - 3} width="2.8" height="2" rx="1" fill="rgba(255,255,255,0.18)" />
          </g>
        ))}

        {/* Kulaklik bandi — sirtligin ustunden gecer */}
        <path d="M19 56 C17 -2 103 -2 101 56" fill="none" stroke="var(--bg-base)" strokeWidth="9" strokeLinecap="round" opacity="0.55" />
        <path d="M19 56 C17 -2 103 -2 101 56" fill="none" stroke={`url(#${g('body')})`} strokeWidth="5.5" strokeLinecap="round" />
        {/* Band yastigi */}
        <path d="M44 15.5 C52 12.5 68 12.5 76 15.5" fill="none" stroke="var(--accent-hover)" strokeWidth="7" strokeLinecap="round" />
        <path d="M46 14.2 C53 12 67 12 74 14.2" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="1.2" strokeLinecap="round" />

        {/* Kaslar */}
        <motion.g animate={{ y: happy ? -1.5 : 0 }} transition={{ type: 'spring', stiffness: 400, damping: 18 }}>
          <path d="M45.5 41.5 Q50 39.2 54 41" fill="none" stroke="var(--bg-base)" strokeWidth="1.6" strokeLinecap="round" opacity="0.75" />
          <path d="M66 41 Q70 39.2 74.5 41.5" fill="none" stroke="var(--bg-base)" strokeWidth="1.6" strokeLinecap="round" opacity="0.75" />
        </motion.g>

        {/* Gozler */}
        {pose === 'sleep' ? (
          EYES.map((e, i) => (
            <path key={i} d={`M${e.cx - 4} ${e.cy} Q${e.cx} ${e.cy + 3.5} ${e.cx + 4} ${e.cy}`}
              fill="none" stroke="var(--bg-base)" strokeWidth="2.2" strokeLinecap="round" />
          ))
        ) : happy ? (
          // Mutlu: "^^"
          EYES.map((e, i) => (
            <path key={i} d={`M${e.cx - 4} ${e.cy + 1.5} Q${e.cx} ${e.cy - 4} ${e.cx + 4} ${e.cy + 1.5}`}
              fill="none" stroke="var(--bg-base)" strokeWidth="2.6" strokeLinecap="round" />
          ))
        ) : (
          <motion.g
            animate={animate ? { scaleY: [1, 1, 0.08, 1, 1] } : undefined}
            transition={{ duration: 4.6, repeat: Infinity, times: [0, 0.9, 0.93, 0.96, 1] }}
            style={{ transformOrigin: '60px 49px' }}
          >
            {EYES.map((e, i) => (
              <g key={i}>
                <ellipse cx={e.cx} cy={e.cy} rx="5.4" ry="6.2" fill="#fbfbff" />
                <ellipse cx={e.cx} cy={e.cy} rx="5.4" ry="6.2" fill="none" stroke="var(--bg-base)" strokeWidth="1.1" opacity="0.6" />
                <g ref={el => { pupilRefs.current[i] = el; }}>
                  <circle cx={e.cx} cy={e.cy + 0.6} r="3.3" fill="var(--bg-base)" />
                  <circle cx={e.cx + 1.2} cy={e.cy - 0.8} r="1.15" fill="#fff" />
                  <circle cx={e.cx - 1} cy={e.cy + 1.8} r="0.5" fill="#fff" opacity="0.7" />
                </g>
              </g>
            ))}
          </motion.g>
        )}

        {/* Agiz */}
        <motion.path
          initial={false}
          animate={{ d: mouth }}
          transition={{ type: 'spring', stiffness: 380, damping: 22 }}
          fill="var(--bg-base)" stroke="var(--bg-base)" strokeWidth="1.6" strokeLinejoin="round"
        />
        {/* Dil — yalnizca kocaman gulumsemede */}
        <motion.ellipse cx="60" cy="64.6" rx="3.6" ry="1.8" fill="#ff7a9c"
          initial={false} animate={{ opacity: happy ? 1 : 0, scale: happy ? 1 : 0.4 }}
          style={{ transformOrigin: '60px 64.6px' }} />

        {/* Yanaklar */}
        <motion.g initial={false} animate={{ opacity: happy ? 0.75 : 0.35 }}>
          <ellipse cx="43.5" cy="57.5" rx="3.4" ry="2" fill="#ff8fb1" />
          <ellipse cx="76.5" cy="57.5" rx="3.4" ry="2" fill="#ff8fb1" />
        </motion.g>

        {/* Kulakliklar */}
        <rect x="12" y="49" width="14" height="24" rx="6.5" fill={`url(#${g('cup')})`} />
        <rect x="15.5" y="53" width="7.5" height="16" rx="3.7" fill="var(--accent-hover)" />
        <rect x="14" y="51" width="3" height="8" rx="1.5" fill="rgba(255,255,255,0.35)" />
        <rect x="94" y="49" width="14" height="24" rx="6.5" fill={`url(#${g('cup')})`} />
        <rect x="97" y="53" width="7.5" height="16" rx="3.7" fill="var(--accent-hover)" />
        <rect x="96" y="51" width="3" height="8" rx="1.5" fill="rgba(255,255,255,0.35)" />
        {/* Mikrofon kolu + sunger + isik */}
        <path d="M101 72 C101 83 96 87 88 87" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
        <rect x="78.5" y="83" width="11" height="8" rx="4" fill="var(--accent-hover)" />
        <rect x="80" y="84.2" width="5" height="2" rx="1" fill="rgba(255,255,255,0.25)" />
        <motion.circle cx="100.5" cy="69.5" r="1.3" fill="#34d399"
          animate={animate ? { opacity: [1, 0.35, 1] } : undefined}
          transition={{ duration: pose === 'waiting' || pose === 'music' ? 0.6 : 2.4, repeat: Infinity }} />

        {/* Mikrofondan cikan ses dalgalari — yalnizca beklerken */}
        {pose === 'waiting' && animate && [0, 1, 2].map(i => (
          <motion.path key={i} d="M76 93 Q70 99 76 105" fill="none" stroke="var(--accent-light)" strokeWidth="2" strokeLinecap="round"
            initial={{ opacity: 0, x: 0 }}
            animate={{ opacity: [0, 0.9, 0], x: [-2, -14] }}
            transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.4, ease: 'easeOut' }} />
        ))}

        {/* Kollar */}
        <path d="M23 66 C23 61.5 26.5 59.5 31 59.5 H35 V87 H26 C24 87 23 85.5 23 83.5 Z" fill={`url(#${g('body')})`} />
        <path d="M25.5 64 C26 62 28 61.5 30 61.5" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.4" strokeLinecap="round" />
        <motion.g
          animate={animate && (pose === 'wave' || pose === 'celebrate') ? { rotate: [0, -28, -8, -28, 0] } : { rotate: 0 }}
          transition={pose === 'wave' || pose === 'celebrate' ? { duration: 1.6, repeat: Infinity, repeatDelay: pose === 'celebrate' ? 0.2 : 1.4, ease: 'easeInOut' } : { duration: 0.3 }}
          style={{ transformOrigin: '86px 85px' }}
        >
          <path d="M85 59.5 H89 C93.5 59.5 97 61.5 97 66 V83.5 C97 85.5 96 87 94 87 H85 Z" fill={`url(#${g('body')})`} />
          <path d="M89 61.5 C91 61.5 93 62 94 64" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.4" strokeLinecap="round" />
        </motion.g>

        {/* Oturak */}
        <rect x="23" y="80" width="74" height="14" rx="6.5" fill={`url(#${g('seat')})`} />
        <rect x="26" y="80.6" width="68" height="3.2" rx="1.6" fill="rgba(255,255,255,0.28)" />
        <rect x="23" y="90" width="74" height="4" rx="2" fill="var(--accent-hover)" opacity="0.7" />
        {[43.5, 56.5, 69.5].map(x => (
          <rect key={x} x={x} y="85" width="7" height="2.6" rx="1.3" fill="var(--accent-hover)" />
        ))}

        {/* On bacaklar + ayak tapalari */}
        <path d="M27.5 93 H37.5 L35.5 123 C35.5 125 33.5 126.5 31.5 126.5 C29.5 126.5 27.5 125 27.5 123 Z" fill={`url(#${g('leg')})`} />
        <path d="M82.5 93 H92.5 V123 C92.5 125 90.5 126.5 88.5 126.5 C86.5 126.5 84.5 125 84.5 123 Z" fill={`url(#${g('leg')})`} />
        <path d="M29.5 96 V118" stroke="rgba(255,255,255,0.3)" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M86 96 V118" stroke="rgba(255,255,255,0.3)" strokeWidth="1.3" strokeLinecap="round" />
        <rect x="27" y="123.5" width="9" height="3.5" rx="1.75" fill="var(--bg-base)" opacity="0.7" />
        <rect x="84" y="123.5" width="9" height="3.5" rx="1.75" fill="var(--bg-base)" opacity="0.7" />

        {/* Mutluyken minik parilti */}
        <motion.path d="M104 30 l1.6 4 4 1.6 -4 1.6 -1.6 4 -1.6 -4 -4 -1.6 4 -1.6 Z" fill="var(--accent-light)"
          initial={false}
          animate={{ opacity: happy ? 1 : 0, scale: happy ? 1 : 0.3, rotate: happy ? 45 : 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 14 }}
          style={{ transformOrigin: '104px 36px' }} />
      </motion.g>
      </motion.g>

      {/* ---- Poz aksesuarlari (govdenin disinda, yerinde dursun) ---- */}
      {pose === 'hint' && (
        <motion.g initial={{ opacity: 0, y: 6, scale: 0.6 }} animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 320, damping: 16 }} style={{ transformOrigin: '60px -6px' }}>
          <motion.circle cx="60" cy="-8" r="11" fill="#fde047" opacity="0.25"
            animate={animate ? { scale: [1, 1.25, 1], opacity: [0.2, 0.4, 0.2] } : undefined}
            transition={{ duration: 1.6, repeat: Infinity }} style={{ transformOrigin: '60px -8px' }} />
          <path d="M60 -16 C54.5 -16 51.5 -12 51.5 -8 C51.5 -5 53.5 -3.2 55 -1.5 C55.8 -0.6 56 0.5 56 1.5 H64 C64 0.5 64.2 -0.6 65 -1.5 C66.5 -3.2 68.5 -5 68.5 -8 C68.5 -12 65.5 -16 60 -16 Z" fill="#fde047" stroke="#ca8a04" strokeWidth="1" />
          <rect x="56" y="2" width="8" height="2.2" rx="1" fill="#94a3b8" />
          <rect x="56.8" y="4.6" width="6.4" height="2" rx="1" fill="#64748b" />
          <path d="M57.5 -7 Q60 -10 62.5 -7" fill="none" stroke="#ca8a04" strokeWidth="1" />
          {[[-16, -10], [16, -10], [0, -24]].map(([dx, dy], i) => (
            <motion.path key={i} d={`M${60 + dx * 0.6} ${-8 + dy * 0.6} L${60 + dx} ${-8 + dy}`} stroke="#fde047" strokeWidth="1.6" strokeLinecap="round"
              animate={animate ? { opacity: [0.2, 1, 0.2] } : undefined} transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.2 }} />
          ))}
        </motion.g>
      )}

      {pose === 'mail' && (
        <motion.g initial={{ opacity: 0, y: 10, rotate: -20 }} animate={{ opacity: 1, y: [0, -3, 0], rotate: -8 }}
          transition={{ y: { duration: 1, repeat: Infinity, ease: 'easeInOut' }, default: { type: 'spring', stiffness: 260, damping: 14 } }}
          style={{ transformOrigin: '60px 78px' }}>
          <rect x="47" y="68" width="26" height="18" rx="3" fill="#fff" stroke="var(--accent-hover)" strokeWidth="1.2" />
          <path d="M47.5 69 L60 78.5 L72.5 69" fill="none" stroke="var(--accent-hover)" strokeWidth="1.3" strokeLinejoin="round" />
          <circle cx="71" cy="69" r="4" fill="#ef4444" />
          <text x="71" y="71.2" textAnchor="middle" fontSize="6" fontWeight="700" fill="#fff">!</text>
        </motion.g>
      )}

      {pose === 'music' && animate && [0, 1, 2].map(i => (
        <motion.text key={i} x={i % 2 ? 100 : 14} y="50" fontSize="11" fill="var(--accent-light)"
          initial={{ opacity: 0, y: 0 }}
          animate={{ opacity: [0, 1, 0], y: [0, -26], x: i % 2 ? [0, 8] : [0, -8], rotate: [0, i % 2 ? 15 : -15] }}
          transition={{ duration: 1.8, repeat: Infinity, delay: i * 0.6, ease: 'easeOut' }}>
          {i === 1 ? '♫' : '♪'}
        </motion.text>
      ))}

      {pose === 'sleep' && animate && [0, 1, 2].map(i => (
        <motion.text key={i} x="92" y="30" fontSize={8 + i * 2} fontWeight="800" fill="var(--accent-light)"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 0], x: [0, 6 + i * 4], y: [0, -14 - i * 6] }}
          transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.8, ease: 'easeOut' }}>
          z
        </motion.text>
      ))}

      {pose === 'celebrate' && (
        <>
          {/* Parti sapkasi */}
          <motion.g initial={{ y: -14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 12 }}>
            <path d="M60 -12 L50 13 H70 Z" fill="#f472b6" />
            <path d="M55 1 L65 1 M52.5 7 L67.5 7" stroke="#fde047" strokeWidth="2" />
            <circle cx="60" cy="-12" r="3" fill="#fde047" />
          </motion.g>
          {animate && Array.from({ length: 10 }, (_, i) => {
            const a = (i / 10) * Math.PI * 2;
            const colors = ['#f43f5e', '#f59e0b', '#10b981', '#06b6d4', '#a855f7'];
            return (
              <motion.rect key={i} x="58" y="40" width="4" height="2.6" rx="0.8" fill={colors[i % colors.length]}
                initial={{ x: 0, y: 0, opacity: 0 }}
                animate={{ x: Math.cos(a) * 48, y: Math.sin(a) * 40 + 12, opacity: [0, 1, 0], rotate: 360 }}
                transition={{ duration: 1.3, repeat: Infinity, delay: (i % 3) * 0.15, ease: 'easeOut' }} />
            );
          })}
        </>
      )}

      {reaction === 'heart' && (
        <motion.path d="M60 6 C60 2 54 0 52.5 4 C51 8 60 13 60 13 C60 13 69 8 67.5 4 C66 0 60 2 60 6 Z" fill="#fb7185"
          initial={{ opacity: 0, y: 6, scale: 0.4 }} animate={{ opacity: [0, 1, 1, 0], y: -18, scale: 1.2 }}
          transition={{ duration: 1.3, ease: 'easeOut' }} style={{ transformOrigin: '60px 8px' }} />
      )}
    </motion.svg>
  );
});

export default Tifanny;
