import React from 'react';
import type { RoomEmojiDto } from '../services/roomExtrasApi';

// Sunucu emojisi resmi (mesaj içinde ve seçicide)
const CustomEmojiImg: React.FC<{ emoji: RoomEmojiDto; size?: number }> = ({ emoji, size = 22 }) => (
  <img
    src={emoji.url}
    alt={`:${emoji.name}:`}
    title={`:${emoji.name}:`}
    draggable={false}
    loading="lazy"
    className="inline-block align-text-bottom object-contain mx-[1px]"
    style={{ width: size, height: size }}
  />
);

export default CustomEmojiImg;
