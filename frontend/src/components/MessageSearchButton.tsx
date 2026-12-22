import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, X, CornerDownRight, FileText, Image as ImageIcon, Link2, Loader2 } from 'lucide-react';
import { popoverMotion } from '../utils/motion';
import { renderAvatar } from '../constants/avatars';
import CustomEmojiImg from './CustomEmojiImg';
import type { EmojiMap } from '../utils/customEmoji';

export type SearchHas = '' | 'file' | 'image' | 'link';

export interface MessageSearchFilters {
    query: string;
    from: string;      // odada kullanıcı adı, DM'de 'me' | 'them'; boş = herkes
    after?: number;    // unix ms (dahil)
    before?: number;   // unix ms (hariç)
    has: SearchHas;
}

export interface MessageSearchResult {
    id: number;
    username: string;
    avatarId: string;
    text: string;
    timestamp: number;
    fileUrl?: string | null;
    fileName?: string | null;
}

interface MessageSearchButtonProps {
    search: (f: MessageSearchFilters) => Promise<MessageSearchResult[]>;
    // "Kimden" listesi (value = filtrede gönderilecek değer)
    people: { value: string; label: string }[];
    myUsername: string;
    // Sohbette yüklüyse mesaja kaydırır; değilse false döner
    onJump?: (messageId: number) => boolean;
    className?: string;
    iconSize?: number;
    // Kanal/sohbet değişince panel sıfırlansın
    resetKey?: string;
    // Sunucu emojileri: sonuçlardaki :ad: yazısı resim olarak gösterilir
    emojiMap?: EmojiMap;
}

const PANEL_WIDTH = 380;
const DAY = 24 * 60 * 60 * 1000;

type DateRange = 'all' | 'today' | '3d' | 'week' | 'custom';

const IMAGE_RE = /\.(png|jpe?g|gif|webp)$/i;

const formatDate = (ts: number) =>
    new Date(ts).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

// yyyy-mm-dd (yerel saat) → o günün başlangıcı
const parseDay = (v: string) => {
    if (!v) return undefined;
    const [y, m, d] = v.split('-').map(Number);
    if (!y || !m || !d) return undefined;
    return new Date(y, m - 1, d).getTime();
};

const rangeToBounds = (range: DateRange, fromDay: string, toDay: string): { after?: number; before?: number } => {
    switch (range) {
        case 'today': return { after: startOfToday() };
        case '3d': return { after: startOfToday() - 2 * DAY };
        case 'week': return { after: startOfToday() - 6 * DAY };
        case 'custom': {
            const a = parseDay(fromDay);
            const b = parseDay(toDay);
            return { after: a, before: b != null ? b + DAY : undefined };
        }
        default: return {};
    }
};

// Aranan kelimeyi sonuç metninde vurgular
const highlight = (text: string, term: string): React.ReactNode => {
    const t = term.trim();
    if (!t) return text;
    const lower = text.toLocaleLowerCase('tr-TR');
    const needle = t.toLocaleLowerCase('tr-TR');
    // Türkçe küçük harf dönüşümü uzunluğu değiştirirse vurgulamadan vazgeç
    if (lower.length !== text.length) return text;
    const parts: React.ReactNode[] = [];
    let i = 0;
    let idx = lower.indexOf(needle);
    while (idx !== -1 && parts.length < 40) {
        if (idx > i) parts.push(text.slice(i, idx));
        parts.push(<mark key={idx} className="bg-primary-main/30 text-text-main rounded px-0.5">{text.slice(idx, idx + needle.length)}</mark>);
        i = idx + needle.length;
        idx = lower.indexOf(needle, i);
    }
    parts.push(text.slice(i));
    return parts;
};

