import React, { useEffect } from 'react';
import { MicOff, X } from 'lucide-react';
import { dismissMicNotice, notify, useActiveMic, useMicNotice } from '../utils/micDevice';

// Sessiz mikrofon esigi: ham mikrofonda calisan bir cihaz odada sessizlik
// olsa bile hafif bir taban gurultusu uretir. Bu kadar sure boyunca neredeyse
// tam sifir gelirse cihaz bos/kopuk demektir (or. yanlis giris secili).
const SILENT_PEAK = 0.00005; // ~-86 dBFS: gurultu bastirma acikken bile sessiz bir oda bunun ustunde kalir
const SILENT_MS = 10000;
const CHECK_MS = 500;
const AUTO_HIDE_MS = 8000;

// Odadaki ham mikrofonu dinler; hic ses gelmiyorsa uyari gosterir. Kayitli
// mikrofon bulunamayip varsayilana gecilince de bilgi verir.
const MicWarning: React.FC = () => {
  const mic = useActiveMic();
  const notice = useMicNotice();

  useEffect(() => {
    const track = mic?.getAudioTracks()[0];
    if (!mic || !track) return;

    let ctx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    try {
      ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(mic);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
    } catch (e) {
      console.warn('[Mikrofon] Sessizlik kontrolu baslatilamadi:', e);
    }
    const data = new Float32Array(analyser?.fftSize ?? 0);
    let silentSince: number | null = null;
    let warned = false;

    const interval = window.setInterval(() => {
      if (track.readyState !== 'live' || warned) return;
      // Isletim sistemi/donanim mikrofonu kapattiysa track 'muted' olur
      let silent = track.muted;
      if (!silent) {
        // Context calismiyorsa olcum sifir doner; yanlis uyari vermemek icin bekle
        if (!ctx || !analyser || ctx.state !== 'running') {
          ctx?.resume().catch(() => { /* etkilesim bekleniyor */ });
          silentSince = null;
          return;
        }
        analyser.getFloatTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) {
          const v = Math.abs(data[i]);
          if (v > peak) peak = v;
        }
        silent = peak < SILENT_PEAK;
      }
      const now = Date.now();
      if (!silent) { silentSince = null; return; }
      if (silentSince === null) silentSince = now;
      if (now - silentSince >= SILENT_MS) {
        warned = true;
        notify('silent');
      }
    }, CHECK_MS);

    return () => {
      clearInterval(interval);
      ctx?.close().catch(() => { /* zaten kapali */ });
    };
  }, [mic]);

  // Varsayilana gecis bilgisi kendiliginden kaybolur; sessiz uyarisi kapatilana kadar kalir
  useEffect(() => {
    if (notice?.kind !== 'fallback') return;
    const t = setTimeout(dismissMicNotice, AUTO_HIDE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  if (!notice) return null;

  const text = notice.kind === 'fallback'
    ? 'Seçtiğin mikrofon bulunamadı, varsayılan mikrofon kullanılıyor.'
    : 'Mikrofonundan hiç ses gelmiyor. Ayarlar > Ses bölümünden doğru mikrofonu seçip "Kendini Dinle" ile dene.';

  return (
    <div
      role="alert"
      className="fixed top-16 left-1/2 -translate-x-1/2 z-[110] flex items-center gap-2.5 px-4 py-2.5 rounded-2xl border shadow-2xl max-w-[calc(100vw-32px)]"
      style={{ background: 'var(--glass-solid-bg)', borderColor: 'rgba(245,158,11,0.55)' }}
    >
      <MicOff className="w-4 h-4 shrink-0 text-amber-400" />
      <span className="text-[13px] font-medium" style={{ color: 'var(--color-text-main)' }}>{text}</span>
      <button
        type="button"
        onClick={dismissMicNotice}
        aria-label="Kapat"
        className="ml-1 p-1 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-subtle-strong transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export default MicWarning;
