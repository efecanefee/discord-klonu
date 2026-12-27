import type { SettingsTab } from '../components/SettingsModal';

export interface SettingsEntry {
  tab: SettingsTab;
  /** Sonuçta görünen ad */
  title: string;
  /** Ekranda aranacak başlık metni (title'dan farklıysa) */
  focus?: string;
  hint?: string;
  /** Arama için ek kelimeler */
  keywords?: string;
}

// Ayarlar araması. Yeni bir ayar eklerken buraya da bir satır ekle;
// "focus" ekrandaki başlık metniyle birebir aynı olmalı ki kaydırma bulsun.
export const SETTINGS_INDEX: SettingsEntry[] = [
  { tab: 'account', title: 'Hesap bilgileri', hint: 'E-posta, kullanıcı adı, üyelik tarihi', keywords: 'eposta mail email' },
  { tab: 'account', title: 'Şifre değiştir', keywords: 'parola sifre password' },
  { tab: 'account', title: 'Diğer cihazlardan çıkış yap', hint: 'Oturumlar', keywords: 'oturum cikis logout telefon' },
  { tab: 'account', title: 'Bu cihazdan çıkış yap', keywords: 'oturum cikis logout' },

  { tab: 'profile', title: 'Kimlik', hint: 'Ad, soyad, kullanıcı adı, hakkımda', keywords: 'isim biyografi bio' },
  { tab: 'profile', title: 'Avatar', hint: 'Hazır avatar ya da fotoğraf', keywords: 'profil fotografi resim' },
  { tab: 'profile', title: 'Banner ve renkler', hint: 'Banner resmi/GIF, banner ve vurgu rengi', keywords: 'kapak arka plan gif renk' },

  { tab: 'audio', title: 'Mikrofon ve hoparlör', focus: 'Cihazlar', hint: 'Giriş ve çıkış cihazı', keywords: 'kulaklik ses cihazi' },
  { tab: 'audio', title: 'Mikrofon testi', hint: 'Kendini dinle', keywords: 'test dinle' },
  { tab: 'audio', title: 'Bas konuş', focus: 'Bas Konuş (Push to Talk)', keywords: 'push to talk ptt tus' },
  { tab: 'audio', title: 'Mikrofon aç/kapat kısayolu', focus: 'Mikrofon Aç/Kapat Kısayolu', keywords: 'sustur mute kisayol tus' },
  { tab: 'audio', title: 'Yankı ve gürültü filtresi', focus: 'Yankı ve Gürültü Filtresi', keywords: 'eko yanki gurultu' },
  { tab: 'audio', title: 'Gürültü kapısı', focus: 'Giriş Hassasiyeti (Gürültü Kapısı)', hint: 'Giriş hassasiyeti', keywords: 'esik hassasiyet klavye' },

  { tab: 'notifications', title: 'Uygulama içi sesler', focus: 'Uygulama İçi Sesler', hint: 'Bildirim melodisi', keywords: 'ses melodi zil' },
  { tab: 'notifications', title: 'Özel mesaj bildirimleri', focus: 'Özel Mesaj Bildirimleri', keywords: 'dm rozet' },
  { tab: 'notifications', title: 'Masaüstü bildirimleri', focus: 'Masaüstü Bildirimleri (Push Notification)', keywords: 'push bildirim' },

  { tab: 'chat', title: 'Yazı boyutu', keywords: 'font buyuk kucuk yazi' },
  { tab: 'chat', title: 'Sık görünüm', hint: 'Kompakt mesaj listesi', keywords: 'kompakt sik dar' },
  { tab: 'chat', title: 'Saat biçimi', hint: '24 saat / 12 saat', keywords: 'saat zaman' },
  { tab: 'chat', title: 'Enter ile gönder', hint: 'Shift+Enter, Ctrl+Enter', keywords: 'enter satir gonder' },
  { tab: 'chat', title: 'Link önizlemeleri', keywords: 'baglanti link youtube onizleme' },
  { tab: 'chat', title: "GIF'ler kendiliğinden oynasın", hint: 'GIF otomatik oynatma', keywords: 'gif animasyon oynat' },

  { tab: 'ui', title: 'Tema', hint: 'Renk teması, kendi rengin', keywords: 'renk tema gece mavisi' },
  { tab: 'ui', title: 'Zemin', hint: 'OLED siyah', keywords: 'oled siyah karanlik' },
  { tab: 'ui', title: 'Sade mod', focus: 'Sade Mod', keywords: 'sade gizle' },
  { tab: 'ui', title: 'Animasyonları azalt', focus: 'Animasyonları Azalt (Reduced Motion)', keywords: 'animasyon hareket performans' },
  { tab: 'ui', title: 'Cam efekti', focus: 'Cam Efekti (Blur)', keywords: 'blur bulanik performans' },

  { tab: 'privacy', title: 'Son görülme', focus: 'Son Görülmeyi Göster', keywords: 'cevrimici gorulme' },
  { tab: 'privacy', title: 'Engellenen kullanıcılar', focus: 'Engellenen Kullanıcılar', keywords: 'engel blok' },
];

// Türkçe harfleri sadeleştir: "şifre" ile "sifre" aynı sonucu versin
const fold = (s: string) =>
  s.toLocaleLowerCase('tr-TR')
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/i̇/g, 'i')
    .replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u');

export function searchSettings(query: string): SettingsEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return SETTINGS_INDEX.filter(e => {
    const hay = fold(`${e.title} ${e.hint ?? ''} ${e.keywords ?? ''}`);
    return words.every(w => hay.includes(w));
  });
}
