import { memo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

// SM3.0 maskotu: Tifanny. Logodaki kulaklikli plastik sandalye, tek SVG.
// Renkler temadan gelir (--accent / --accent-hover / --bg-base), yani her
// temada kendiliginden boyanir. Hareket framer-motion ile; "hareketi azalt"
// acikken yalnizca duruk cizim kalir.
//
// mood:
//   idle    — hafifce suzulur, ara ara goz kirpar
//   waiting — sunucu uyanirken: ziplar, mikrofondan ses dalgalari cikar
//   wave    — kolunu sallar (bos listelerde selam verir)

export type TifannyMood = 'idle' | 'waiting' | 'wave';

interface Props {
  size?: number;
  mood?: TifannyMood;
  className?: string;
}

const Tifanny = memo(function Tifanny({ size = 96, mood = 'idle', className = '' }: Props) {
  const reduce = useReducedMotion();
  const animate = !reduce;

  const bob = mood === 'waiting'
    ? { y: [0, -7, 0], rotate: [0, -2, 2, 0] }
    : { y: [0, -3, 0] };
  const bobTransition = mood === 'waiting'
    ? { duration: 0.9, repeat: Infinity, ease: 'easeInOut' as const }
    : { duration: 3.2, repeat: Infinity, ease: 'easeInOut' as const };

  return (
    <motion.svg
      viewBox="0 0 120 132"
      width={size}
      height={size * 1.1}
      className={`tifanny ${className}`}
      role="img"
      aria-label="Tifanny"
      animate={animate ? bob : undefined}
      transition={bobTransition}
      style={{ overflow: 'visible', filter: 'drop-shadow(0 10px 24px rgba(var(--accent-rgb),0.45))' }}
    >
      {/* Zemin golgesi */}
      <motion.ellipse cx="60" cy="128" rx="34" ry="3.5" fill="rgba(0,0,0,0.45)"
        animate={animate ? { scaleX: mood === 'waiting' ? [1, 0.82, 1] : [1, 0.94, 1] } : undefined}
        transition={bobTransition} style={{ transformOrigin: '60px 128px' }} />

      {/* Arka bacaklar (koyu) */}
      <rect x="40" y="92" width="7" height="30" rx="3" fill="var(--accent-hover)" />
      <rect x="73" y="92" width="7" height="30" rx="3" fill="var(--accent-hover)" />


      {/* Sirtlik */}
      <path d="M33 78 V42 C33 24 44 16 60 16 C76 16 87 24 87 42 V78 Z" fill="var(--accent)" />
      <path d="M33 78 V42 C33 24 44 16 60 16 C76 16 87 24 87 42" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
      {/* Sirtlik yariklari */}
      <rect x="47" y="24" width="4" height="13" rx="2" fill="var(--bg-base)" opacity="0.85" />
      <rect x="58" y="22" width="4" height="15" rx="2" fill="var(--bg-base)" opacity="0.85" />
      <rect x="69" y="24" width="4" height="13" rx="2" fill="var(--bg-base)" opacity="0.85" />

      {/* Kulaklik bandi — sirtligin ustunden gecer */}
      <path d="M19 56 C17 -2 103 -2 101 56" fill="none" stroke="var(--bg-base)" strokeWidth="9" strokeLinecap="round" opacity="0.6" />
      <path d="M19 56 C17 -2 103 -2 101 56" fill="none" stroke="var(--accent)" strokeWidth="5.5" strokeLinecap="round" />
      <path d="M24 40 C30 8 90 8 96 40" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.2" strokeLinecap="round" />

      {/* Yuz */}
      <motion.g
        animate={animate ? { scaleY: [1, 1, 0.1, 1, 1] } : undefined}
        transition={{ duration: 4.2, repeat: Infinity, times: [0, 0.9, 0.93, 0.96, 1] }}
        style={{ transformOrigin: '60px 50px' }}
      >
        <ellipse cx="51" cy="50" rx="3.6" ry="4.6" fill="var(--bg-base)" />
        <ellipse cx="69" cy="50" rx="3.6" ry="4.6" fill="var(--bg-base)" />
        <circle cx="52.2" cy="48.4" r="1.1" fill="#fff" opacity="0.8" />
        <circle cx="70.2" cy="48.4" r="1.1" fill="#fff" opacity="0.8" />
      </motion.g>
      <path d={mood === 'waiting' ? 'M55 61 Q60 66 65 61 Q60 63 55 61 Z' : 'M54 60 Q60 66 66 60'}
        fill={mood === 'waiting' ? 'var(--bg-base)' : 'none'} stroke="var(--bg-base)" strokeWidth="2.4" strokeLinecap="round" />
      {/* Yanaklar */}
      <ellipse cx="45" cy="58" rx="3" ry="1.8" fill="#ff8fb1" opacity="0.35" />
      <ellipse cx="75" cy="58" rx="3" ry="1.8" fill="#ff8fb1" opacity="0.35" />

      {/* Kulaklik kulakliklari */}
      <rect x="13" y="50" width="13" height="22" rx="6" fill="var(--accent)" />
      <rect x="16" y="54" width="7" height="14" rx="3.5" fill="var(--accent-hover)" />
      <rect x="94" y="50" width="13" height="22" rx="6" fill="var(--accent)" />
      <rect x="97" y="54" width="7" height="14" rx="3.5" fill="var(--accent-hover)" />
      {/* Mikrofon kolu */}
      <path d="M101 71 C101 82 96 86 88 86" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
      <rect x="80" y="82" width="10" height="7" rx="3.5" fill="var(--accent)" />

      {/* Mikrofondan cikan ses dalgalari — yalnizca beklerken */}
      {mood === 'waiting' && animate && [0, 1, 2].map(i => (
        <motion.path key={i} d="M76 92 Q70 98 76 104" fill="none" stroke="var(--accent-light)" strokeWidth="2" strokeLinecap="round"
          initial={{ opacity: 0, x: 0 }}
          animate={{ opacity: [0, 0.9, 0], x: [-2, -14] }}
          transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.4, ease: 'easeOut' }} />
      ))}

      {/* Kollar */}
      <path d="M24 66 C24 62 27 60 31 60 H35 V86 H26 C24 86 24 84 24 82 Z" fill="var(--accent)" />
      <motion.path d="M85 60 H89 C93 60 96 62 96 66 V82 C96 84 96 86 94 86 H85 Z" fill="var(--accent)"
        animate={animate && mood === 'wave' ? { rotate: [0, -28, -8, -28, 0] } : undefined}
        transition={{ duration: 1.6, repeat: Infinity, repeatDelay: 1.4, ease: 'easeInOut' }}
        style={{ transformOrigin: '86px 84px' }} />

      {/* Oturak */}
      <rect x="24" y="80" width="72" height="13" rx="6" fill="var(--accent)" />
      <rect x="24" y="80" width="72" height="4" rx="2" fill="rgba(255,255,255,0.16)" />
      <rect x="44" y="85" width="7" height="2.5" rx="1.2" fill="var(--accent-hover)" />
      <rect x="57" y="85" width="7" height="2.5" rx="1.2" fill="var(--accent-hover)" />
      <rect x="70" y="85" width="7" height="2.5" rx="1.2" fill="var(--accent-hover)" />

      {/* On bacaklar */}
      <path d="M28 92 H37 L35 124 C35 126 33 127 31.5 127 C30 127 28 126 28 124 Z" fill="var(--accent)" />
      <path d="M83 92 H92 V124 C92 126 90 127 88.5 127 C87 127 85 126 85 124 Z" fill="var(--accent)" />
    </motion.svg>
  );
});

export default Tifanny;
