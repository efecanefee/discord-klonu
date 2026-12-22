import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { modalMotion } from '../utils/motion';
import { X, Ban, Loader2, Check, Smile, Clock, ShieldAlert, Upload, Trash2 } from 'lucide-react';
import { renderAvatar } from '../constants/avatars';
import { roomApi, type RoomBanDto } from '../services/roomApi';
import {
  roomExtrasApi, SLOW_MODE_OPTIONS, EMOJI_NAME_RE, MAX_EMOJI_BYTES, type RoomEmojiDto,
} from '../services/roomExtrasApi';
import CustomEmojiImg from './CustomEmojiImg';

const MAX_EMOJIS = 50;
const sectionLabel = 'text-[12px] font-semibold uppercase tracking-wider text-text-muted flex items-center gap-1.5';
const inputCls = 'w-full bg-white/[0.03] border border-border-main rounded-xl px-3 py-2.5 text-text-main text-sm placeholder:text-text-muted outline-none focus:border-primary-main/50 transition-colors';
const primaryBtn = 'flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold text-text-main transition-all disabled:opacity-40 disabled:cursor-not-allowed';
const primaryBg = { background: 'linear-gradient(135deg, var(--color-primary-main) 0%, var(--accent-fill-end) 100%)' };

// Dosya adından emoji adı önerisi: "Kedi Gülüyor.png" -> "kedi_gulyor"
const suggestName = (fileName: string) =>
  fileName.replace(/\.[^.]+$/, '').toLowerCase()
    .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);

interface RoomSettingsModalProps {
  roomDbId: number;
  roomName: string;
  initialDescription?: string | null;
  // Açıklama yalnızca kurucu tarafından değiştirilebilir; moderatörler diğer bölümleri görür
  isOwner?: boolean;
  onClose: () => void;
  onDescriptionSaved?: (description: string) => void;
  onEmojisChanged?: () => void;
}

