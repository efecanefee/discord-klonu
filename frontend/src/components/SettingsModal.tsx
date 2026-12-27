import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { modalMotion, overlayMotion } from '../utils/motion';
import { X, Mic, Headphones, Bell, Monitor, CheckCircle2, Info, Search, UserRound, ShieldCheck, Lock, MessageSquareText, IdCard } from 'lucide-react';
import WebPushToggle from './WebPushToggle';
import { useSettings, THEMES, ACCENTS, CHAT_FONT_SIZES } from '../contexts/SettingsContext';
import AccountSettings from './AccountSettings';
import ProfileEditor, { type ProfileSaveData } from './ProfileEditor';
import ToggleRow from './ToggleRow';
import { searchSettings } from '../utils/settingsIndex';
import { themeRipple } from '../utils/viewTransition';
import { createNoiseGate, type NoiseGate } from '../utils/noiseGate';
import KeybindInput from './KeybindInput';
import { isDesktopApp, canOfferDesktopDownload, DESKTOP_DOWNLOAD_URL } from '../utils/desktop';
import { useChatPrefs, unblockUser } from '../utils/chatPrefs';
import { renderAvatar } from '../constants/avatars';
import { openMicWithFallback } from '../utils/micDevice';
import { applySinkId } from '../utils/audioOutput';
import { formatClock } from '../utils/timeFormat';

export type SettingsTab = 'account' | 'profile' | 'audio' | 'notifications' | 'chat' | 'ui' | 'privacy';

export interface SettingsProfileProps {
  userId: string;
  username: string;
  firstName: string;
  lastName: string;
  avatarId: string;
  onSave: (data: ProfileSaveData) => Promise<void>;
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Açılınca gösterilecek sekme (ör. "Profili düzenle" → profile) */
  initialTab?: SettingsTab;
  showLastSeen?: boolean;
  onUpdatePrivacy?: (showLastSeen: boolean) => void;
  profile?: SettingsProfileProps;
  onLogout?: () => void;
}

const TAB_GROUPS: { label: string; tabs: { id: SettingsTab; label: string; title: string; icon: React.ElementType }[] }[] = [
  { label: 'Kullanıcı', tabs: [
    { id: 'account', label: 'Hesap', title: 'Hesap', icon: ShieldCheck },
    { id: 'profile', label: 'Profil', title: 'Profil', icon: IdCard },
  ] },
  { label: 'Uygulama', tabs: [
    { id: 'audio', label: 'Ses ve görüntü', title: 'Ses ve görüntü', icon: Mic },
    { id: 'notifications', label: 'Bildirimler', title: 'Bildirimler', icon: Bell },
    { id: 'chat', label: 'Sohbet', title: 'Sohbet', icon: MessageSquareText },
    { id: 'ui', label: 'Görünüm', title: 'Görünüm', icon: Monitor },
    { id: 'privacy', label: 'Gizlilik', title: 'Gizlilik', icon: Lock },
  ] },
];
const ALL_TABS = TAB_GROUPS.flatMap(g => g.tabs);

