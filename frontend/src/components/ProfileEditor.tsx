import React, { useState, useEffect, useRef } from 'react';
import { Save, User, Upload, Loader2, Palette, RotateCcw, ImagePlus, Trash2, Check } from 'lucide-react';
import WeeklyBadges from './WeeklyBadges';
import HoloCard from './HoloCard';
import { fetchUserProfile, invalidateUserProfile, PROFILE_SWATCHES, MAX_BIO_LENGTH, MAX_BANNER_BYTES } from '../utils/userProfile';
import ProfileBanner from './ProfileBanner';
import { AVATARS, renderAvatar, isCustomAvatar } from '../constants/avatars';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5098';

export interface ProfileSaveData {
  username: string;
  firstName: string;
  lastName: string;
  avatarId: string;
  bannerColor: string; // "" = varsayılan
  bannerUrl: string;   // "" = resim yok
  accentColor: string;
  bio: string;
}

// Renk seçici: hazır tonlar + serbest renk + sıfırla
const ColorRow: React.FC<{ label: string; value: string; onChange: (c: string) => void }> = ({ label, value, onChange }) => (
  <div className="space-y-1.5">
    <span className="text-[11px] text-text-muted font-semibold">{label}</span>
    <div className="flex flex-wrap items-center gap-1.5">
      {PROFILE_SWATCHES.map(c => (
        <button key={c} type="button" onClick={() => onChange(c)} title={c} aria-label={`${label}: ${c}`}
          className={`w-6 h-6 rounded-full transition-transform ${value.toLowerCase() === c ? 'ring-2 ring-white ring-offset-2 ring-offset-bg-surface scale-110' : ''}`}
          style={{ background: c }} />
      ))}
      <label title="Özel renk" className="relative w-6 h-6 rounded-full cursor-pointer overflow-hidden border border-dashed border-white/30 hover:border-white/60 flex items-center justify-center"
        style={value && !PROFILE_SWATCHES.includes(value.toLowerCase()) ? { background: value, borderStyle: 'solid' } : undefined}>
        <Palette size={12} className="text-white/70 pointer-events-none" />
        <input type="color" value={value || '#2563eb'} onChange={e => onChange(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" aria-label={`${label}: özel renk`} />
      </label>
      {value && (
        <button type="button" onClick={() => onChange('')} title="Varsayılana dön"
          className="w-6 h-6 rounded-full flex items-center justify-center text-text-muted hover:text-text-main hover:bg-white/10 transition-colors">
          <RotateCcw size={12} />
        </button>
      )}
    </div>
  </div>
);

interface ProfileEditorProps {
  /** Ayarlar açık mı: her açılışta form güncel değerlerle dolar */
  isOpen: boolean;
  userId: string;
  currentUsername: string;
  currentFirstName: string;
  currentLastName: string;
  currentAvatarId: string;
  onSave: (data: ProfileSaveData) => Promise<void>;
}

// Ayarlar > Profil. Solda form, sağda canlı önizleme (telefonda alt alta).
const ProfileEditor: React.FC<ProfileEditorProps> = ({
  isOpen,
  userId,
  currentUsername,
  currentFirstName,
  currentLastName,
  currentAvatarId,
  onSave
}) => {
  const [username, setUsername] = useState(currentUsername);
  const [firstName, setFirstName] = useState(currentFirstName);
  const [lastName, setLastName] = useState(currentLastName);
  const [avatarId, setAvatarId] = useState(currentAvatarId);
  const [bannerColor, setBannerColor] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [isUploadingBanner, setIsUploadingBanner] = useState(false);
  const [saved, setSaved] = useState(false);
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const [accentColor, setAccentColor] = useState('');
  const [bio, setBio] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [error, setError] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [debouncedUsername, setDebouncedUsername] = useState(currentUsername);
  const [debouncedFirstName, setDebouncedFirstName] = useState(currentFirstName);
  const [debouncedLastName, setDebouncedLastName] = useState(currentLastName);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedUsername(username);
      setDebouncedFirstName(firstName);
      setDebouncedLastName(lastName);
    }, 300);
    return () => clearTimeout(handler);
  }, [username, firstName, lastName]);

  useEffect(() => {
    if (isOpen) {
      setUsername(currentUsername);
      setFirstName(currentFirstName);
      setLastName(currentLastName);
      setAvatarId(currentAvatarId);
      setError('');
      setSaved(false);
    }
  }, [isOpen, currentUsername, currentFirstName, currentLastName, currentAvatarId]);

  // Banner/vurgu/hakkımda sunucuda tutulur; modal her açıldığında taze okunur
  useEffect(() => {
    if (!isOpen || !userId) return;
    let alive = true;
    invalidateUserProfile(userId);
    fetchUserProfile(userId).then(p => {
      if (!alive || !p) return;
      setBannerColor(p.bannerColor || '');
      setBannerUrl(p.bannerUrl || '');
      setAccentColor(p.accentColor || '');
      setBio(p.bio || '');
    });
    return () => { alive = false; };
  }, [isOpen, userId]);

  const uploadImage = async (file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE_URL}/api/upload`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
      body: formData,
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    return data.url as string;
  };

  const handleBannerSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
      setError('Banner için PNG, JPG, WEBP veya GIF seçebilirsin.');
      return;
    }
    if (file.size > MAX_BANNER_BYTES) {
      setError('Banner en fazla 8 MB olabilir.');
      return;
    }
    setIsUploadingBanner(true);
    setError('');
    try {
      setBannerUrl(await uploadImage(file));
    } catch {
      setError('Banner yüklenemedi, tekrar dene.');
    } finally {
      setIsUploadingBanner(false);
    }
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
      setError('Sadece PNG, JPG, WEBP veya GIF yükleyebilirsin.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Fotoğraf boyutu 5MB\'ı geçemez.');
      return;
    }
    setIsUploadingPhoto(true);
    setError('');
    try {
      setAvatarId('url:' + await uploadImage(file));
    } catch {
      setError('Fotoğraf yüklenemedi, tekrar dene.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleSave = async () => {
    // Bazı klavyeler "İ", "Ş" gibi harfleri harf + birleşik işaret olarak yollar;
    // tek karaktere indir ki doğrulama ve benzersizlik kontrolü tutarlı olsun.
    const name = username.normalize('NFC');
    if (!name.trim()) {
      setError('Kullanıcı adı boş olamaz.');
      return;
    }
    if (name.includes(' ')) {
      setError('Kullanıcı adı boşluk içeremez.');
      return;
    }
    // \p{L}: Türkçe dahil tüm dillerdeki harfler (ğ, ü, ş, ı, ö, ç, İ ...)
    if (!/^[\p{L}\p{N}_.-]+$/u.test(name)) {
      setError('Kullanıcı adı sadece harf, rakam, nokta, tire ve alt çizgi içerebilir.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      await onSave({ username: name, firstName, lastName, avatarId, bannerColor, bannerUrl, accentColor, bio: bio.trim() });
      invalidateUserProfile(userId);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: any) {
      setError(err.message || 'Bir hata oluştu.');
    } finally {
      setIsLoading(false);
    }
  };

  const displayName = debouncedFirstName || debouncedLastName ? `${debouncedFirstName} ${debouncedLastName}`.trim() : '';
  const inputCls = 'w-full bg-bg-base border border-panel-line rounded-xl px-4 py-2.5 text-text-main outline-none focus:border-primary-main transition-colors text-sm';

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_256px] items-start">
      {/* Önizleme: telefonda üstte, geniş ekranda sağda sabit */}
      <div className="lg:order-2 lg:sticky lg:top-0 space-y-4">
        <span className="block text-xs font-medium text-text-muted">Önizleme</span>
        <HoloCard className="w-full rounded-2xl overflow-hidden border border-panel-line bg-panel-deep">
          <ProfileBanner color={bannerColor} url={bannerUrl} className="h-20" />
          <div className="px-4 pb-4 -mt-7">
            <div className="w-14 h-14 rounded-full border-4 border-panel-deep overflow-hidden flex items-center justify-center text-2xl bg-bg-base transition-shadow duration-300"
              style={{ boxShadow: `0 0 0 2px ${accentColor || 'var(--accent)'}` }}>
              {renderAvatar(avatarId)}
            </div>
            <div className="mt-2 text-sm font-semibold text-text-main truncate">{debouncedUsername || 'kullanici_adi'}</div>
            {displayName && <div className="text-[11px] text-text-muted truncate">{displayName}</div>}
            {bio.trim() && (
              <p className="mt-2 text-[12px] leading-snug text-text-main/80 whitespace-pre-wrap break-words line-clamp-3">{bio}</p>
            )}
            <WeeklyBadges userId={userId} celebrate />
            <div className="mt-3 h-1 rounded-full" style={{ background: accentColor || 'var(--accent)' }} />
          </div>
        </HoloCard>
        <div className="hidden lg:flex gap-2.5 items-end justify-end">
          <div className="flex flex-col items-end max-w-[85%]">
            <span className="text-[11px] font-medium text-text-muted mb-1 max-w-full truncate">{displayName || debouncedUsername}</span>
            <div className="px-3.5 py-2 rounded-2xl text-[13px] bg-primary-main text-white rounded-tr-sm">Merhaba, bu yeni profilim</div>
          </div>
          <div className="w-8 h-8 rounded-full border border-primary-main overflow-hidden bg-bg-base shrink-0 flex items-center justify-center text-sm">
            {renderAvatar(avatarId)}
          </div>
        </div>
      </div>

      {/* Form */}
      <div className="lg:order-1 space-y-6 min-w-0">
        {error && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm">{error}</div>
        )}

        <section className="space-y-3">
          <h4 className="text-sm font-semibold text-text-main">Kimlik</h4>
          <div className="flex gap-3">
            <div className="flex-1 space-y-1 min-w-0">
              <label className="text-xs text-text-muted font-medium">Ad</label>
              <input type="text" value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputCls} placeholder="Adın" />
            </div>
            <div className="flex-1 space-y-1 min-w-0">
              <label className="text-xs text-text-muted font-medium">Soyad</label>
              <input type="text" value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputCls} placeholder="Soyadın" />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-text-muted font-medium">Kullanıcı adı</label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" />
              <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={32}
                className={`${inputCls} pl-9`} placeholder="Kullanıcı adın" />
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex items-baseline justify-between">
              <label className="text-xs text-text-muted font-medium">Hakkımda</label>
              <span className={`text-[10px] tabular-nums ${bio.length > MAX_BIO_LENGTH - 20 ? 'text-amber-400' : 'text-text-muted'}`}>{bio.length}/{MAX_BIO_LENGTH}</span>
            </div>
            <textarea value={bio} maxLength={MAX_BIO_LENGTH} rows={3} onChange={(e) => setBio(e.target.value)}
              className={`${inputCls} resize-none`} placeholder="Kendinden kısaca bahset" />
          </div>
        </section>

        <section className="space-y-3">
          <h4 className="text-sm font-semibold text-text-main">Avatar</h4>
          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5">
            {AVATARS.map((avatar) => (
              <button
                key={avatar.id}
                type="button"
                onClick={() => setAvatarId(avatar.id)}
                className={`relative rounded-full flex items-center justify-center transition-colors overflow-hidden aspect-square text-3xl bg-bg-base border-2 ${
                  avatarId === avatar.id ? 'border-primary-main' : 'border-transparent hover:border-primary-main/50'
                }`}
              >
                {renderAvatar(avatar.id)}
              </button>
            ))}
            <button
              type="button"
              onClick={() => !isUploadingPhoto && photoInputRef.current?.click()}
              title="Kendi fotoğrafını yükle"
              className={`relative rounded-full flex items-center justify-center transition-colors overflow-hidden aspect-square bg-bg-base border-2 ${
                isCustomAvatar(avatarId) ? 'border-primary-main' : 'border-dashed border-panel-line hover:border-primary-main/50'
              }`}
            >
              {isUploadingPhoto ? (
                <Loader2 size={20} className="text-primary-main animate-spin" />
              ) : isCustomAvatar(avatarId) ? (
                renderAvatar(avatarId)
              ) : (
                <span className="flex flex-col items-center gap-0.5 text-text-muted">
                  <Upload size={18} />
                  <span className="text-[9px] font-semibold">Yükle</span>
                </span>
              )}
            </button>
            <input type="file" ref={photoInputRef} accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={handlePhotoSelected} />
          </div>
        </section>

        <section className="space-y-3">
          <h4 className="text-sm font-semibold text-text-main flex items-center gap-1.5"><Palette size={14} /> Banner ve renkler</h4>
          <div className="p-3 rounded-2xl bg-bg-base/60 border border-panel-line space-y-3">
            <div className="space-y-1.5">
              <span className="text-[11px] text-text-muted font-medium">Banner resmi</span>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => !isUploadingBanner && bannerInputRef.current?.click()} disabled={isUploadingBanner}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[13px] font-medium bg-surface-subtle hover:bg-surface-subtle-strong text-text-main border border-panel-line transition-colors disabled:opacity-60">
                  {isUploadingBanner ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                  {bannerUrl ? 'Değiştir' : 'Resim veya GIF yükle'}
                </button>
                {bannerUrl && (
                  <button type="button" onClick={() => setBannerUrl('')}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[13px] font-medium text-text-muted hover:text-red-400 hover:bg-red-500/10 transition-colors">
                    <Trash2 size={14} /> Kaldır
                  </button>
                )}
                <span className="text-[11px] text-text-muted">En fazla 8 MB. Yoksa banner rengi görünür.</span>
              </div>
              <input type="file" ref={bannerInputRef} accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={handleBannerSelected} />
            </div>
            <ColorRow label="Banner rengi" value={bannerColor} onChange={setBannerColor} />
            <ColorRow label="Vurgu rengi" value={accentColor} onChange={setAccentColor} />
          </div>
        </section>

        <div className="flex items-center gap-3 pb-1">
          <button
            type="button"
            onClick={handleSave}
            disabled={isLoading || isUploadingBanner || isUploadingPhoto}
            className="px-5 py-2.5 rounded-xl bg-primary-main hover:bg-primary-hover text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Save size={16} />
            {isLoading ? 'Kaydediliyor' : 'Değişiklikleri kaydet'}
          </button>
          {saved && <span className="flex items-center gap-1 text-[13px] text-emerald-400"><Check size={15} /> Kaydedildi</span>}
        </div>
      </div>
    </div>
  );
};

export default ProfileEditor;
