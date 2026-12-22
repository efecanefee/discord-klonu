import { useCallback, useEffect, useRef, useState } from 'react';
import signalrService from '../services/signalrService';

// Yavaş mod: gönderimden sonra seconds kadar bekletir, kalan süreyi gösterir.
// Sunucu yine de kontrol eder; geri çevirirse (MessageRejected) onRejected çağrılır
// ve sayaç sunucunun söylediği süreye ayarlanır.
export function useSlowMode(seconds: number, messageKey: string, onRejected?: () => void) {
  // Sayaç kanala ve ayara bağlı: biri değişince eski bekleme geçersiz olur
  const scope = `${messageKey}|${seconds}`;
  const [timer, setTimer] = useState<{ scope: string; until: number }>({ scope: '', until: 0 });
  const until = timer.scope === scope ? timer.until : 0;
  const setUntil = useCallback((u: number) => setTimer({ scope, until: u }), [scope]);
  const [now, setNow] = useState(() => Date.now());
  const onRejectedRef = useRef(onRejected);
  useEffect(() => { onRejectedRef.current = onRejected; }, [onRejected]);

  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [until]);

  useEffect(() => {
    const handler = (key: string, reason: string, retryAfter: number) => {
      if (key !== messageKey || reason !== 'slowmode') return;
      setUntil(Date.now() + retryAfter * 1000);
      setNow(Date.now());
      onRejectedRef.current?.();
    };
    signalrService.onMessageRejected(handler);
    return () => signalrService.offMessageRejected(handler);
  }, [messageKey, setUntil]);

  const secondsLeft = until > now ? Math.ceil((until - now) / 1000) : 0;

  // Gönderilebiliyorsa true döner ve sayacı başlatır
  const tryConsume = useCallback(() => {
    const t = Date.now();
    if (until > t) { setNow(t); return false; }
    if (seconds > 0) { setUntil(t + seconds * 1000); setNow(t); }
    return true;
  }, [until, seconds, setUntil]);

  return { secondsLeft, tryConsume, active: seconds > 0 };
}
