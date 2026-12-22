import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { popoverMotion } from '../utils/motion';
import type { RoomEmojiDto } from '../services/roomExtrasApi';
import CustomEmojiImg from './CustomEmojiImg';

const EMOJI_CATEGORIES: { label: string; emojis: string[] }[] = [
    {
        label: '😊 Yüzler',
        emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉', '😊', '😇',
            '🥰', '😍', '🤩', '😘', '😗', '😚', '😋', '😛', '😜', '🤪', '😝', '🤑',
            '🤗', '🤭', '🤫', '🤔', '🤐', '🤨', '😐', '😑', '😶', '😏', '😒', '🙄',
            '😬', '😮‍💨', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢',
            '🤮', '🥵', '🥶', '😱', '😨', '😰', '😥', '😢', '😭', '😤', '😡', '🤬',
            '🥺', '😳', '🥴', '😎', '🤓', '🧐', '😕', '😟', '🙁', '☹️', '😣', '😖'],
    },
    {
        label: '👋 El & Jest',
        emojis: ['👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟',
            '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '👍', '👎', '✊', '👊', '🤛',
            '🤜', '👏', '🙌', '🫶', '👐', '🤝', '🙏', '💪', '🫡', '🫠'],
    },
    {
        label: '❤️ Kalpler',
        emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💕', '💞', '💓',
            '💗', '💖', '💘', '💝', '💔', '❤️‍🔥', '❤️‍🩹', '🫀', '💋', '💯', '💢', '💥',
            '💫', '💦', '💨', '🕳️', '💣', '💬', '🗯️', '💭'],
    },
    {
        label: '🎉 Kutlama',
        emojis: ['🎉', '🎊', '🎈', '🎂', '🎁', '🏆', '🥇', '🥈', '🥉', '🏅', '🎖️', '🎗️',
            '🎯', '🎮', '🎲', '🎸', '🎵', '🎶', '🎤', '🎧', '🎼', '🎹', '🥁', '🎷',
            '🔥', '⭐', '🌟', '✨', '💎', '🚀', '🌈', '☀️'],
    },
    {
        label: '🍕 Yiyecek',
        emojis: ['🍕', '🍔', '🍟', '🌭', '🍿', '🧀', '🥚', '🥓', '🥩', '🍗', '🍖', '🦴',
            '🌮', '🌯', '🥗', '🍝', '🍜', '🍲', '🍛', '🍣', '🍱', '🍙', '🍚', '🍘',
            '☕', '🍵', '🧃', '🥤', '🍺', '🍻', '🥂', '🍷'],
    },
];

interface EmojiPickerProps {
    onEmojiSelect: (emoji: string) => void;
    isOpen: boolean;
    onClose: () => void;
    // Sunucuya özel emojiler: seçilince metne :ad: olarak eklenir
    customEmojis?: RoomEmojiDto[];
}

// Sunucu emojileri sekmesinin indeksi
const SERVER_TAB = -1;

const EmojiPicker: React.FC<EmojiPickerProps> = ({ onEmojiSelect, isOpen, onClose, customEmojis = [] }) => {
    const hasCustom = customEmojis.length > 0;
    // null = henüz seçilmedi: sunucu emojisi varsa onların sekmesi açılır (emojiler sonradan yüklenebilir)
    const [pickedCategory, setActiveCategory] = useState<number | null>(null);
    const activeCategory = pickedCategory ?? (hasCustom ? SERVER_TAB : 0);
    const [searchQuery, setSearchQuery] = useState('');
    const q = searchQuery.trim().toLowerCase().replace(/:/g, '');
    const matchingCustom = q ? customEmojis.filter(e => e.name.includes(q)) : customEmojis;
    const showCustom = hasCustom && (q ? matchingCustom.length > 0 : activeCategory === SERVER_TAB);

    const allEmojis = EMOJI_CATEGORIES.flatMap(c => c.emojis);
    const filteredEmojis = searchQuery
        ? allEmojis.filter(() => true) // Emojiler text aramasıyla filtrelenmez, hepsini göster
        : EMOJI_CATEGORIES[activeCategory]?.emojis ?? [];

    return (
        <AnimatePresence>
            {isOpen && (
                <>
                    {/* Dış tıklama kapatma overlay */}
                    <div className="fixed inset-0 z-40" onClick={onClose} />

                    <motion.div
                        {...popoverMotion}
                        className="absolute bottom-full mb-2 left-0 z-50 w-[340px] max-w-[calc(100vw-1.5rem)] rounded-2xl overflow-hidden shadow-2xl"
                        style={{
                            background: 'var(--color-bg-card, #1a2035)',
                            border: '1px solid var(--color-border-main, #242b3d)',
                        }}
                    >
                        {/* Arama */}
                        <div className="px-3 pt-3 pb-2">
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                placeholder="Emoji ara..."
                                className="w-full bg-bg-surface border border-border-main rounded-xl px-3 py-2 text-xs text-text-main placeholder:text-text-muted focus:outline-none focus:border-primary-main"
                            />
                        </div>

                        {/* Kategori tabları */}
                        {!searchQuery && (
                            <div className="flex gap-1 px-3 pb-2 overflow-x-auto scrollbar-hide">
                                {hasCustom && (
                                    <button
                                        onClick={() => setActiveCategory(SERVER_TAB)}
                                        className={`px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${activeCategory === SERVER_TAB
                                            ? 'bg-primary-main/15 text-primary-main'
                                            : 'text-text-muted hover:text-text-main hover:bg-bg-surface'
                                            }`}
                                    >
                                        ⭐ Sunucu
                                    </button>
                                )}
                                {EMOJI_CATEGORIES.map((cat, i) => (
                                    <button
                                        key={i}
                                        onClick={() => setActiveCategory(i)}
                                        className={`px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${activeCategory === i
                                            ? 'bg-primary-main/15 text-primary-main'
                                            : 'text-text-muted hover:text-text-main hover:bg-bg-surface'
                                            }`}
                                    >
                                        {cat.label}
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* Emoji grid */}
                        <div className="px-2 pb-3 h-[200px] overflow-y-auto custom-scrollbar">
                            {showCustom && (
                                <div className={`grid grid-cols-8 gap-0.5 ${q ? 'mb-2 pb-2 border-b border-border-main' : ''}`}>
                                    {matchingCustom.map(emoji => (
                                        <button
                                            key={`c${emoji.id}`}
                                            onClick={() => {
                                                onEmojiSelect(`:${emoji.name}:`);
                                                onClose();
                                            }}
                                            title={`:${emoji.name}:`}
                                            className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-bg-surface transition-colors cursor-pointer active:scale-90"
                                        >
                                            <CustomEmojiImg emoji={emoji} size={26} />
                                        </button>
                                    ))}
                                </div>
                            )}
                            {(q || activeCategory !== SERVER_TAB) && (
                            <div className="grid grid-cols-8 gap-0.5">
                                {(searchQuery ? allEmojis : filteredEmojis).map((emoji, i) => (
                                    <button
                                        key={i}
                                        onClick={() => {
                                            onEmojiSelect(emoji);
                                            onClose();
                                        }}
                                        className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-bg-surface text-[20px] transition-colors cursor-pointer active:scale-90"
                                    >
                                        {emoji}
                                    </button>
                                ))}
                            </div>
                            )}
                        </div>
                    </motion.div>
                </>
            )}
        </AnimatePresence>
    );
};

export default EmojiPicker;
