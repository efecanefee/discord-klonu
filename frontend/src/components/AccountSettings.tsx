import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, MonitorSmartphone, Check, Loader2 } from 'lucide-react';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5098';

interface AccountInfo { email: string; username: string; createdAt: string }

const maskEmail = (email: string) => {
  const [name, domain] = email.split('@');
  if (!domain) return email;
  const visible = name.slice(0, Math.min(2, name.length));
  return `${visible}${'•'.repeat(Math.max(3, name.length - visible.length))}@${domain}`;
};

const authHeaders = () => ({
  'Content-Type': 'application/json',
  'Authorization': `Bearer ${localStorage.getItem('token')}`,
});

const inputCls = 'w-full bg-bg-base border border-border-main rounded-xl px-4 py-2.5 text-text-main outline-none focus:border-primary-main transition-colors text-sm';

/** Ayarlar > Hesap: e-posta, şifre değiştirme, oturumlar */
const AccountSettings: React.FC<{ isOpen: boolean; onLogout?: () => void }> = ({ isOpen, onLogout }) => {
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [showEmail, setShowEmail] = useState(false);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwDone, setPwDone] = useState(false);

  const [confirmOthers, setConfirmOthers] = useState(false);
  const [othersBusy, setOthersBusy] = useState(false);
  const [othersDone, setOthersDone] = useState(false);
  const [othersError, setOthersError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    setShowEmail(false);
    fetch(`${API_BASE_URL}/api/auth/account`, { headers: authHeaders() })
      .then(r => (r.ok ? r.json() : null))
      .then(a => { if (alive && a) setAccount(a); })
      .catch(() => {});
    return () => { alive = false; };
  }, [isOpen]);

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');
    setPwDone(false);
    if (next.length < 8) { setPwError('Yeni şifre en az 8 karakter olmalı.'); return; }
    if (next !== confirm) { setPwError('Yeni şifreler eşleşmiyor.'); return; }
    setPwBusy(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/change-password`, {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      if (!res.ok) { setPwError((await res.text()) || 'Şifre değiştirilemedi.'); return; }
      const data = await res.json();
      localStorage.setItem('token', data.token);
      setCurrent(''); setNext(''); setConfirm('');
      setPwDone(true);
    } catch {
      setPwError('Bağlantı hatası, tekrar dene.');
    } finally {
      setPwBusy(false);
    }
  };

  const logoutOthers = async () => {
    setOthersBusy(true);
    setOthersError('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/logout-others`, { method: 'POST', headers: authHeaders() });
      if (!res.ok) { setOthersError('İşlem yapılamadı, tekrar dene.'); return; }
      const data = await res.json();
      localStorage.setItem('token', data.token);
      setOthersDone(true);
      setConfirmOthers(false);
    } catch {
      setOthersError('Bağlantı hatası, tekrar dene.');
    } finally {
      setOthersBusy(false);
    }
  };

  const since = account?.createdAt ? new Date(account.createdAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : null;

  return (
    <div className="space-y-8">
      <section id="set-account-info" className="space-y-3">
        <h4 className="text-sm font-semibold text-text-main">Hesap bilgileri</h4>
        <div className="rounded-xl border border-border-main bg-surface-subtle divide-y divide-border-main">
          <div className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <div className="text-xs text-text-muted">E-posta</div>
              <div className="text-sm text-text-main truncate">{account ? (showEmail ? account.email : maskEmail(account.email)) : '…'}</div>
            </div>
            {account && (
              <button type="button" onClick={() => setShowEmail(v => !v)}
                className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] text-text-muted hover:text-text-main hover:bg-surface-subtle-strong transition-colors">
                {showEmail ? <EyeOff size={14} /> : <Eye size={14} />} {showEmail ? 'Gizle' : 'Göster'}
              </button>
            )}
          </div>
          <div className="p-4">
            <div className="text-xs text-text-muted">Kullanıcı adı</div>
            <div className="text-sm text-text-main">{account?.username ?? '…'}</div>
          </div>
          {since && (
            <div className="p-4">
              <div className="text-xs text-text-muted">Üyelik tarihi</div>
              <div className="text-sm text-text-main">{since}</div>
            </div>
          )}
        </div>
      </section>

      <section id="set-password" className="space-y-3">
        <h4 className="text-sm font-semibold text-text-main flex items-center gap-1.5"><KeyRound size={14} /> Şifre değiştir</h4>
        <form onSubmit={changePassword} className="rounded-xl border border-border-main bg-surface-subtle p-4 space-y-3">
          <div className="space-y-1">
            <label className="text-xs text-text-muted font-medium" htmlFor="pw-current">Mevcut şifre</label>
            <input id="pw-current" type={showPw ? 'text' : 'password'} autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} className={inputCls} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs text-text-muted font-medium" htmlFor="pw-new">Yeni şifre</label>
              <input id="pw-new" type={showPw ? 'text' : 'password'} autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} className={inputCls} placeholder="En az 8 karakter" />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-text-muted font-medium" htmlFor="pw-confirm">Yeni şifre (tekrar)</label>
              <input id="pw-confirm" type={showPw ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={inputCls} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-[13px] text-text-muted cursor-pointer w-fit">
            <input type="checkbox" checked={showPw} onChange={e => setShowPw(e.target.checked)} className="accent-primary-main" /> Şifreleri göster
          </label>
          {pwError && <p className="text-[13px] text-red-400">{pwError}</p>}
          {pwDone && <p className="text-[13px] text-emerald-400 flex items-center gap-1.5"><Check size={14} /> Şifren değişti. Diğer cihazlardaki oturumlar kapatıldı.</p>}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-[12px] text-text-muted">Değiştirince diğer cihazlarda yeniden giriş yapman gerekir.</span>
            <button type="submit" disabled={pwBusy || !current || !next || !confirm}
              className="px-4 py-2 rounded-lg bg-primary-main hover:bg-primary-hover text-white text-sm font-semibold transition-colors disabled:opacity-50 flex items-center gap-2">
              {pwBusy && <Loader2 size={14} className="animate-spin" />} Şifreyi değiştir
            </button>
          </div>
        </form>
      </section>

      <section id="set-sessions" className="space-y-3">
        <h4 className="text-sm font-semibold text-text-main flex items-center gap-1.5"><MonitorSmartphone size={14} /> Oturumlar</h4>
        <div className="rounded-xl border border-border-main bg-surface-subtle divide-y divide-border-main">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-col">
              <span className="font-semibold text-text-main">Diğer cihazlardan çıkış yap</span>
              <span className="text-xs text-text-muted mt-1">Telefon, başka bir tarayıcı ya da masaüstü uygulaması: bu cihaz dışındaki her yerde oturum kapanır.</span>
              {othersDone && <span className="text-[13px] text-emerald-400 mt-2 flex items-center gap-1.5"><Check size={14} /> Diğer cihazlardaki oturumlar kapatıldı.</span>}
              {othersError && <span className="text-[13px] text-red-400 mt-2">{othersError}</span>}
            </div>
            {confirmOthers ? (
              <div className="flex gap-2 shrink-0">
                <button type="button" onClick={() => setConfirmOthers(false)} disabled={othersBusy}
                  className="px-3 py-2 rounded-lg text-sm text-text-muted hover:text-text-main hover:bg-surface-subtle-strong transition-colors">Vazgeç</button>
                <button type="button" onClick={logoutOthers} disabled={othersBusy}
                  className="px-3 py-2 rounded-lg text-sm font-semibold bg-red-500/90 hover:bg-red-500 text-white transition-colors flex items-center gap-2 disabled:opacity-60">
                  {othersBusy && <Loader2 size={14} className="animate-spin" />} Evet, çıkış yap
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => { setConfirmOthers(true); setOthersDone(false); }}
                className="shrink-0 px-4 py-2 rounded-lg text-sm font-semibold border border-red-500/40 text-red-400 hover:bg-red-500/10 transition-colors">
                Çıkış yap
              </button>
            )}
          </div>
          {onLogout && (
            <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-col">
                <span className="font-semibold text-text-main">Bu cihazdan çıkış yap</span>
                <span className="text-xs text-text-muted mt-1">Diğer cihazlardaki oturumların açık kalır.</span>
              </div>
              <button type="button" onClick={onLogout}
                className="shrink-0 flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-surface-subtle-strong hover:bg-border-main text-text-main transition-colors">
                <LogOut size={15} /> Çıkış yap
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

export default AccountSettings;
