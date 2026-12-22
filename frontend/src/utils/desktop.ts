// Masaüstü uygulaması (Electron) köprüsü. Uygulama masaüstünde açıldığında
// desktop/src/preload.js window.desktopApp'ı tanımlar; tarayıcıda tanımsızdır.

export type DesktopShortcutEvent = 'ptt-down' | 'ptt-up' | 'mute-toggle';

export interface DesktopBridge {
  isDesktop: true;
  platform: string;
  version: string;
  /** Oyundayken de dinlenecek tuşlar (KeyboardEvent.code). Genel dinleyici çalışıyorsa true. */
  setShortcuts: (shortcuts: { ptt?: string; mute?: string }) => Promise<boolean>;
  onShortcut: (cb: (type: DesktopShortcutEvent) => void) => () => void;
  focus: () => void;
}

declare global {
  interface Window {
    desktopApp?: DesktopBridge;
  }
}

export function getDesktopApp(): DesktopBridge | null {
  return typeof window !== 'undefined' && window.desktopApp?.isDesktop ? window.desktopApp : null;
}

export const isDesktopApp = (): boolean => getDesktopApp() !== null;

/** Masaüstü uygulamasının Windows kurulum dosyasının indirileceği sayfa */
export const DESKTOP_DOWNLOAD_URL = 'https://github.com/efecanefee/discord-klonu/releases/latest';

/** İndirme bağlantısı gösterilsin mi: masaüstü uygulamasında değil, Windows tarayıcısında */
export function canOfferDesktopDownload(): boolean {
  if (isDesktopApp() || typeof navigator === 'undefined') return false;
  return /Windows/i.test(navigator.userAgent) && !/Mobile|Android/i.test(navigator.userAgent);
}
