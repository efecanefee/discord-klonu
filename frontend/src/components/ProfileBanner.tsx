import React from 'react';
import { bannerBackground } from '../utils/userProfile';

/**
 * Profil kartının üst şeridi: yüklenen resim/GIF varsa o, yoksa banner rengi
 * (o da yoksa temanın vurgu rengi). Resim yüklenemezse renk görünür kalır.
 */
const ProfileBanner: React.FC<{ color?: string | null; url?: string | null; className?: string }> = ({ color, url, className = 'h-14' }) => (
  <div className={`relative overflow-hidden transition-[background] duration-500 ${className}`} style={{ background: bannerBackground(color) }}>
    {url && (
      <img src={url} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover"
        onError={e => { e.currentTarget.style.display = 'none'; }} />
    )}
  </div>
);

export default ProfileBanner;
