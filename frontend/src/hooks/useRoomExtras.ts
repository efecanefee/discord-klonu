import { useCallback, useEffect, useMemo, useState } from 'react';
import signalrService from '../services/signalrService';
import { roomExtrasApi, type RoomEmojiDto } from '../services/roomExtrasApi';
import { toEmojiMap } from '../utils/customEmoji';

// Odanın (sunucunun) özel emojileri ve yavaş mod ayarı. Yöneticiler değiştirince
// hub üzerinden gelen olayla kendini tazeler. roomDbId yoksa / sistem odasıysa boş döner.
export function useRoomExtras(roomDbId?: number) {
  const [emojis, setEmojis] = useState<RoomEmojiDto[]>([]);
  const [slowModeSeconds, setSlowModeSeconds] = useState(0);
  const [canManage, setCanManage] = useState(false);

  const reloadEmojis = useCallback(async () => {
    if (!roomDbId || roomDbId <= 0) return;
    setEmojis(await roomExtrasApi.getEmojis(roomDbId));
  }, [roomDbId]);

  useEffect(() => {
    if (!roomDbId || roomDbId <= 0) return;
    let alive = true;
    roomExtrasApi.getEmojis(roomDbId).then(e => { if (alive) setEmojis(e); });
    roomExtrasApi.getModeration(roomDbId).then(m => {
      if (!alive || !m) return;
      setSlowModeSeconds(m.slowModeSeconds);
      setCanManage(m.canManage);
    });

    const onEmojis = (id: number) => {
      if (id !== roomDbId) return;
      roomExtrasApi.getEmojis(roomDbId).then(e => { if (alive) setEmojis(e); });
    };
    const onModeration = (id: number, seconds: number) => { if (id === roomDbId) setSlowModeSeconds(seconds); };
    signalrService.onRoomEmojisUpdated(onEmojis);
    signalrService.onRoomModerationUpdated(onModeration);
    return () => {
      alive = false;
      signalrService.offRoomEmojisUpdated(onEmojis);
      signalrService.offRoomModerationUpdated(onModeration);
    };
  }, [roomDbId]);

  const emojiMap = useMemo(() => toEmojiMap(emojis), [emojis]);
  // Yöneticiler yavaş moddan muaf (sunucu da öyle uygular)
  const effectiveSlowMode = canManage ? 0 : slowModeSeconds;

  return { emojis, emojiMap, slowModeSeconds, effectiveSlowMode, canManage, reloadEmojis };
}
