// Web uygulamasına açılan küçük köprü: window.desktopApp
// Web tarafı bunu görürse masaüstünde çalıştığını anlar.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApp', {
  isDesktop: true,
  platform: process.platform,
  version: ipcRenderer.sendSync('desktop:version'),
  /** Oyundayken de dinlenecek tuşları bildirir. Genel dinleyici çalışıyorsa true döner. */
  setShortcuts: (shortcuts) => ipcRenderer.invoke('desktop:set-shortcuts', {
    ptt: shortcuts?.ptt || '',
    mute: shortcuts?.mute || '',
  }),
  /** 'ptt-down' | 'ptt-up' | 'mute-toggle' olaylarını dinler; aboneliği bırakan fonksiyon döner. */
  onShortcut: (cb) => {
    const listener = (_e, type) => cb(type);
    ipcRenderer.on('desktop:shortcut', listener);
    return () => ipcRenderer.removeListener('desktop:shortcut', listener);
  },
  /** Pencereyi öne getirir (bildirime tıklanınca). */
  focus: () => ipcRenderer.send('desktop:focus'),
});