// Sonuç metni: sunucu emojilerini resim olarak, aranan kelimeyi vurgulu gösterir
const EMOJI_TOKEN = /:([a-z0-9_]{2,32}):/g;
const renderResultText = (text: string, term: string, emojiMap?: EmojiMap): React.ReactNode => {
    if (!emojiMap || emojiMap.size === 0 || !text.includes(':')) return highlight(text, term);
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(EMOJI_TOKEN)) {
        const emoji = emojiMap.get(m[1]);
        if (!emoji) continue;
        const start = m.index!;
        if (start > last) out.push(<React.Fragment key={`t${last}`}>{highlight(text.slice(last, start), term)}</React.Fragment>);
        out.push(<CustomEmojiImg key={`e${start}`} emoji={emoji} size={18} />);
        last = start + m[0].length;
    }
    if (out.length === 0) return highlight(text, term);
    if (last < text.length) out.push(<React.Fragment key={`t${last}`}>{highlight(text.slice(last), term)}</React.Fragment>);
    return out;
};

const chip = (active: boolean) =>
    `flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${active
        ? 'bg-primary-main/15 border-primary-main/50 text-primary-main'
        : 'bg-white/[0.03] border-white/10 text-text-muted hover:text-text-main hover:border-white/20'}`;

const selectCls = 'bg-bg-base border border-border-main rounded-lg px-2 py-1.5 text-xs text-text-main focus:outline-none focus:border-primary-main cursor-pointer';

