import { memo } from 'react';

// SM3.0: konusma aurasi. Konusan kisinin avatarinin etrafinda donen renkli
// bir halka ve duzensiz nefes alan bir parilti. Yalnizca gorsel: mevcut
// "konusuyor" bilgisini okur, ses sistemine hicbir sey eklemez.
// Ebeveyn `relative` olmali; aura onun kenarlarina oturur.
const SpeakingAura = memo(function SpeakingAura({ active, radius = '9999px' }: { active: boolean; radius?: string }) {
  return (
    <span className={`speaking-aura ${active ? 'is-active' : ''}`} style={{ borderRadius: radius }} aria-hidden>
      <span className="speaking-aura-glow" />
      <span className="speaking-aura-ring" />
    </span>
  );
});

export default SpeakingAura;