const RoomSettingsModal: React.FC<RoomSettingsModalProps> = ({
  roomDbId, roomName, initialDescription: rawDescription, isOwner = true, onClose, onDescriptionSaved, onEmojisChanged,
}) => {
  // Moderasyon
  const [slowMode, setSlowMode] = useState(0);
  const [wordsText, setWordsText] = useState('');
  const [savedMod, setSavedMod] = useState<{ slow: number; words: string } | null>(null);
  const [savingMod, setSavingMod] = useState(false);
  const [modSaved, setModSaved] = useState(false);

  // Emojiler
  const [emojis, setEmojis] = useState<RoomEmojiDto[]>([]);
  const [emojiFile, setEmojiFile] = useState<File | null>(null);
  const [emojiPreview, setEmojiPreview] = useState<string | null>(null);
  const [emojiName, setEmojiName] = useState('');
  const [emojiError, setEmojiError] = useState('');
  const [addingEmoji, setAddingEmoji] = useState(false);
  const [deletingEmoji, setDeletingEmoji] = useState<number | null>(null);
  const emojiInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    roomExtrasApi.getModeration(roomDbId).then((m) => {
      if (!alive || !m) return;
      const words = (m.bannedWords ?? []).join('\n');
      setSlowMode(m.slowModeSeconds);
      setWordsText(words);
      setSavedMod({ slow: m.slowModeSeconds, words });
    });
    roomExtrasApi.getEmojis(roomDbId).then((e) => { if (alive) setEmojis(e); });
    return () => { alive = false; };
  }, [roomDbId]);

  useEffect(() => {
    if (!emojiFile) { setEmojiPreview(null); return; }
    const url = URL.createObjectURL(emojiFile);
    setEmojiPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [emojiFile]);

  const modDirty = savedMod !== null && (slowMode !== savedMod.slow || wordsText.trim() !== savedMod.words.trim());

  const saveModeration = async () => {
    setSavingMod(true);
    setModSaved(false);
    try {
      const words = wordsText.split(/[\n,]/).map(w => w.trim()).filter(Boolean);
      const res = await roomExtrasApi.updateModeration(roomDbId, slowMode, words);
      const normalized = (res.bannedWords ?? []).join('\n');
      setWordsText(normalized);
      setSavedMod({ slow: res.slowModeSeconds, words: normalized });
      setModSaved(true);
      setTimeout(() => setModSaved(false), 1800);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Kaydedilemedi.');
    } finally {
      setSavingMod(false);
    }
  };

  const pickEmoji = (file: File | undefined) => {
    setEmojiError('');
    if (!file) return;
    if (!/\.(png|gif|webp|jpe?g)$/i.test(file.name)) { setEmojiError('Yalnızca PNG, GIF, WEBP veya JPG.'); return; }
    if (file.size > MAX_EMOJI_BYTES) { setEmojiError('Emoji resmi 256KB\'ı geçemez.'); return; }
    setEmojiFile(file);
    if (!emojiName) setEmojiName(suggestName(file.name));
  };

  const addEmoji = async () => {
    if (!emojiFile) return;
    const name = emojiName.trim().replace(/:/g, '');
    if (!EMOJI_NAME_RE.test(name)) { setEmojiError('Ad 2-32 karakter olmalı: küçük harf (a-z), rakam ve _'); return; }
    setAddingEmoji(true);
    setEmojiError('');
    try {
      const added = await roomExtrasApi.addEmoji(roomDbId, name, emojiFile);
      setEmojis(prev => [...prev, added].sort((a, b) => a.name.localeCompare(b.name)));
      setEmojiFile(null);
      setEmojiName('');
      onEmojisChanged?.();
    } catch (e) {
      setEmojiError(e instanceof Error ? e.message : 'Yüklenemedi.');
    } finally {
      setAddingEmoji(false);
    }
  };

  const removeEmoji = async (emoji: RoomEmojiDto) => {
    setDeletingEmoji(emoji.id);
    try {
      await roomExtrasApi.deleteEmoji(roomDbId, emoji.id);
      setEmojis(prev => prev.filter(e => e.id !== emoji.id));
      onEmojisChanged?.();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Silinemedi.');
    } finally {
      setDeletingEmoji(null);
    }
  };

  // Açıklaması olmayan odalarda null gelir; boş metin gibi davran
  const initialDescription = rawDescription ?? '';
  const [description, setDescription] = useState(initialDescription);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [bans, setBans] = useState<RoomBanDto[]>([]);
  const [loadingBans, setLoadingBans] = useState(true);
  const [unbanning, setUnbanning] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    roomApi.getBans(roomDbId).then((b) => { if (alive) { setBans(b); setLoadingBans(false); } });
    return () => { alive = false; };
  }, [roomDbId]);

  const saveDescription = async () => {
    setSaving(true);
    setSaved(false);
    try {
      await roomApi.updateRoom(roomDbId, description.trim());
      onDescriptionSaved?.(description.trim());
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const unban = async (userId: string) => {
    setUnbanning(userId);
    try {
      await roomApi.unban(roomDbId, userId);
      setBans((prev) => prev.filter((b) => b.userId !== userId));
    } catch (e) {
      alert(e instanceof Error ? e.message : 'İşlem başarısız.');
    } finally {
      setUnbanning(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <motion.div
        {...modalMotion}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
        style={{ background: 'var(--modal-bg, #0f0f12)', border: '1px solid var(--modal-line, #27272a)' }}
      >
        {/* Başlık */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-main">
          <div>
            <h2 className="text-text-main font-bold text-[16px]">Oda Ayarları</h2>
            <p className="text-text-muted text-[12px] mt-0.5">{roomName}</p>
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text-main transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-6 max-h-[70vh] overflow-y-auto custom-scrollbar">
          {/* Açıklama */}
          {isOwner && (
          <div>
            <label className="text-[12px] font-semibold uppercase tracking-wider text-text-muted">Açıklama</label>
            <textarea
              value={description}
              maxLength={200}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Oda hakkında kısa bir açıklama..."
              className="mt-2 w-full bg-white/[0.03] border border-border-main rounded-xl px-3 py-2.5 text-text-main text-sm placeholder:text-text-muted outline-none focus:border-primary-main/50 transition-colors resize-none"
            />
            <div className="flex items-center justify-between mt-2">
              <span className="text-[11px] text-text-muted">{description.length}/200</span>
              <button
                onClick={saveDescription}
                disabled={saving || description.trim() === initialDescription.trim()}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold text-text-main transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ background: 'linear-gradient(135deg, var(--color-primary-main) 0%, var(--accent-fill-end) 100%)' }}
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : saved ? <Check size={14} /> : null}
                {saved ? 'Kaydedildi' : 'Kaydet'}
              </button>
            </div>
            <p className="text-[11px] text-text-muted mt-1">Oda adı değiştirilemez (mesaj geçmişine bağlıdır).</p>
          </div>
          )}

          {/* Moderasyon: yavaş mod + yasaklı kelimeler */}
          <div>
            <label className={sectionLabel}><ShieldAlert size={13} /> Moderasyon</label>
            <div className="mt-2 space-y-3">
              <div>
                <div className="flex items-center gap-1.5 text-[12px] text-text-main mb-1.5"><Clock size={12} /> Yavaş mod</div>
                <select
                  value={slowMode}
                  onChange={(e) => setSlowMode(Number(e.target.value))}
                  className={`${inputCls} cursor-pointer`}
                >
                  {SLOW_MODE_OPTIONS.map(o => <option key={o.value} value={o.value} className="bg-bg-base">{o.label}</option>)}
                </select>
                <p className="text-[11px] text-text-muted mt-1">Üyeler aynı kanala iki mesaj arasında bu kadar bekler. Kurucu ve moderatörler muaf.</p>
              </div>
              <div>
                <div className="text-[12px] text-text-main mb-1.5">Yasaklı kelimeler</div>
                <textarea
                  value={wordsText}
                  onChange={(e) => setWordsText(e.target.value)}
                  rows={3}
                  placeholder={'Her satıra bir kelime (ya da virgülle ayır)'}
                  className={`${inputCls} resize-none`}
                />
                <p className="text-[11px] text-text-muted mt-1">Mesajlarda bu kelimeler •••• ile gizlenir. Büyük/küçük harf fark etmez, en fazla 100 kelime.</p>
              </div>
              <div className="flex justify-end">
                <button onClick={saveModeration} disabled={savingMod || !modDirty} className={primaryBtn} style={primaryBg}>
                  {savingMod ? <Loader2 size={14} className="animate-spin" /> : modSaved ? <Check size={14} /> : null}
                  {modSaved ? 'Kaydedildi' : 'Kaydet'}
                </button>
              </div>
            </div>
          </div>

          {/* Sunucu emojileri */}
          <div>
            <label className={sectionLabel}><Smile size={13} /> Sunucu emojileri ({emojis.length}/{MAX_EMOJIS})</label>
            <p className="text-[11px] text-text-muted mt-1">Mesajda <span className="font-mono text-text-main">:ad:</span> yazınca resim olarak görünür. Emoji seçicide "Sunucu" sekmesinde de çıkar.</p>
            <input
              ref={emojiInputRef}
              type="file"
              accept="image/png,image/gif,image/webp,image/jpeg"
              className="hidden"
              onChange={(e) => { pickEmoji(e.target.files?.[0]); e.target.value = ''; }}
            />
            {emojiFile ? (
              <div className="mt-2 flex items-center gap-2 p-2 rounded-xl bg-white/[0.03] border border-border-main">
                {emojiPreview && <img src={emojiPreview} alt="" className="w-9 h-9 object-contain flex-shrink-0" />}
                <div className="flex-1 min-w-0 flex items-center">
                  <span className="text-text-muted text-sm">:</span>
                  <input
                    value={emojiName}
                    onChange={(e) => setEmojiName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32))}
                    onKeyDown={(e) => { if (e.key === 'Enter') addEmoji(); }}
                    placeholder="emoji_adi"
                    autoFocus
                    className="flex-1 min-w-0 bg-transparent text-text-main text-sm font-mono outline-none px-0.5"
                  />
                  <span className="text-text-muted text-sm">:</span>
                </div>
                <button onClick={() => { setEmojiFile(null); setEmojiName(''); setEmojiError(''); }} className="p-1 text-text-muted hover:text-text-main" aria-label="İptal"><X size={14} /></button>
                <button onClick={addEmoji} disabled={addingEmoji || emojiName.length < 2} className={primaryBtn} style={primaryBg}>
                  {addingEmoji ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Ekle
                </button>
              </div>
            ) : (
              <button
                onClick={() => emojiInputRef.current?.click()}
                disabled={emojis.length >= MAX_EMOJIS}
                className="mt-2 w-full py-2.5 rounded-xl border border-dashed border-border-main text-text-muted hover:text-text-main hover:border-primary-main/50 text-[13px] font-medium transition-colors flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Upload size={14} /> {emojis.length >= MAX_EMOJIS ? 'Emoji sınırı doldu' : 'Emoji yükle (PNG/GIF, en çok 256KB)'}
              </button>
            )}
            {emojiError && <p className="text-[11px] text-red-400 mt-1.5">{emojiError}</p>}
            {emojis.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {emojis.map(e => (
                  <div key={e.id} className="group flex items-center gap-2 p-1.5 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                    <CustomEmojiImg emoji={e} size={24} />
                    <span className="flex-1 min-w-0 truncate text-[12px] font-mono text-text-main">:{e.name}:</span>
                    <button
                      onClick={() => removeEmoji(e)}
                      disabled={deletingEmoji === e.id}
                      title="Emojiyi sil"
                      className="p-1 rounded-md text-text-muted hover:text-red-400 sm:opacity-0 group-hover:opacity-100 transition-all disabled:opacity-40"
                    >
                      {deletingEmoji === e.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Yasaklılar */}
          <div>
            <label className="text-[12px] font-semibold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
              <Ban size={13} /> Yasaklılar {!loadingBans && `(${bans.length})`}
            </label>
            <div className="mt-2 space-y-1.5">
              {loadingBans ? (
                <div className="text-center py-4 text-text-muted text-[12px] flex items-center justify-center gap-2">
                  <Loader2 size={14} className="animate-spin" /> Yükleniyor...
                </div>
              ) : bans.length === 0 ? (
                <div className="text-center py-4 text-text-muted text-[12px]">Yasaklı kullanıcı yok.</div>
              ) : (
                bans.map((b) => (
                  <div key={b.userId} className="flex items-center gap-2.5 p-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                    <div className="w-8 h-8 rounded-full bg-bg-base flex items-center justify-center text-lg overflow-hidden flex-shrink-0">
                      {renderAvatar(b.avatarId || 'default')}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-text-main text-[13px] font-medium truncate">{b.username}</div>
                      {b.reason && <div className="text-text-muted text-[11px] truncate">{b.reason}</div>}
                    </div>
                    <button
                      onClick={() => unban(b.userId)}
                      disabled={unbanning === b.userId}
                      className="px-2.5 py-1 rounded-lg text-[12px] font-medium text-emerald-300 hover:bg-emerald-500/10 transition-colors disabled:opacity-40"
                    >
                      {unbanning === b.userId ? <Loader2 size={13} className="animate-spin" /> : 'Yasağı Kaldır'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export default RoomSettingsModal;