const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, initialTab, showLastSeen = true, onUpdatePrivacy, profile, onLogout }) => {
  const chatPrefs = useChatPrefs();
  const { settings, updateSettings } = useSettings();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab ?? 'account');
  const [query, setQuery] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  // Aramadan seçilen ayar: sekme açılınca o satıra kaydırılıp bir kez vurgulanır
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);

  // Her açılışta istenen sekmeden başla, arama temiz olsun
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab ?? 'account');
    setQuery('');
  }, [isOpen, initialTab]);

  // Sekme değişince içerik başa dönsün (aramadan gelindiyse aşağıda hedefe kayar)
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [activeTab, query]);

  useEffect(() => {
    if (!pendingFocus || !contentRef.current) return;
    const root = contentRef.current;
    const t = setTimeout(() => {
      // Aynı metni taşıyan en içteki öğe (belge sırasında en sondaki)
      const label = Array.from(root.querySelectorAll('span, h4, label, div'))
        .filter(n => n.textContent?.trim() === pendingFocus).pop();
      const target = (label?.closest('section, .rounded-xl') as HTMLElement | null) ?? (label as HTMLElement | null);
      if (target) {
        target.scrollIntoView({ behavior: settings.reducedMotion ? 'auto' : 'smooth', block: 'center' });
        target.classList.remove('setting-flash');
        void target.offsetWidth;
        target.classList.add('setting-flash');
      }
      setPendingFocus(null);
    }, 60);
    return () => clearTimeout(t);
  }, [pendingFocus, activeTab, settings.reducedMotion]);

  // Escape kapatır
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const results = query.trim() ? searchSettings(query) : null;
  const openResult = (tab: SettingsTab, focus: string) => {
    setQuery('');
    setActiveTab(tab);
    setPendingFocus(focus);
  };
  const current = ALL_TABS.find(t => t.id === activeTab)!;

  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [permissionGranted, setPermissionGranted] = useState<boolean>(false);
  // Eşik kaydırıcısının yanındaki canlı seviye çubuğu. Bu geri bildirim olmadan
  // kullanıcı eşiği doğru ayarlayamaz — nereye çektiğini göremez.
  const [micLevel, setMicLevel] = useState(0);
  const previewRef = useRef<{ raw: MediaStream; gate: NoiseGate } | null>(null);
  // "Kendini Dinle": önizleme mikrofonunu (gürültü kapısı ve filtreyle, yani
  // karşı tarafın duyacağı haliyle) seçili çıkış cihazından çalar.
  const [listening, setListening] = useState(false);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const loopbackRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (isOpen && activeTab === 'audio') {
      const fetchDevices = async () => {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const audioInputs = devices.filter(d => d.kind === 'audioinput');
          const audioOutputs = devices.filter(d => d.kind === 'audiooutput');
          
          if (audioInputs.some(d => d.label)) {
            setPermissionGranted(true);
          }
          
          setMicrophones(audioInputs);
          setSpeakers(audioOutputs);
        } catch (err) {
          console.error("Error fetching devices", err);
        }
      };
      
      fetchDevices();
    }
  }, [isOpen, activeTab]);

  // Ses sekmesi açıkken geçici bir mikrofon önizlemesi tut: yalnızca seviye
  // ölçmek için. Sekme kapanınca stream durdurulur, mikrofon ışığı söner.
  useEffect(() => {
    if (!isOpen || activeTab !== 'audio' || !permissionGranted) return;

    let cancelled = false;
    let rafId = 0;

    (async () => {
      try {
        // Odadakiyle ayni yol: kayitli mikrofon yoksa varsayilana duser,
        // gurultu filtresi ayari da ayni sekilde uygulanir.
        const raw = await openMicWithFallback(settings.microphoneId, { noiseSuppression: settings.noiseSuppression });
        if (cancelled) { raw.getTracks().forEach(t => t.stop()); return; }

        // Kapi ayarlari asagidaki effect'le canli uygulanir; seviye her durumda okunur.
        const gate = createNoiseGate(raw, { threshold: settings.noiseGateThreshold, enabled: settings.noiseGateEnabled });
        previewRef.current = { raw, gate };
        setPreviewStream(gate.stream);
        setPreviewError(null);

        const loop = () => {
          setMicLevel(gate.getLevel());
          rafId = requestAnimationFrame(loop);
        };
        loop();
      } catch (e) {
        console.error('[Ayarlar] Mikrofon önizlemesi açılamadı:', e);
        if (!cancelled) setPreviewError('Mikrofon açılamadı. Tarayıcı izinlerini ve mikrofon bağlantısını kontrol et.');
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      previewRef.current?.gate.destroy();
      previewRef.current?.raw.getTracks().forEach(t => t.stop());
      previewRef.current = null;
      setPreviewStream(null);
      setListening(false);
      setMicLevel(0);
    };
    // Esik bilerek bagimlilik degil: kaydirici her oynadiginda mikrofonun
    // yeniden acilmasi gerekmez, cubuk yalnizca giris seviyesini gosterir.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, activeTab, permissionGranted, settings.microphoneId, settings.noiseSuppression]);

  // Kapi ayarlari degisince onizleme kapisina canli uygula (mikrofon yeniden acilmaz)
  useEffect(() => {
    previewRef.current?.gate.setEnabled(settings.noiseGateEnabled);
    previewRef.current?.gate.setThreshold(settings.noiseGateThreshold);
  }, [settings.noiseGateEnabled, settings.noiseGateThreshold, previewStream]);

  // Kendini Dinle: acikken onizleme stream'ini secili cikistan cal
  useEffect(() => {
    const el = loopbackRef.current;
    if (!el) return;
    if (!listening || !previewStream) {
      el.pause();
      el.srcObject = null;
      return;
    }
    el.srcObject = previewStream;
    applySinkId(el, settings.speakerId).finally(() => {
      el.play().catch(e => console.warn('[Ayarlar] Kendini dinle çalınamadı:', e));
    });
  }, [listening, previewStream, settings.speakerId]);

  const requestAudioPermission = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(track => track.stop()); // Permission granted, stop track
      setPermissionGranted(true);
      // Re-fetch devices now that we have permission
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMicrophones(devices.filter(d => d.kind === 'audioinput'));
      setSpeakers(devices.filter(d => d.kind === 'audiooutput'));
    } catch (err) {
      console.error("Permission denied", err);
    }
  };

  const handleRequestPushPermission = async () => {
    if ('Notification' in window) {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        updateSettings({ pushNotificationsEnabled: true });
      } else {
        updateSettings({ pushNotificationsEnabled: false });
        alert('Bildirim izni reddedildi.');
      }
    } else {
      alert('Tarayıcınız masaüstü bildirimlerini desteklemiyor.');
    }
  };

  const searchBox = (
    <div className="relative">
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Ayarlarda ara"
        aria-label="Ayarlarda ara"
        className="w-full bg-bg-base border border-border-main rounded-xl pl-9 pr-3 py-2 text-sm text-text-main placeholder:text-text-muted outline-none focus:border-primary-main transition-colors"
      />
    </div>
  );

  return (
    <AnimatePresence>
      {isOpen && (
      <motion.div key="SettingsModal" className="fixed inset-0 z-[100] flex md:items-center md:justify-center md:p-4">
        {/* Backdrop */}
        <motion.div
          {...overlayMotion}
          className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          onClick={onClose}
        />

        {/* Modal: telefonda tam ekran, geniş ekranda ortada pencere */}
        <motion.div
          {...modalMotion}
          role="dialog"
          aria-modal="true"
          aria-label="Ayarlar"
          className={`relative w-full h-[100dvh] md:h-[min(680px,calc(100dvh-2rem))] md:max-w-5xl bg-bg-surface md:border border-border-main md:rounded-2xl overflow-hidden flex flex-col md:flex-row ${settings.reducedMotion ? 'shadow-none' : 'shadow-2xl'}`}
        >
          {/* Telefon üst çubuğu */}
          <div className="md:hidden shrink-0 border-b border-border-main bg-bg-base/50 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <div className="flex items-center justify-between px-4 pb-2">
              <h2 className="text-lg font-semibold text-text-main">Ayarlar</h2>
              <button onClick={onClose} aria-label="Kapat" className="p-2 -mr-2 text-text-muted hover:text-text-main rounded-full transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center">
                <X size={22} />
              </button>
            </div>
            <div className="px-4 pb-2">{searchBox}</div>
            <div className="flex gap-1.5 overflow-x-auto scrollbar-hide px-3 pb-2.5">
              {ALL_TABS.map(t => {
                const Icon = t.icon;
                const on = activeTab === t.id && !results;
                return (
                  <button key={t.id} onClick={() => { setQuery(''); setActiveTab(t.id); }}
                    className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-full text-[13px] font-medium whitespace-nowrap border transition-colors ${on ? 'bg-primary-main/20 text-text-main border-primary-main/40' : 'text-text-muted border-transparent bg-surface-subtle'}`}>
                    <Icon size={15} className={on ? 'text-primary-main' : ''} /> {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Masaüstü kenar çubuğu */}
          <nav className="hidden md:flex w-60 shrink-0 flex-col gap-4 bg-bg-base/50 border-r border-border-main p-4 overflow-y-auto custom-scrollbar">
            <h2 className="text-base font-semibold text-text-main px-1">Ayarlar</h2>
            {searchBox}
            {TAB_GROUPS.map(g => (
              <div key={g.label} className="space-y-1">
                <div className="px-3 pb-1 text-xs font-medium text-text-muted">{g.label}</div>
                {g.tabs.map(t => {
                  const Icon = t.icon;
                  const on = activeTab === t.id && !results;
                  return (
                    <button key={t.id} onClick={() => { setQuery(''); setActiveTab(t.id); }}
                      aria-current={on ? 'page' : undefined}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl font-medium text-sm transition-colors border ${on ? 'bg-primary-main/20 text-text-main border-primary-main/30' : 'text-text-muted hover:text-text-main hover:bg-surface-subtle border-transparent'}`}>
                      <Icon size={17} className={on ? 'text-primary-main' : ''} /> {t.label}
                    </button>
                  );
                })}
              </div>
            ))}
            {onLogout && (
              <button onClick={onLogout} className="mt-auto w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-red-400 hover:bg-red-500/10 transition-colors">
                <UserRound size={17} /> Çıkış yap
              </button>
            )}
          </nav>

          {/* İçerik */}
          <div ref={contentRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-5 sm:p-6 md:pr-16 custom-scrollbar pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {results ? (
              <div className="space-y-2">
                <h3 className="text-xl font-semibold text-text-main mb-4">"{query.trim()}" için sonuçlar</h3>
                {results.length === 0 && <p className="text-sm text-text-muted">Eşleşen ayar yok. Başka bir kelime dene.</p>}
                {results.map(r => {
                  const tab = ALL_TABS.find(t => t.id === r.tab)!;
                  const Icon = tab.icon;
                  return (
                    <button key={r.tab + r.title} onClick={() => openResult(r.tab, r.focus ?? r.title)}
                      className="w-full text-left flex items-start gap-3 p-3.5 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors">
                      <Icon size={17} className="text-primary-main mt-0.5 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-text-main">{r.title}</span>
                        <span className="block text-xs text-text-muted mt-0.5">{tab.label}{r.hint ? ` · ${r.hint}` : ''}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
            <>
            <h3 className="text-xl font-semibold text-text-main mb-6">{current.title}</h3>

            {activeTab === 'account' && <AccountSettings isOpen={isOpen} onLogout={onLogout} />}

            {activeTab === 'profile' && (profile
              ? <ProfileEditor isOpen={isOpen} userId={profile.userId} currentUsername={profile.username} currentFirstName={profile.firstName}
                  currentLastName={profile.lastName} currentAvatarId={profile.avatarId} onSave={profile.onSave} />
              : <p className="text-sm text-text-muted">Profil şu an düzenlenemiyor.</p>)}

            {/* Audio Tab */}
            {activeTab === 'audio' && (
              <div className="space-y-4">
                {!permissionGranted && (
                  <div className="bg-primary-main/10 border border-primary-main/30 rounded-xl p-4 flex flex-col gap-3">
                    <p className="text-sm text-text-main">Mikrofon cihazlarınızı görebilmek için tarayıcı iznine ihtiyacımız var.</p>
                    <button 
                      onClick={requestAudioPermission}
                      className="bg-primary-main text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-primary-hover transition-colors self-start"
                    >
                      İzin Ver
                    </button>
                  </div>
                )}
                
                <div className="space-y-4">
                  <h4 className="text-sm font-semibold text-text-main pt-2">Cihazlar</h4>
                  <div>
                    <label className="block text-xs font-medium text-text-muted mb-2">Giriş Cihazı (Mikrofon)</label>
                    <select 
                      value={settings.microphoneId}
                      onChange={(e) => updateSettings({ microphoneId: e.target.value })}
                      className="w-full bg-bg-base border border-border-main rounded-xl px-4 py-3 text-text-main focus:outline-none focus:border-primary-main transition-colors appearance-none"
                    >
                      <option value="default">Varsayılan Mikrofon</option>
                      {microphones.map(mic => (
                        <option key={mic.deviceId} value={mic.deviceId}>
                          {mic.label || `Mikrofon ${mic.deviceId.slice(0, 5)}...`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-text-muted mb-2">Çıkış Cihazı (Hoparlör)</label>
                    <select 
                      value={settings.speakerId}
                      onChange={(e) => updateSettings({ speakerId: e.target.value })}
                      className="w-full bg-bg-base border border-border-main rounded-xl px-4 py-3 text-text-main focus:outline-none focus:border-primary-main transition-colors appearance-none"
                    >
                      <option value="default">Varsayılan Hoparlör</option>
                      {speakers.map(speaker => (
                        <option key={speaker.deviceId} value={speaker.deviceId}>
                          {speaker.label || `Hoparlör ${speaker.deviceId.slice(0, 5)}...`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Mikrofon testi */}
                  {permissionGranted && (
                    <div className="p-4 rounded-xl border border-border-main bg-surface-subtle space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex flex-col">
                          <span className="font-semibold text-text-main">Mikrofon Testi</span>
                          <span className="text-xs text-text-muted mt-1">Konuş, çubuk hareket etmeli. "Kendini Dinle" ile sesin karşı tarafa nasıl gittiğini duy (yankı olmaması için kulaklık tak).</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setListening(l => !l)}
                          disabled={!previewStream}
                          className={`shrink-0 flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 ${listening ? 'bg-red-500/90 hover:bg-red-500 text-white' : 'bg-primary-main hover:bg-primary-hover text-white'}`}
                        >
                          <Headphones size={15} />
                          {listening ? 'Durdur' : 'Kendini Dinle'}
                        </button>
                      </div>
                      <div className="h-2 w-full rounded-full bg-bg-base overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-[width] duration-75 ${micLevel > 2 ? 'bg-emerald-400' : 'bg-surface-subtle-strong'}`}
                          style={{ width: `${micLevel}%` }}
                        />
                      </div>
                      {previewError && <p className="text-xs text-red-400">{previewError}</p>}
                      <audio ref={loopbackRef} className="hidden" />
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <h4 className="text-sm font-semibold text-text-main pt-2">Konuşma ve kısayollar</h4>
                  <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                    <div className="flex flex-col">
                      <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Bas Konuş (Push to Talk)</span>
                      <span className="text-xs text-text-muted mt-1">Sadece belirlediğiniz tuşa basılı tuttuğunuzda sesiniz gider.</span>
                    </div>
                    <div className="relative">
                      <input 
                        type="checkbox" 
                        className="sr-only" 
                        checked={settings.pushToTalk}
                        onChange={(e) => updateSettings({ pushToTalk: e.target.checked })}
                      />
                      <div className={`w-10 h-6 rounded-full transition-colors ${settings.pushToTalk ? 'bg-primary-main' : 'bg-gray-600'}`}>
                        <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.pushToTalk ? 'translate-x-4' : ''}`} />
                      </div>
                    </div>
                  </label>

                  {/* Tuş Atama */}
                  <div className="rounded-xl border border-border-main bg-surface-subtle divide-y divide-white/5">
                    <AnimatePresence initial={false}>
                      {settings.pushToTalk && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="flex items-center justify-between p-4">
                            <div className="flex flex-col">
                              <span className="font-semibold text-text-main">Konuşma Tuşu</span>
                              <span className="text-xs text-text-muted mt-1">Bas-konuş için basılı tutulacak tuş.</span>
                            </div>
                            <KeybindInput
                              value={settings.pttKey}
                              onChange={(code) => updateSettings({ pttKey: code, ...(code && code === settings.muteToggleKey ? { muteToggleKey: '' } : {}) })}
                            />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <div className="flex items-center justify-between p-4">
                      <div className="flex flex-col">
                        <span className="font-semibold text-text-main">Mikrofon Aç/Kapat Kısayolu</span>
                        <span className="text-xs text-text-muted mt-1">Tek basışla mikrofonu susturur/açar.</span>
                      </div>
                      <KeybindInput
                        value={settings.muteToggleKey}
                        onChange={(code) => updateSettings({ muteToggleKey: code, ...(code && code === settings.pttKey ? { pttKey: '' } : {}) })}
                      />
                    </div>

                    <div className="flex items-start gap-2 p-3 text-[11px] text-text-muted">
                      <Info size={13} className="mt-0.5 shrink-0" />
                      <span>
                        {isDesktopApp()
                          ? <>Masaüstü uygulamasında kısayollar oyundayken ve uygulama arka plandayken de çalışır. </>
                          : <>Kısayollar yalnızca tarayıcı sekmesi odaktayken çalışır.{canOfferDesktopDownload() && <> Oyundayken de çalışması için <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer" className="text-primary-main hover:underline">masaüstü uygulamasını indir</a>.</>} </>}
                        Atarken <b>Esc</b> iptal eder, <b>Backspace</b> temizler.
                      </span>
                    </div>
                  </div>

                  <h4 className="text-sm font-semibold text-text-main pt-2">Ses işleme</h4>
                  <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                    <div className="flex flex-col">
                      <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Yankı ve Gürültü Filtresi</span>
                      <span className="text-xs text-text-muted mt-1">Tarayıcının kendi filtresi: yankı engelleme, fan/uğultu azaltma ve otomatik ses seviyesi. Kapatırsan hoparlör kullananlar yankı duyar.</span>
                    </div>
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={settings.noiseSuppression}
                        onChange={(e) => updateSettings({ noiseSuppression: e.target.checked })}
                      />
                      <div className={`w-10 h-6 rounded-full transition-colors ${settings.noiseSuppression ? 'bg-primary-main' : 'bg-gray-600'}`}>
                        <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.noiseSuppression ? 'translate-x-4' : ''}`} />
                      </div>
                    </div>
                  </label>

                  {/* Gürültü kapısı — eşik altındaki sesi tamamen keser */}
                  <div className="rounded-xl border border-border-main bg-surface-subtle">
                    <label className="flex items-center justify-between p-4 cursor-pointer group">
                      <div className="flex flex-col">
                        <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Giriş Hassasiyeti (Gürültü Kapısı)</span>
                        <span className="text-xs text-text-muted mt-1">Sesin eşiği geçmedikçe mikrofonun kapalı kalır. Klavye, TV ve arka plan konuşmalarını keser.</span>
                      </div>
                      <div className="relative shrink-0 ml-4">
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={settings.noiseGateEnabled}
                          onChange={(e) => updateSettings({ noiseGateEnabled: e.target.checked })}
                        />
                        <div className={`w-10 h-6 rounded-full transition-colors ${settings.noiseGateEnabled ? 'bg-primary-main' : 'bg-gray-600'}`}>
                          <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.noiseGateEnabled ? 'translate-x-4' : ''}`} />
                        </div>
                      </div>
                    </label>

                    <AnimatePresence initial={false}>
                      {settings.noiseGateEnabled && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden border-t border-border-main"
                        >
                          <div className="p-4 space-y-3">
                            {/* Canlı seviye çubuğu — eşik çizgisi üstünde */}
                            <div className="relative h-2.5 w-full rounded-full bg-black/40 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-[width] duration-75 ${micLevel >= settings.noiseGateThreshold ? 'bg-emerald-400' : 'bg-surface-subtle-strong'}`}
                                style={{ width: `${micLevel}%` }}
                              />
                              <div
                                className="absolute top-0 bottom-0 w-0.5 bg-primary-main"
                                style={{ left: `${settings.noiseGateThreshold}%` }}
                              />
                            </div>

                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={1}
                              value={settings.noiseGateThreshold}
                              onChange={(e) => updateSettings({ noiseGateThreshold: Number(e.target.value) })}
                              className="w-full h-1.5 bg-black/40 rounded-full appearance-none cursor-pointer accent-primary-main"
                            />

                            <div className="flex items-start gap-2 text-[11px] text-text-muted">
                              <Info size={13} className="mt-0.5 shrink-0" />
                              <span>
                                {permissionGranted
                                  ? <>Konuşurken çubuk <b className="text-emerald-400">yeşile</b> dönmeli, sessizken mor çizginin solunda kalmalı. Sesin kesiliyorsa eşiği azalt.</>
                                  : <>Çubuğu görmek için yukarıdan mikrofon izni ver.</>}
                              </span>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            )}

            {/* Notifications Tab */}
            {activeTab === 'notifications' && (
              <div className="space-y-4">
                <h4 className="text-sm font-semibold text-text-main pt-2">Sesler</h4>
                <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Uygulama İçi Sesler</span>
                    <span className="text-xs text-text-muted mt-1">Mesaj geldiğinde, odaya girildiğinde çalan ses efektleri.</span>
                  </div>
                  <div className="relative">
                    <input 
                      type="checkbox" 
                      className="sr-only" 
                      checked={settings.notificationSoundEnabled}
                      onChange={(e) => updateSettings({ notificationSoundEnabled: e.target.checked })}
                    />
                    <div className={`w-10 h-6 rounded-full transition-colors ${settings.notificationSoundEnabled ? 'bg-primary-main' : 'bg-gray-600'}`}>
                      <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.notificationSoundEnabled ? 'translate-x-4' : ''}`} />
                    </div>
                  </div>
                </label>

                {settings.notificationSoundEnabled && (
                  <div className="pl-4 border-l-2 border-primary-main/30 ml-2 mt-2">
                    <label className="block text-xs font-medium text-text-muted mb-2">Bildirim Sesi Melodisi</label>
                    <select 
                      value={settings.notificationTone}
                      onChange={(e) => updateSettings({ notificationTone: e.target.value })}
                      className="w-full bg-bg-base border border-border-main rounded-xl px-4 py-3 text-text-main focus:outline-none focus:border-primary-main transition-colors appearance-none"
                    >
                      <option value="default">Klasik Ding</option>
                      <option value="pop">Hafif Pop</option>
                      <option value="retro">Retro</option>
                      <option value="chime">Zil (Chime)</option>
                    </select>
                  </div>
                )}

                <h4 className="text-sm font-semibold text-text-main pt-2">Bildirimler</h4>

                <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Özel Mesaj Bildirimleri</span>
                    <span className="text-xs text-text-muted mt-1">Biri size DM attığında görsel uyarı ve kırmızı rozet göster.</span>
                  </div>
                  <div className="relative">
                    <input 
                      type="checkbox" 
                      className="sr-only" 
                      checked={settings.dmNotificationsEnabled}
                      onChange={(e) => updateSettings({ dmNotificationsEnabled: e.target.checked })}
                    />
                    <div className={`w-10 h-6 rounded-full transition-colors ${settings.dmNotificationsEnabled ? 'bg-primary-main' : 'bg-gray-600'}`}>
                      <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.dmNotificationsEnabled ? 'translate-x-4' : ''}`} />
                    </div>
                  </div>
                </label>

                <div className="p-4 rounded-xl border border-border-main bg-surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main">Masaüstü Bildirimleri (Push Notification)</span>
                    <span className="text-xs text-text-muted mt-1">Tarayıcı arkada açıkken bile mesaj bildirimlerini bilgisayara yolla.</span>
                  </div>
                  {settings.pushNotificationsEnabled ? (
                    <div className="flex items-center gap-2 text-green-400 bg-green-400/10 px-3 py-1.5 rounded-lg text-sm shrink-0 font-medium">
                      <CheckCircle2 size={16} /> Açık
                    </div>
                  ) : (
                    <button 
                      onClick={handleRequestPushPermission}
                      className="bg-primary-main hover:bg-primary-hover text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors shrink-0"
                    >
                      İzin İste
                    </button>
                  )}
                </div>

                <WebPushToggle />
              </div>
            )}

            {/* Sohbet */}
            {activeTab === 'chat' && (
              <div className="space-y-4">
                <h4 className="text-sm font-semibold text-text-main">Görünüm</h4>
                <div className="p-4 rounded-xl border border-border-main bg-surface-subtle space-y-3">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main">Yazı boyutu</span>
                    <span className="text-xs text-text-muted mt-1">Odalardaki ve özel mesajlardaki mesaj yazılarının boyutu.</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {CHAT_FONT_SIZES.map(f => (
                      <button key={f.id} onClick={() => updateSettings({ chatFontSize: f.id })} aria-pressed={settings.chatFontSize === f.id}
                        className={`px-3 py-2 rounded-lg font-medium transition-colors border ${settings.chatFontSize === f.id ? 'bg-primary-main text-white border-primary-main' : 'text-text-muted border-border-main hover:text-text-main hover:bg-surface-subtle-strong'}`}
                        style={{ fontSize: Math.min(f.px, 17) }}>
                        {f.label}
                      </button>
                    ))}
                  </div>
                  {/* Canlı örnek: ayarlar hemen burada görünür */}
                  <div className="rounded-xl bg-bg-base/70 border border-border-main p-3 msg-list space-y-3">
                    <div className="flex gap-3 items-start">
                      <div className="msg-avatar w-10 h-10 rounded-full bg-bg-surface border-2 border-primary-main flex items-center justify-center text-xl shrink-0">🙂</div>
                      <div className="min-w-0">
                        <span className="text-[12px] text-text-muted">Deniz · {formatClock(new Date(2026, 0, 1, 21, 4))}</span>
                        <div className="msg-bubble bubble-in px-5 py-3.5 rounded-2xl rounded-tl-sm text-text-main"><div className="msg-text leading-relaxed">Akşam maça geliyor musun?</div></div>
                      </div>
                    </div>
                    <div className="flex gap-3 items-start flex-row-reverse">
                      <div className="msg-avatar w-10 h-10 rounded-full bg-bg-surface border-2 border-primary-main flex items-center justify-center text-xl shrink-0">😎</div>
                      <div className="min-w-0 flex flex-col items-end">
                        <span className="text-[12px] text-text-muted">Sen · {formatClock(new Date(2026, 0, 1, 21, 5))}</span>
                        <div className="msg-bubble px-5 py-3.5 rounded-2xl rounded-tr-sm bg-primary-main text-white"><div className="msg-text leading-relaxed">Geliyorum, 9'da oradayım.</div></div>
                      </div>
                    </div>
                  </div>
                </div>
                <ToggleRow title="Sık görünüm" desc="Mesajlar arasındaki boşluk ve avatarlar küçülür, ekrana daha çok mesaj sığar."
                  checked={settings.compactMessages} onChange={v => updateSettings({ compactMessages: v })} />
                <div className="p-4 rounded-xl border border-border-main bg-surface-subtle">
                  <div className="flex flex-col mb-3">
                    <span className="font-semibold text-text-main">Saat biçimi</span>
                    <span className="text-xs text-text-muted mt-1">Mesajların yanındaki saat.</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 max-w-sm">
                    {[{ v: true, l: '24 saat (21:05)' }, { v: false, l: '12 saat (ÖS 09:05)' }].map(o => (
                      <button key={String(o.v)} onClick={() => updateSettings({ clock24h: o.v })} aria-pressed={settings.clock24h === o.v}
                        className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors border ${settings.clock24h === o.v ? 'bg-primary-main text-white border-primary-main' : 'text-text-muted border-border-main hover:text-text-main hover:bg-surface-subtle-strong'}`}>
                        {o.l}
                      </button>
                    ))}
                  </div>
                </div>

                <h4 className="text-sm font-semibold text-text-main pt-2">Yazma</h4>
                <ToggleRow title="Enter ile gönder"
                  desc={settings.enterToSend ? 'Enter gönderir, Shift+Enter alt satıra geçer.' : 'Enter alt satıra geçer, Ctrl+Enter gönderir.'}
                  checked={settings.enterToSend} onChange={v => updateSettings({ enterToSend: v })} />

                <h4 className="text-sm font-semibold text-text-main pt-2">Medya ve bağlantılar</h4>
                <ToggleRow title="Link önizlemeleri" desc="Mesajdaki YouTube, X ve site linklerinin altında başlık ve resim kartı gösterir."
                  checked={settings.linkPreviews} onChange={v => updateSettings({ linkPreviews: v })} />
                <ToggleRow title="GIF'ler kendiliğinden oynasın" desc="Kapalıyken GIF ilk karesinde durur; üstüne gelince ya da dokununca oynar."
                  checked={settings.gifAutoplay} onChange={v => updateSettings({ gifAutoplay: v })} />
              </div>
            )}

            {/* UI Tab */}
            {activeTab === 'ui' && (
              <div className="space-y-4">
                <h4 className="text-sm font-semibold text-text-main pt-2">Renkler</h4>
                <div className="p-4 rounded-xl border border-border-main bg-surface-subtle">
                  <div className="flex flex-col mb-3">
                    <span className="font-semibold text-text-main">Tema</span>
                    <span className="text-xs text-text-muted mt-1">Tema tüm arayüzü değiştirir: zemin, paneller, yazılar, butonlar, sesli odalar ve soundboard. Seçimin bu tarayıcıda kayıtlı kalır.</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {ACCENTS.map(a => {
                      const active = settings.accent === a.id;
                      return (
                        <button
                          key={a.id}
                          onClick={(e) => { if (!active) themeRipple(() => updateSettings({ accent: a.id }), e.clientX, e.clientY); }}
                          aria-pressed={active}
                          className={`group/theme relative rounded-xl overflow-hidden text-left transition-all cursor-pointer border-2 ${active ? 'border-primary-main shadow-[0_0_0_3px_rgba(var(--accent-rgb),0.25)]' : 'border-transparent hover:-translate-y-0.5'}`}
                          style={{ background: a.bg }}
                        >
                          {/* Mini önizleme: zemin, kart, buton ve ikinci renk */}
                          <div className="relative h-14 p-2 flex gap-1.5" style={{ background: `radial-gradient(ellipse 90% 80% at 0% 0%, ${a.swatch}55, transparent 70%), ${a.bg}` }}>
                            <div className="w-5 rounded-md" style={{ background: a.card }} />
                            <div className="flex-1 rounded-md p-1.5 flex flex-col justify-between" style={{ background: a.card }}>
                              <div className="h-1.5 w-3/4 rounded-full" style={{ background: 'rgba(255,255,255,0.18)' }} />
                              <div className="h-2.5 w-1/2 rounded-full" style={{ background: `linear-gradient(90deg, ${a.swatch}, ${a.swatch2})` }} />
                            </div>
                          </div>
                          <div className="px-2.5 py-2 flex items-center justify-between gap-2" style={{ background: a.card }}>
                            <span className="text-[12px] leading-tight font-semibold text-white/90 line-clamp-2 break-words">{a.label}</span>
                            {active
                              ? <CheckCircle2 size={14} className="shrink-0 text-primary-main" />
                              : <span className="shrink-0 w-3 h-3 rounded-full" style={{ background: `linear-gradient(135deg, ${a.swatch} 50%, ${a.swatch2} 50%)` }} />}
                          </div>
                        </button>
                      );
                    })}
                    {/* SM3.0: Kendi rengin — tek renkten butun palet (utils/customTheme.ts) */}
                    {(() => {
                      const active = settings.accent === 'custom';
                      return (
                        <div
                          className={`group/theme relative rounded-xl overflow-hidden text-left transition-all border-2 ${active ? 'border-primary-main shadow-[0_0_0_3px_rgba(var(--accent-rgb),0.25)]' : 'border-transparent hover:-translate-y-0.5'}`}
                          style={{ background: '#101018' }}
                        >
                          <button
                            type="button"
                            onClick={(e) => { if (!active) themeRipple(() => updateSettings({ accent: 'custom' }), e.clientX, e.clientY); }}
                            aria-pressed={active}
                            className="block w-full text-left cursor-pointer"
                          >
                            <div className="relative h-14 p-2 flex items-center justify-center"
                              style={{ background: `conic-gradient(from 180deg at 50% 120%, #f43f5e, #f59e0b, #10b981, #06b6d4, #6366f1, #d946ef, #f43f5e)` }}>
                              <span className="w-8 h-8 rounded-full border-2 border-white/80 shadow-lg" style={{ background: settings.customAccent }} />
                            </div>
                          </button>
                          <div className="px-2.5 py-2 flex items-center justify-between gap-2 bg-[#181824]">
                            <span className="text-[12px] leading-tight font-semibold text-white/90">Kendi rengin</span>
                            <label className="relative shrink-0 cursor-pointer" title="Renk seç">
                              <span className="block w-5 h-5 rounded-full border border-white/40" style={{ background: settings.customAccent }} />
                              <input
                                type="color"
                                value={settings.customAccent}
                                onChange={(e) => updateSettings({ customAccent: e.target.value, accent: 'custom' })}
                                className="absolute inset-0 opacity-0 cursor-pointer"
                                aria-label="Kendi rengini seç"
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-border-main bg-surface-subtle">
                  <div className="flex flex-col mb-3">
                    <span className="font-semibold text-text-main">Zemin</span>
                    <span className="text-xs text-text-muted mt-1">OLED siyah, zemini saf siyaha indirir; temanın renkleri butonlarda ve vurgularda kalır.</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {THEMES.map(t => (
                      <button
                        key={t.id}
                        onClick={() => updateSettings({ theme: t.id })}
                        className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer border ${
                          settings.theme === t.id
                            ? 'bg-primary-main text-white border-primary-main'
                            : 'text-text-muted border-border-main hover:text-text-main hover:bg-surface-subtle-strong'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <h4 className="text-sm font-semibold text-text-main pt-2">Sadelik ve performans</h4>
                <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Sade Mod</span>
                    <span className="text-xs text-text-muted mt-1">Notlar akışını, son aktiviteleri, haftalık rozetleri, arka plan süslerini ve animasyonları tek seferde gizler. Sohbet, ses ve odalar aynen kalır.</span>
                  </div>
                  <div className="relative">
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={settings.simpleMode}
                      onChange={(e) => updateSettings({ simpleMode: e.target.checked })}
                    />
                    <div className={`w-10 h-6 rounded-full transition-colors ${settings.simpleMode ? 'bg-primary-main' : 'bg-gray-600'}`}>
                      <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.simpleMode ? 'translate-x-4' : ''}`} />
                    </div>
                  </div>
                </label>

                <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Animasyonları Azalt (Reduced Motion)</span>
                    <span className="text-xs text-text-muted mt-1">Uygulama içindeki menü kaymaları, buton efektleri ve arka plan ışıklarını kapatarak performansı artırır.</span>
                  </div>
                  <div className="relative">
                    <input 
                      type="checkbox" 
                      className="sr-only" 
                      checked={settings.reducedMotion}
                      onChange={(e) => updateSettings({ reducedMotion: e.target.checked })}
                    />
                    <div className={`w-10 h-6 rounded-full transition-colors ${settings.reducedMotion ? 'bg-primary-main' : 'bg-gray-600'}`}>
                      <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.reducedMotion ? 'translate-x-4' : ''}`} />
                    </div>
                  </div>
                </label>

                <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Cam Efekti (Blur)</span>
                    <span className="text-xs text-text-muted mt-1">Panellerin arkasını bulanıklaştırır. Şık ama pahalı — arayüz takılıyorsa ilk bunu kapat.</span>
                  </div>
                  <div className="relative">
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={settings.glassEffect}
                      onChange={(e) => updateSettings({ glassEffect: e.target.checked })}
                    />
                    <div className={`w-10 h-6 rounded-full transition-colors ${settings.glassEffect ? 'bg-primary-main' : 'bg-gray-600'}`}>
                      <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${settings.glassEffect ? 'translate-x-4' : ''}`} />
                    </div>
                  </div>
                </label>
              </div>
            )}

            {/* Privacy Tab */}
            {activeTab === 'privacy' && (
              <div className="space-y-4">
                <h4 className="text-sm font-semibold text-text-main pt-2">Görünürlük</h4>
                <label className="flex items-center justify-between p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
                  <div className="flex flex-col">
                    <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">Son Görülmeyi Göster</span>
                    <span className="text-xs text-text-muted mt-1">Kapatırsanız, kimse son görülmenizi göremez. Fakat siz de başkalarının son görülmesini göremezsiniz.</span>
                  </div>
                  <div className="relative">
                    <input 
                      type="checkbox" 
                      className="sr-only" 
                      checked={showLastSeen !== false}
                      onChange={(e) => onUpdatePrivacy?.(e.target.checked)}
                    />
                    <div className={`w-10 h-6 rounded-full transition-colors ${showLastSeen !== false ? 'bg-primary-main' : 'bg-gray-600'}`}>
                      <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${showLastSeen !== false ? 'translate-x-4' : ''}`} />
                    </div>
                  </div>
                </label>

                <h4 className="text-sm font-semibold text-text-main pt-2">Engellemeler</h4>
                {/* Engellenen kullanıcılar */}
                <div className="p-4 rounded-xl border border-border-main bg-surface-subtle">
                  <div className="font-semibold text-text-main">Engellenen Kullanıcılar</div>
                  <div className="text-xs text-text-muted mt-1">Engellediğin kişiler sana mesaj atamaz, odalardaki mesajları gizlenir. Biz kimlik ya da yüz taraması istemiyoruz; hesabın yalnızca e-postanla korunur.</div>
                  {chatPrefs.blocked.length === 0 ? (
                    <div className="mt-3 text-xs text-text-muted/80">Kimseyi engellemedin.</div>
                  ) : (
                    <div className="mt-3 space-y-1.5">
                      {chatPrefs.blocked.map(b => (
                        <div key={b.id} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 bg-white/[0.03]">
                          <div className="w-7 h-7 rounded-full overflow-hidden bg-bg-surface flex items-center justify-center text-sm shrink-0">
                            {renderAvatar(b.avatarId || 'default')}
                          </div>
                          <span className="text-sm font-medium text-text-main truncate flex-1">{b.username}</span>
                          <button onClick={() => unblockUser(b.id)}
                            className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold text-primary-main hover:bg-primary-main/10 transition-colors cursor-pointer">
                            Engeli kaldır
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
            </>
            )}
          </div>

          {/* Masaüstü kapat düğmesi */}
          <button
            onClick={onClose}
            aria-label="Kapat"
            className="absolute top-4 right-4 p-2 text-text-muted hover:text-text-main bg-surface-subtle hover:bg-surface-subtle-strong rounded-full transition-colors hidden md:block"
          >
            <X size={20} />
          </button>
        </motion.div>
      </motion.div>
      )}
    </AnimatePresence>
  );
};

export default SettingsModal;
