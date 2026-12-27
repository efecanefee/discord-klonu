import React, { useEffect, useRef, useState } from 'react';
import { useSettings } from '../contexts/SettingsContext';

const GIF = /\.gif(\?.*)?$/i;

type ChatImageProps = React.ImgHTMLAttributes<HTMLImageElement> & { src: string };

/**
 * Mesajlardaki resimler. Ayarlar > Sohbet > "GIF'ler kendiliğinden oynasın"
 * kapalıysa GIF ilk karesinde durur; üstüne gelince ya da dokununca oynar.
 * Diğer resimler olduğu gibi gösterilir.
 */
const ChatImage: React.FC<ChatImageProps> = ({ src, className, alt = '', ...rest }) => {
  const { settings } = useSettings();
  const isGif = GIF.test(src);
  const [playing, setPlaying] = useState(false);
  const [readySrc, setReadySrc] = useState<string | null>(null);
  const frameReady = readySrc === src;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const still = isGif && !settings.gifAutoplay;

  // İlk kareyi tuvale çiz. Başka alan adından gelse de çizim çalışır
  // (tuval yalnızca okunamaz olur, burada okumuyoruz). Oynatıp bırakınca tuval
  // yeniden takılır; yüklenmiş resim saklandığı için tekrar çizilir.
  const loadedRef = useRef<HTMLImageElement | null>(null);
  const draw = (c: HTMLCanvasElement | null) => {
    const img = loadedRef.current;
    if (!c || !img) return;
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')?.drawImage(img, 0, 0);
  };
  useEffect(() => {
    if (!still) return;
    const img = new Image();
    img.onload = () => {
      loadedRef.current = img;
      draw(canvasRef.current);
      setReadySrc(src);
    };
    img.src = src;
    return () => { img.onload = null; };
  }, [src, still]);
  const setCanvas = (c: HTMLCanvasElement | null) => {
    canvasRef.current = c;
    if (frameReady) draw(c);
  };

  if (!still) return <img src={src} alt={alt} className={className} {...rest} />;

  return (
    <span
      className="relative block w-fit"
      onMouseEnter={() => setPlaying(true)}
      onMouseLeave={() => setPlaying(false)}
      onClickCapture={e => {
        // Dokunmatikte ilk dokunuş oynatır; ikinci dokunuş bağlantıyı açar
        if (!playing) { e.preventDefault(); e.stopPropagation(); setPlaying(true); }
      }}
    >
      {playing ? (
        <img src={src} alt={alt} className={className} {...rest} />
      ) : (
        <>
          <canvas ref={setCanvas} role="img" aria-label={alt || 'GIF'} className={className}
            style={frameReady ? undefined : { minWidth: 120, minHeight: 80 }} />
          <span className="gif-badge">GIF</span>
        </>
      )}
    </span>
  );
};

export default ChatImage;
