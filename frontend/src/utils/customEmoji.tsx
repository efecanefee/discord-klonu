import React from 'react';
import type { LeafRenderer } from './markdown';
import type { RoomEmojiDto } from '../services/roomExtrasApi';
import CustomEmojiImg from '../components/CustomEmojiImg';

// Sunucuya özel emojiler: mesajdaki :ad: yazısı, o sunucuda bu adla bir emoji
// varsa resim olarak gösterilir. Yoksa yazı olduğu gibi kalır.

export type EmojiMap = Map<string, RoomEmojiDto>;

const TOKEN = /:([a-z0-9_]{2,32}):/g;
const URL = /https?:\/\/[^\s]+/g;

export const toEmojiMap = (emojis: RoomEmojiDto[]): EmojiMap => new Map(emojis.map(e => [e.name, e]));


// Mevcut "leaf" renderer'ını (link, mention) sarar; emoji olmayan parçaları ona bırakır.
export function withCustomEmojis(leaf: LeafRenderer, map: EmojiMap): LeafRenderer {
  if (map.size === 0) return leaf;
  return (text, key) => {
    if (!text.includes(':')) return leaf(text, key);
    const urls: [number, number][] = [];
    for (const m of text.matchAll(URL)) urls.push([m.index!, m.index! + m[0].length]);

    const out: React.ReactNode[] = [];
    let last = 0;
    let i = 0;
    for (const m of text.matchAll(TOKEN)) {
      const start = m.index!, end = start + m[0].length;
      const emoji = map.get(m[1]);
      if (!emoji || urls.some(([us, ue]) => start < ue && end > us)) continue;
      if (start > last) out.push(leaf(text.slice(last, start), `${key}_e${i}`));
      out.push(<CustomEmojiImg key={`${key}_em${i++}`} emoji={emoji} />);
      last = end;
    }
    if (out.length === 0) return leaf(text, key);
    if (last < text.length) out.push(leaf(text.slice(last), `${key}_e${i}`));
    return <React.Fragment key={key}>{out}</React.Fragment>;
  };
}
