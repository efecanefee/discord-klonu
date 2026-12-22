import React, { useEffect, useRef } from 'react';
import { confetti } from '../utils/confetti';
import { motion } from 'framer-motion';
import { spring } from '../utils/motion';
import { useSettings } from '../contexts/SettingsContext';
import { useUserBadges, BADGE_COLORS, formatBadgeValue, formatVoice, type BadgeHolder } from '../utils/weeklyBadges';

interface WeeklyBadgesProps {
  userId?: string;
  showStats?: boolean; // bu haftanın sayıları (ses süresi, mesaj)
  celebrate?: boolean;  // SM3.0: kendi kartında yeni kazanılan rozet için konfeti
}

// Bu haftanin pazartesisi (yerel saat) — rozet "goruldu" kaydinin anahtari
function weekKey() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const Chip: React.FC<{ badge: BadgeHolder; live?: boolean; index: number }> = ({ badge, live, index }) => {
  const color = BADGE_COLORS[badge.key];
  const tip = live
    ? `Bu hafta önde · ${badge.description} (${formatBadgeValue(badge.key, badge.value)})`
    : `Geçen hafta kazandı · ${badge.description} (${formatBadgeValue(badge.key, badge.value)})`;
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.8, y: 4 }}
      animate={{ opacity: 1, scale: 1, y: 0, transition: { ...spring.bouncy, delay: index * 0.05 } }}
      title={tip}
      className={`relative inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[11px] font-semibold overflow-hidden ${live ? 'border border-dashed' : 'border'}`}
      style={live
        ? { color, borderColor: `${color}80`, background: `${color}0f` }
        : { color: '#fff', borderColor: `${color}66`, background: `linear-gradient(135deg, ${color}55 0%, ${color}22 100%)`, boxShadow: `0 0 12px -4px ${color}` }}
    >
      {!live && <span aria-hidden className="badge-shine" />}
      <span aria-hidden>{badge.emoji}</span>
      <span className="truncate">{badge.title}</span>
      {live && <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: color }} aria-label="canlı" />}
    </motion.span>
  );
};

// Profil kartlarında haftalık rozetler: dolu çipler geçen haftanın kazanımları,
// kesik kenarlı çipler bu hafta şu an önde olunan yarışlar.
const WeeklyBadgesInner: React.FC<WeeklyBadgesProps> = ({ userId, showStats = true, celebrate = false }) => {
  const data = useUserBadges(userId);
  const boxRef = useRef<HTMLDivElement>(null);

  // Kazanilan rozet ilk kez gorulunce bir kerelik konfeti
  useEffect(() => {
    if (!celebrate || !data || !userId || data.earned.length === 0) return;
    const storeKey = 'sm_badges_seen';
    let seen: string[] = [];
    try { seen = JSON.parse(localStorage.getItem(storeKey) || '[]'); } catch { seen = []; }
    const wk = weekKey();
    const fresh = data.earned.map(b => `${userId}:${wk}:${b.key}`).filter(k => !seen.includes(k));
    if (fresh.length === 0) return;
    localStorage.setItem(storeKey, JSON.stringify([...seen, ...fresh].slice(-60)));
    const r = boxRef.current?.getBoundingClientRect();
    const t = window.setTimeout(() => confetti(r ? { x: r.left + r.width / 2, y: r.top } : undefined), 350);
    return () => clearTimeout(t);
  }, [celebrate, data, userId]);

  if (!data) return null;

  // Aynı rozet hem kazanılmış hem önde ise tek (dolu) çip yeter
  const earnedKeys = new Set(data.earned.map(b => b.key));
  const leading = data.leading.filter(b => !earnedKeys.has(b.key));
  const { voiceSeconds, messages } = data.stats;
  const hasStats = showStats && (voiceSeconds >= 60 || messages > 0);
  if (data.earned.length === 0 && leading.length === 0 && !hasStats) return null;

  return (
    <div className="mt-2.5" ref={boxRef}>
      <div className="text-[10px] font-bold uppercase tracking-wider text-white/40">Haftalık Rozetler</div>
      {(data.earned.length > 0 || leading.length > 0) && (
        <div className="mt-1 flex flex-wrap gap-1">
          {data.earned.map((b, i) => <Chip key={`e-${b.key}`} badge={b} index={i} />)}
          {leading.map((b, i) => <Chip key={`l-${b.key}`} badge={b} live index={data.earned.length + i} />)}
        </div>
      )}
      {hasStats && (
        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-white/55">
          <span>Bu hafta:</span>
          {voiceSeconds >= 60 && <span title="Seste geçen süre">🎙️ {formatVoice(voiceSeconds)}</span>}
          {messages > 0 && <span title="Gönderilen mesaj">💬 {messages}</span>}
        </div>
      )}
    </div>
  );
};

// Sade modda rozetler gösterilmez (veri de çekilmez)
const WeeklyBadges: React.FC<WeeklyBadgesProps> = (props) => {
  const { settings } = useSettings();
  return settings.simpleMode ? null : <WeeklyBadgesInner {...props} />;
};

export default WeeklyBadges;