// Başlıktaki 🔍 butonu ve açılan arama paneli: metin + kişi + tarih + dosya filtresi.
const MessageSearchButton: React.FC<MessageSearchButtonProps> = ({ search, people, myUsername, onJump, className, iconSize = 18, resetKey, emojiMap }) => {
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

    const [query, setQuery] = useState('');
    const [from, setFrom] = useState('');
    const [range, setRange] = useState<DateRange>('all');
    const [fromDay, setFromDay] = useState('');
    const [toDay, setToDay] = useState('');
    const [has, setHas] = useState<SearchHas>('');

    const [results, setResults] = useState<MessageSearchResult[] | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notLoadedId, setNotLoadedId] = useState<number | null>(null);
    const reqId = useRef(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const searchRef = useRef(search);
    searchRef.current = search;

    // Kanal / sohbet değişince temiz başla
    useEffect(() => {
        setQuery(''); setFrom(''); setRange('all'); setFromDay(''); setToDay(''); setHas('');
        setResults(null); setError(null); setNotLoadedId(null);
    }, [resetKey]);

    useLayoutEffect(() => {
        if (!open || !buttonRef.current) return;
        const place = () => {
            if (!buttonRef.current) return;
            const rect = buttonRef.current.getBoundingClientRect();
            const vw = window.innerWidth;
            const width = Math.min(PANEL_WIDTH, vw - 16);
            let left = rect.right - width;
            if (left < 8) left = 8;
            if (left + width > vw - 8) left = vw - width - 8;
            setPos({ top: rect.bottom + 8, left });
        };
        place();
        window.addEventListener('resize', place);
        return () => window.removeEventListener('resize', place);
    }, [open]);

    // Panel konumu hesaplanana kadar gizli durduğu için autoFocus işe yaramıyor;
    // panel göründükten sonra arama kutusuna odaklan
    useEffect(() => {
        if (open && pos) inputRef.current?.focus();
    }, [open, pos]);

    const bounds = rangeToBounds(range, fromDay, toDay);
    const hasAnyFilter = query.trim() !== '' || from !== '' || has !== '' || bounds.after != null || bounds.before != null;

    // Filtreler değişince kısa bir beklemeyle ara
    useEffect(() => {
        if (!open) return;
        if (!hasAnyFilter) { setResults(null); setLoading(false); setError(null); return; }
        const id = ++reqId.current;
        setLoading(true);
        const t = setTimeout(async () => {
            try {
                const list = await searchRef.current({ query: query.trim(), from, has, ...bounds });
                if (id !== reqId.current) return;
                setResults(list);
                setError(null);
            } catch {
                if (id !== reqId.current) return;
                setError('Arama yapılamadı, tekrar dene.');
            } finally {
                if (id === reqId.current) setLoading(false);
            }
        }, 300);
        return () => clearTimeout(t);
        // bounds her render'da yeni nesne; içeriğini anahtar olarak kullan
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, query, from, has, bounds.after, bounds.before]);

    const clearAll = () => { setQuery(''); setFrom(''); setRange('all'); setFromDay(''); setToDay(''); setHas(''); };

    const handleJump = (r: MessageSearchResult) => {
        if (onJump && onJump(r.id)) { setOpen(false); return; }
        setNotLoadedId(r.id);
    };

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    return (
        <>
            <button
                ref={buttonRef}
                onClick={() => setOpen(o => !o)}
                title="Mesajlarda ara"
                aria-label="Mesajlarda ara"
                className={className ?? 'relative flex items-center justify-center p-2.5 rounded-xl border bg-bg-base border-border-main text-text-muted hover:text-primary-main hover:border-primary-main/40 transition-colors cursor-pointer'}
            >
                <Search size={iconSize} />
                {hasAnyFilter && !open && <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-primary-main" />}
            </button>

            {createPortal(
                <AnimatePresence>
                    {open && (
                        <>
                            <div key="search-backdrop" className="fixed inset-0 z-[90]" onClick={() => setOpen(false)} />
                            <motion.div
                                key="search-panel"
                                {...popoverMotion}
                                style={{ position: 'fixed', top: pos?.top ?? 0, left: pos?.left ?? 0, width: Math.min(PANEL_WIDTH, window.innerWidth - 16), zIndex: 100, visibility: pos ? 'visible' : 'hidden', transformOrigin: 'top right' }}
                                className="glass-panel !rounded-2xl overflow-hidden"
                            >
                                <div className="flex items-center gap-2 px-3 pt-3">
                                    <div className="relative flex-1">
                                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
                                        <input
                                            ref={inputRef}
                                            value={query}
                                            onChange={e => setQuery(e.target.value)}
                                            onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
                                            placeholder="Mesajlarda ara..."
                                            maxLength={100}
                                            autoFocus
                                            className="w-full bg-bg-base border border-border-main rounded-xl pl-9 pr-3 py-2 text-sm text-text-main placeholder:text-text-muted focus:outline-none focus:border-primary-main"
                                        />
                                    </div>
                                    <button onClick={() => setOpen(false)} className="p-1.5 rounded-lg text-text-muted hover:text-text-main hover:bg-white/5 transition-colors cursor-pointer" aria-label="Kapat">
                                        <X size={16} />
                                    </button>
                                </div>

                                {/* Filtreler */}
                                <div className="px-3 pt-2.5 pb-3 space-y-2 border-b border-white/5">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <select value={from} onChange={e => setFrom(e.target.value)} className={selectCls} aria-label="Kimden">
                                            <option value="">Kimden: herkes</option>
                                            {people.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                                        </select>
                                        <select value={range} onChange={e => setRange(e.target.value as DateRange)} className={selectCls} aria-label="Tarih">
                                            <option value="all">Tarih: tümü</option>
                                            <option value="today">Bugün</option>
                                            <option value="3d">Son 3 gün</option>
                                            <option value="week">Son 7 gün</option>
                                            <option value="custom">Tarih seç...</option>
                                        </select>
                                    </div>
                                    {range === 'custom' && (
                                        <div className="flex items-center gap-2 text-xs text-text-muted">
                                            <input type="date" value={fromDay} max={toDay || todayStr} onChange={e => setFromDay(e.target.value)} className={selectCls} aria-label="Başlangıç tarihi" />
                                            <span>–</span>
                                            <input type="date" value={toDay} min={fromDay || undefined} max={todayStr} onChange={e => setToDay(e.target.value)} className={selectCls} aria-label="Bitiş tarihi" />
                                        </div>
                                    )}
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <button onClick={() => setHas('')} className={chip(has === '')}>Hepsi</button>
                                        <button onClick={() => setHas(has === 'file' ? '' : 'file')} className={chip(has === 'file')}><FileText size={12} /> Dosya</button>
                                        <button onClick={() => setHas(has === 'image' ? '' : 'image')} className={chip(has === 'image')}><ImageIcon size={12} /> Resim</button>
                                        <button onClick={() => setHas(has === 'link' ? '' : 'link')} className={chip(has === 'link')}><Link2 size={12} /> Bağlantı</button>
                                        {hasAnyFilter && (
                                            <button onClick={clearAll} className="ml-auto text-[11px] text-text-muted hover:text-text-main cursor-pointer">Temizle</button>
                                        )}
                                    </div>
                                </div>

                                <div className="max-h-[min(55vh,420px)] overflow-y-auto custom-scrollbar p-2 space-y-1.5">
                                    {!hasAnyFilter ? (
                                        <p className="py-6 px-4 text-center text-xs text-text-muted">
                                            Bir kelime yaz ya da kişi, tarih veya dosya türü seç.
                                        </p>
                                    ) : loading && !results ? (
                                        <div className="py-8 flex justify-center text-text-muted"><Loader2 size={18} className="animate-spin" /></div>
                                    ) : error ? (
                                        <p className="py-6 px-4 text-center text-xs text-red-400">{error}</p>
                                    ) : results && results.length === 0 ? (
                                        <div className="py-8 px-4 text-center">
                                            <p className="text-sm font-semibold text-text-main">Sonuç bulunamadı</p>
                                            <p className="mt-1 text-xs text-text-muted">Farklı bir kelime ya da filtre dene.</p>
                                        </div>
                                    ) : results ? (
                                        <>
                                            <div className="flex items-center justify-between px-1.5 pb-0.5 text-[11px] text-text-muted">
                                                <span>{results.length >= 50 ? 'En yeni 50 sonuç' : `${results.length} sonuç`}</span>
                                                {loading && <Loader2 size={12} className="animate-spin" />}
                                            </div>
                                            {results.map(r => {
                                                const isImage = !!r.fileUrl && !!r.fileName && IMAGE_RE.test(r.fileName);
                                                const showText = r.text && !(r.fileUrl && r.text.startsWith('[Dosya:'));
                                                return (
                                                    <div key={r.id} onClick={() => handleJump(r)}
                                                        className="group/res rounded-xl p-3 bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 transition-colors cursor-pointer">
                                                        <div className="flex items-center gap-2">
                                                            <div className="w-6 h-6 rounded-full overflow-hidden bg-bg-surface flex items-center justify-center text-xs shrink-0">
                                                                {renderAvatar(r.avatarId || 'default')}
                                                            </div>
                                                            <span className="text-[13px] font-semibold text-text-main truncate">{r.username === myUsername ? 'Sen' : r.username}</span>
                                                            <span className="text-[11px] text-text-muted shrink-0">{formatDate(r.timestamp)}</span>
                                                            {onJump && (
                                                                <CornerDownRight size={14} className="ml-auto text-text-muted opacity-100 sm:opacity-0 sm:group-hover/res:opacity-100 transition-opacity shrink-0" aria-label="Mesaja git" />
                                                            )}
                                                        </div>
                                                        {isImage ? (
                                                            <a href={r.fileUrl!} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="mt-2 block">
                                                                <img src={r.fileUrl!} alt={r.fileName ?? ''} loading="lazy" className="max-h-32 rounded-lg border border-white/10 object-cover" />
                                                            </a>
                                                        ) : r.fileUrl && r.fileName ? (
                                                            <a href={r.fileUrl} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                                                                className="mt-2 flex items-center gap-1.5 text-xs text-primary-main hover:underline">
                                                                <FileText size={12} /> <span className="truncate">{highlight(r.fileName, query)}</span>
                                                            </a>
                                                        ) : null}
                                                        {showText && (
                                                            <p className="mt-1.5 text-[13px] leading-snug text-text-main/90 whitespace-pre-wrap break-words line-clamp-4">{renderResultText(r.text, query, emojiMap)}</p>
                                                        )}
                                                        {notLoadedId === r.id && (
                                                            <p className="mt-1.5 text-[11px] text-text-muted">Bu mesaj sohbette yüklü değil, içeriğini burada görebilirsin.</p>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </>
                                    ) : null}
                                </div>
                            </motion.div>
                        </>
                    )}
                </AnimatePresence>,
                document.body,
            )}
        </>
    );
};

export default MessageSearchButton;
