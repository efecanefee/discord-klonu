import React from 'react';

/** Ayarlardaki aç/kapa satırı: başlık, açıklama, sağda anahtar */
const ToggleRow: React.FC<{ title: string; desc?: string; checked: boolean; onChange: (v: boolean) => void }> = ({ title, desc, checked, onChange }) => (
  <label className="flex items-center justify-between gap-4 p-4 rounded-xl border border-border-main bg-surface-subtle hover:bg-surface-subtle-strong transition-colors cursor-pointer group">
    <div className="flex flex-col min-w-0">
      <span className="font-semibold text-text-main group-hover:text-primary-main transition-colors">{title}</span>
      {desc && <span className="text-xs text-text-muted mt-1">{desc}</span>}
    </div>
    <div className="relative shrink-0">
      <input type="checkbox" role="switch" className="sr-only" checked={checked} onChange={e => onChange(e.target.checked)} />
      <div className={`w-10 h-6 rounded-full transition-colors ${checked ? 'bg-primary-main' : 'bg-gray-600'}`}>
        <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : ''}`} />
      </div>
    </div>
  </label>
);

export default ToggleRow;
