// Sunucuya özel emojiler ve moderasyon ayarları (yavaş mod, yasaklı kelimeler)
const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5098';

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

export interface RoomEmojiDto {
  id: number;
  name: string;
  url: string;
}

export interface RoomModerationDto {
  slowModeSeconds: number;
  bannedWords: string[] | null; // yalnızca yöneticilere gelir
  canManage: boolean;
}

export const SLOW_MODE_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'Kapalı' },
  { value: 5, label: '5 saniye' },
  { value: 10, label: '10 saniye' },
  { value: 30, label: '30 saniye' },
  { value: 60, label: '1 dakika' },
  { value: 300, label: '5 dakika' },
  { value: 900, label: '15 dakika' },
  { value: 3600, label: '1 saat' },
];

export const formatSlowMode = (s: number) =>
  SLOW_MODE_OPTIONS.find(o => o.value === s)?.label ?? `${s} saniye`;

export const EMOJI_NAME_RE = /^[a-z0-9_]{2,32}$/;
export const MAX_EMOJI_BYTES = 256 * 1024;

async function fail(res: Response): Promise<never> {
  const text = await res.text().catch(() => '');
  throw new Error(text || `İstek başarısız (${res.status})`);
}

export const roomExtrasApi = {
  async getEmojis(roomId: number): Promise<RoomEmojiDto[]> {
    const res = await fetch(`${API_BASE_URL}/api/rooms/${roomId}/emojis`, { headers: auth() });
    if (!res.ok) return [];
    return res.json();
  },

  async addEmoji(roomId: number, name: string, file: File): Promise<RoomEmojiDto> {
    const form = new FormData();
    form.append('name', name);
    form.append('file', file);
    const res = await fetch(`${API_BASE_URL}/api/rooms/${roomId}/emojis`, { method: 'POST', headers: auth(), body: form });
    if (!res.ok) await fail(res);
    return res.json();
  },

  async deleteEmoji(roomId: number, emojiId: number): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/api/rooms/${roomId}/emojis/${emojiId}`, { method: 'DELETE', headers: auth() });
    if (!res.ok && res.status !== 204) await fail(res);
  },

  async getModeration(roomId: number): Promise<RoomModerationDto | null> {
    const res = await fetch(`${API_BASE_URL}/api/rooms/${roomId}/moderation`, { headers: auth() });
    if (!res.ok) return null;
    return res.json();
  },

  async updateModeration(roomId: number, slowModeSeconds: number, bannedWords: string[]): Promise<RoomModerationDto> {
    const res = await fetch(`${API_BASE_URL}/api/rooms/${roomId}/moderation`, {
      method: 'PUT',
      headers: { ...auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ slowModeSeconds, bannedWords }),
    });
    if (!res.ok) await fail(res);
    return res.json();
  },
};
