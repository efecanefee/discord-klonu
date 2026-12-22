import { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import ChatRoom from './components/ChatRoom';
import TextChatRoom from './components/TextChatRoom';
import DMChatRoom from './components/DMChatRoom';
import { useUnreadCounts } from './hooks/useUnreadCounts';
import MiniDock from './components/MiniDock';
import ProfileModal, { type ProfileSaveData } from './components/ProfileModal';
import CreateRoomModal from './components/CreateRoomModal';
import MyServersPanel from './components/MyServersPanel';
import NewMessageModal, { type UserData as ModalUserData } from './components/NewMessageModal';
import SettingsModal from './components/SettingsModal';
import StatusMenu from './components/StatusMenu';
import { useSettings } from './contexts/SettingsContext';
import { renderAvatar } from './constants/avatars';
import { playNotificationSound } from './utils/sound';
import SavedMessagesButton from './components/SavedMessagesButton';
import { loadChatPrefs, resetChatPrefs, useChatPrefs, isMuted, dmMuteKey, getChatPrefs } from './utils/chatPrefs';
import { voiceControls, useVoiceControls } from './utils/voiceControls';
import { notify } from './utils/browserNotifications';
import { resyncWebPush, disableWebPush } from './utils/webPush';
import { onUpdateReady, applyUpdate } from './utils/swUpdate';
import ConnectionStatusBanner from './components/ConnectionStatusBanner';
import MicWarning from './components/MicWarning';
import { Lock, Mail, MessageSquare, Plus, User, X, Sparkles, Github, Linkedin, Instagram, ChevronDown, Mic, MicOff, Clapperboard, Zap, Server, MonitorUp, Headphones, HeadphoneOff, Settings, Search, Trash2, AlertTriangle, Eye, EyeOff, Pin, BellOff } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { spring, modalMotion, overlayMotion, staggerParent, staggerItem } from './utils/motion';
import signalrService from './services/signalrService';
import RoomCard from './components/RoomCard';
import ClockPanel from './components/ClockPanel';
import ActivityFeed from './components/ActivityFeed';
import NotesFeed from './components/NotesFeed';
import VoiceConnectedPill from './components/VoiceConnectedPill';
import MobileBottomNav from './components/MobileBottomNav';
import FloatingOrbs from './components/FloatingOrbs';
import ShaderBackground from './components/ShaderBackground';
import Tifanny from './components/Tifanny';
import { withViewTransition, morphInto } from './utils/viewTransition';

// Baslik harf harf yalnizca ilk goruntulemede animasyonlanir. memo: App'in her
// render'inda 15 motion.span'in yeniden olusturulmasini engeller.
const AnimatedTitle = memo(function AnimatedTitle() {
  return (
    <h1 className="font-display text-[24px] sm:text-[26px] md:text-[clamp(18px,2.5vw,30px)] font-[800] whitespace-nowrap text-white mb-2 tracking-tight flex justify-center text-shine"
      style={{ textShadow: '0 0 40px rgba(var(--accent-rgb),0.35)' }}>
      {'SandalyeciMetin'.split('').map((char, index) => (
        <motion.span
          key={index}
          initial={{ opacity: 0, y: 18, rotateX: -70, filter: 'blur(6px)' }}
          animate={{ opacity: 1, y: 0, rotateX: 0, filter: 'blur(0px)' }}
          transition={{ ...spring.bouncy, delay: 0.15 + index * 0.035 }}
          style={{ display: 'inline-block', transformOrigin: '50% 100%' }}
        >
          {char === ' ' ? ' ' : char}
        </motion.span>
      ))}
    </h1>
  );
});

// Resmi Google "G" logosu (4 renkli). Google ile giriş butonu için.
const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

// Kaba sifre gucu gostergesi. Amac kullaniciya yon vermek — gercek zorunluluk
// backend'de olmali, buradaki skor yalnizca gorsel geri bildirim.
const PASSWORD_LEVELS = [
  { label: 'Çok zayıf', color: '#ef4444' },
  { label: 'Zayıf', color: '#f59e0b' },
  { label: 'Orta', color: '#eab308' },
  { label: 'İyi', color: '#22c55e' },
  { label: 'Güçlü', color: '#10b981' },
];

function passwordScore(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return Math.min(score, PASSWORD_LEVELS.length);
}

function App() {
  const [authState, setAuthState] = useState<'login' | 'register' | 'rooms' | 'forgot' | 'reset'>('login');
  const [successMsg, setSuccessMsg] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetUserId, setResetUserId] = useState('');
  const [inRoom, setInRoom] = useState(false);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [avatarId, setAvatarId] = useState('default');
  const [myCustomStatus, setMyCustomStatus] = useState('online');
  const [myCustomStatusMessage, setMyCustomStatusMessage] = useState('');
  const [myShowLastSeen, setMyShowLastSeen] = useState(true);
  const [userId, setUserId] = useState(localStorage.getItem('userId') || '');
  // Oda/kanal okunmamış rozetleri (yalnızca giriş yapılmışken)
  const unread = useUnreadCounts(!!userId);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  // Varsayilan kapali: lobi ilk boyamada DM listesini render etmesin.
  const [isDMOpen, setIsDMOpen] = useState(false);
  const { micBlocked: isMicMuted, deafened: isDeafened } = useVoiceControls();
  const [isCreateRoomModalOpen, setIsCreateRoomModalOpen] = useState(false);
  const [isNewMessageModalOpen, setIsNewMessageModalOpen] = useState(false);
  const [isStatusMenuOpen, setIsStatusMenuOpen] = useState(false);
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const [roomId, setRoomId] = useState('');
  const [inDMRoom, setInDMRoom] = useState(false);
  const [activeDMs, setActiveDMs] = useState<ModalUserData[]>([]);
  const [activeDMUser, setActiveDMUser] = useState<ModalUserData | null>(null);
  // Oda içindeyken odadan çıkmadan açılan DM overlay'i
  const [roomDMUser, setRoomDMUser] = useState<ModalUserData | null>(null);
  const [onlineUserList, setOnlineUserList] = useState<string[]>([]);
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [globalActiveUsers, setGlobalActiveUsers] = useState(0);
  const [focused, setFocused] = useState<'username' | 'email' | 'password' | 'passwordConfirm' | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const { settings } = useSettings();
  const chatPrefs = useChatPrefs();
  // DM listesi: engellediklerim gizli, sabitlenenler en üstte (sabitleme sırasıyla)
  const sortedDMs = useMemo(() => {
    const visible = activeDMs.filter(u => !chatPrefs.blocked.some(b => b.id === u.id));
    const pinned = chatPrefs.pinnedDms
      .map(id => visible.find(u => u.id === id))
      .filter((u): u is ModalUserData => !!u);
    return [...pinned, ...visible.filter(u => !chatPrefs.pinnedDms.includes(u.id))];
  }, [activeDMs, chatPrefs.blocked, chatPrefs.pinnedDms]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // SM3.0: istek 1.8 sn'yi gecerse "sunucu uyaniyor" bilgisini goster
  const [slowWake, setSlowWake] = useState(false);
  useEffect(() => {
    if (!isLoading) { setSlowWake(false); return; }
    const t = window.setTimeout(() => setSlowWake(true), 1800);
    return () => clearTimeout(t);
  }, [isLoading]);
  const [isMainLogoFlipped, setIsMainLogoFlipped] = useState(false);
  // Sunucularim paneli: varsayilan kapali — istek uzerine acilir, listesi de
  // ancak o zaman yuklenir (lobide gereksiz fetch ve render maliyeti yok).
  const [isServersOpen, setIsServersOpen] = useState(false);
  // Odadan her dönüşte artar → "Sunucularım" listesi yeniden çekilir
  // (üyelik katılma/çıkma ile değişmiş olabilir; rooms.length bunu yakalamaz).
  const [serverListVersion, setServerListVersion] = useState(0);
  // PWA: yeni sürüm indirildi, uygulanmayı bekliyor
  const [swUpdateReady, setSwUpdateReady] = useState(false);

  const handleUpdatePrivacy = async (showLastSeen: boolean) => {
    setMyShowLastSeen(showLastSeen);
    try {
      const token = localStorage.getItem('token');
      if (token) {
        await fetch(`${API_BASE_URL}/api/users/privacy`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ showLastSeen })
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Dinamik oda listesi
  type RoomData = {
    id: number;
    name: string;
    type: string;
    description?: string;
    createdBy: string;
    createdAt: string;
    isPrivate?: boolean;
    roomCode?: string;
  };
  const defaultRooms: RoomData[] = [
    { id: -1, name: 'Ana Salon', type: 'text', description: 'Sohbet Odası', createdBy: 'system', createdAt: new Date().toISOString() },
    { id: -2, name: 'Müzik Odası', type: 'text', description: 'Dinleme Odası', createdBy: 'system', createdAt: new Date().toISOString() }
  ];

  const [rooms, setRooms] = useState<RoomData[]>(defaultRooms);
  const [activeRoom, setActiveRoom] = useState<RoomData | null>(null);
  // Oda sayfası (0: Ana Odalar, 1: Topluluk Odaları) — spring slayt geçişi
  const [roomPage, setRoomPage] = useState(0);

  const roomPagerRef = useRef<HTMLDivElement>(null); // slayt genişliği ölçümü (swipe eşiği)
  // Topluluk odası arama
  const [roomSearchQuery, setRoomSearchQuery] = useState('');
  const [roomSearchResults, setRoomSearchResults] = useState<RoomData[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  // Oda silme onay diyalogu
  const [deleteConfirmRoom, setDeleteConfirmRoom] = useState<RoomData | null>(null);
  const [isDeletingRoom, setIsDeletingRoom] = useState(false);

  // Oda karti kendi bileseninde (RoomCard): hover gorselleri CSS'te, odadaki
  // kullanici listesi kartin kendi state'inde — App bu yuzden hover'da
  // yeniden render OLMAZ.
  const renderRoomCard = (room: RoomData, opts?: { showMeta?: boolean }) => (
    <RoomCard
      key={room.id}
      room={room}
      isOwner={room.createdBy === username && room.id > 0}
      showMeta={opts?.showMeta ?? false}
      apiBaseUrl={API_BASE_URL}
      onJoin={() => handleJoinRoom(room)}
      onDelete={() => setDeleteConfirmRoom(room)}
      unreadCount={unread.byRoom[room.id] ?? 0}
    />
  );

  // Odaları API'den çek
  const fetchRooms = useCallback(async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE_URL}/api/rooms`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.status === 401) {
        handleLogout();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setRooms(() => {
          const merged = [...defaultRooms];
          data.forEach((room: RoomData) => {
            if (!merged.some(r => r.name === room.name)) {
              merged.push(room);
            }
          });
          return merged;
        });
      }
    } catch (err) {
      console.error('Odalar yüklenemedi:', err);
    }
  }, []);

  const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5098';

  useEffect(() => {
    // Check URL parameters for email verification or password reset
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const tokenParam = params.get('token');
    const userIdParam = params.get('userId');

    if (action === 'verify' && tokenParam && userIdParam) {
      setIsLoading(true);
      fetch(`${API_BASE_URL}/api/auth/verify-email?userId=${userIdParam}&token=${tokenParam}`)
        .then(async res => {
          if (res.ok) {
             const data = await res.json();
             setSuccessMsg(data.message || 'E-posta doğrulandı! Giriş yapabilirsiniz.');
          } else {
             const text = await res.text();
             setErrorMsg(text || 'Doğrulama başarısız.');
          }
        })
        .catch(() => setErrorMsg('Bağlantı hatası.'))
        .finally(() => setIsLoading(false));
      
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (action === 'reset' && tokenParam && userIdParam) {
      setResetToken(tokenParam);
      setResetUserId(userIdParam);
      setAuthState('reset');
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    // Davet linki (?invite=KOD) — login gerektirdiği için kodu beklet,
    // oturum hazır olunca aşağıdaki pendingInvite effect'i işler.
    const inviteParam = params.get('invite');
    if (inviteParam) {
      sessionStorage.setItem('pendingInvite', inviteParam.trim().toUpperCase());
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    // Check if token exists on load
    const token = localStorage.getItem('token');
    const savedUserId = localStorage.getItem('userId');
    const savedUsername = localStorage.getItem('username');
    const savedFirstName = localStorage.getItem('firstName') || '';
    const savedLastName = localStorage.getItem('lastName') || '';
    const savedAvatarId = localStorage.getItem('avatarId') || 'default';
    // Onceki oturum "offline" birakmis olabilir; oturum acikken kendimizi cevrim ici goster.
    const rawSavedStatus = localStorage.getItem('customStatus') || 'online';
    const savedStatus = rawSavedStatus === 'offline' ? 'online' : rawSavedStatus;
    const savedStatusMsg = localStorage.getItem('customStatusMessage') || '';
    const savedShowLastSeen = localStorage.getItem('showLastSeen') !== 'false'; // default true

    if (token && savedUsername && savedUserId) {
      setUserId(savedUserId);
      setUsername(savedUsername);
      setFirstName(savedFirstName);
      setLastName(savedLastName);
      setAvatarId(savedAvatarId);
      setMyCustomStatus(savedStatus);
      setMyCustomStatusMessage(savedStatusMsg);
      setMyShowLastSeen(savedShowLastSeen);
      setAuthState('rooms');
      connectSignalR();
      resyncWebPush();
    }
  }, []);

  const connectSignalR = () => {
    signalrService.startConnection();
    const handleCountUpdate = (count: number) => setGlobalActiveUsers(count);
    signalrService.onActiveUserCountUpdated(handleCountUpdate);

    // Yeni oda oluşturulduğunda dinle
    const handleRoomCreated = (room: RoomData) => {
      // Gizli odaları listeye ekleme (sadece kod ile bulunur)
      if (room.isPrivate) return;
      setRooms(prev => {
        // Zaten listede varsa ekleme
        if (prev.some(r => r.id === room.id)) return prev;
        return [...prev, room];
      });
    };
    signalrService.onRoomCreated(handleRoomCreated);

    // Oda silindiğinde dinle
    const handleRoomDeleted = (deletedRoomId: number) => {
      setRooms(prev => prev.filter(r => r.id !== deletedRoomId));
      setRoomSearchResults(prev => prev ? prev.filter(r => r.id !== deletedRoomId) : prev);
      // Silinen odadaysak dışarı çık
      setActiveRoom(prev => {
        if (prev && prev.id === deletedRoomId) {
          setInRoom(false);
          setRoomId('');
          return null;
        }
        return prev;
      });
    };
    signalrService.onRoomDeleted(handleRoomDeleted);

    // Oda güncellendiğinde (açıklama) dinle
    const handleRoomUpdated = (data: { id: number; description?: string }) => {
      setRooms(prev => prev.map(r => r.id === data.id ? { ...r, description: data.description } : r));
      setRoomSearchResults(prev => prev ? prev.map(r => r.id === data.id ? { ...r, description: data.description } : r) : prev);
      setActiveRoom(prev => prev && prev.id === data.id ? { ...prev, description: data.description } : prev);
    };
    signalrService.onRoomUpdated(handleRoomUpdated);
  };

  useEffect(() => {
    if (!userId) return;

    const handleReceiveDM = (dm: any) => {
      const isOutgoing = dm.senderId === userId;
      const contactId = isOutgoing ? dm.receiverId : dm.senderId;

      if (!isOutgoing) {
        // Eğer o an o kullanıcının sohbetindeysek (tam DM veya oda içi overlay) bildirim yapma
        let isCurrentlyFocused = false;
        setActiveDMUser(prev => {
          if (inDMRoom && prev?.id === contactId) isCurrentlyFocused = true;
          return prev;
        });
        if (roomDMUser?.id === contactId) isCurrentlyFocused = true;

        // Susturulan DM: okunmamış sayısı artar ama ses/bildirim yok
        const dmMuted = isMuted(dmMuteKey(contactId), getChatPrefs());
        if (!isCurrentlyFocused) {
          if (!dmMuted) playNotificationSound();
          setUnreadCounts(prev => ({
            ...prev,
            [contactId]: (prev[contactId] || 0) + 1
          }));
          // Tarayıcı bildirimi (sekme gizliyken; ayara saygılı)
          if (settings.dmNotificationsEnabled && !dmMuted) {
            const senderName = dm.senderUsername || dm.SenderUsername || 'Yeni mesaj';
            notify(`${senderName} (DM)`, dm.content || dm.Content || 'Yeni özel mesaj', { tag: `dm-${contactId}` });
          }
        }
      }

      // Mesajlaşılan kişiyi her zaman en üste al (WhatsApp tarzı)
      setActiveDMs(prev => {
        const existingIndex = prev.findIndex(u => u.id === contactId);
        
        if (existingIndex !== -1) {
          if (existingIndex === 0) return prev; // Zaten en üstteyse değiştirme
          const contact = prev[existingIndex];
          return [contact, ...prev.filter((_, i) => i !== existingIndex)];
        } else if (!isOutgoing) {
          // Yeni kişiyse ve mesaj geldiyse başa ekle
          return [{
            id: dm.senderId,
            username: dm.senderUsername || dm.SenderUsername || 'Bilinmeyen Kullanıcı',
            firstName: '',
            lastName: '',
            avatarId: dm.senderAvatarId || dm.SenderAvatarId || 'default',
            customStatus: dm.senderCustomStatus || dm.SenderCustomStatus || 'online',
            customStatusMessage: dm.senderCustomStatusMessage || dm.SenderCustomStatusMessage,
            lastSeen: new Date().toISOString()
          }, ...prev];
        }
        return prev;
      });
    };

    const handleUserStatusChanged = (data: { userId: string, status: string, message?: string,  lastSeen?: string; }) => {
      const { userId: id, status, message, lastSeen } = data;
      if (id === userId) {
        // Hub gorunmez kullaniciyi herkese (kendine de) "offline" yayinlar; yereldeki
        // "invisible" secimini ezme. Reconnect sirasindaki "offline" olaylarini da yok say.
        setMyCustomStatus(prev => {
          if (prev === 'invisible' || status === 'offline') return prev;
          localStorage.setItem('customStatus', status);
          return status;
        });
      }
      setActiveDMs(prev => prev.map(u => u.id === id ? { ...u, customStatus: status, customStatusMessage: message, lastSeen } : u));
      setActiveDMUser(prev => prev?.id === id ? { ...prev, customStatus: status, customStatusMessage: message, lastSeen } : prev);
    };

    signalrService.onReceiveDirectMessage(handleReceiveDM);
    signalrService.onUserStatusChanged(handleUserStatusChanged);

    return () => {
      signalrService.offReceiveDirectMessage(handleReceiveDM);
      signalrService.offUserStatusChanged(handleUserStatusChanged);
    };
  }, [userId, inDMRoom, roomDMUser, settings.dmNotificationsEnabled]);

  const fetchRecentDMs = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/directmessages/recent`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.status === 401) {
        handleLogout();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setActiveDMs(data);
      }
    } catch (e) {
      console.error('Son konuşulanlar yüklenemedi:', e);
    }
  }, [API_BASE_URL]);

  useEffect(() => {
    if (authState === 'rooms') {
      fetch(`${API_BASE_URL}/api/stats/active-users`)
        .then(res => res.json())
        .then(data => setGlobalActiveUsers(data.count))
        .catch(console.error);
      
      fetchRooms();
      fetchRecentDMs();
      loadChatPrefs();
    }
  }, [authState, fetchRooms, fetchRecentDMs]);

  // Google ile giriş — ALTYAPI İSKELETİ (buton şimdilik pasif).
  // Aktifleştirme planı:
  //  1) Google Cloud Console'da OAuth Client ID al (authorized origins: prod + localhost).
  //  2) Google Identity Services script'iyle ID token al.
  //  3) POST /api/auth/google'a gönder (backend stub hazır: AuthController.GoogleLogin).
  //  4) Dönen JWT ile handleLogin'in başarı akışına (token/localStorage/connectSignalR) bağlan.
  const handleGoogleLogin = () => {
    // Pasif — buton disabled; Client ID hazır olunca yukarıdaki akış buraya gelecek.
  };

  const handleLogin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email || !password) {
      setErrorMsg('Tüm alanları doldurun');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      if (res.ok) {
        const data = await res.json();
        localStorage.setItem('token', data.token);
        localStorage.setItem('userId', data.userId);
        localStorage.setItem('username', data.username);
        localStorage.setItem('firstName', data.firstName || '');
        localStorage.setItem('lastName', data.lastName || '');
        localStorage.setItem('avatarId', data.avatarId || 'default');
        localStorage.setItem('customStatus', data.customStatus || 'online');
        localStorage.setItem('customStatusMessage', data.customStatusMessage || '');
        localStorage.setItem('showLastSeen', data.showLastSeen === false ? 'false' : 'true');
        
        setUserId(data.userId);
        setUsername(data.username);
        setFirstName(data.firstName || '');
        setLastName(data.lastName || '');
        setAvatarId(data.avatarId || 'default');
        setMyCustomStatus(data.customStatus || 'online');
        setMyCustomStatusMessage(data.customStatusMessage || '');
        setMyShowLastSeen(data.showLastSeen !== false);
        // SM3.0: giris ekrani lobiye yumusak bir gecisle doner
        withViewTransition(() => setAuthState('rooms'));
        connectSignalR();
        resyncWebPush();
      } else {
        const errText = await res.text();
        setErrorMsg(errText || 'Giriş başarısız, e-posta veya şifre hatalı.');
      }
    } catch {
      setErrorMsg('Bağlantı hatası.');
    }
    setIsLoading(false);
  };

  const handleRegister = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!username || !email || !password) {
      setErrorMsg('Tüm alanları doldurun');
      return;
    }
    // Tek alanla yazim hatasi fark edilmiyordu: hesap olusuyor ama kullanici
    // bir daha giremiyordu.
    if (password !== passwordConfirm) {
      setErrorMsg('Şifreler eşleşmiyor');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, email, password })
      });
      if (res.ok) {
        const data = await res.json();
        setAuthState('login');
        setPasswordConfirm('');
        setShowPassword(false);
        setSuccessMsg(data.message || 'Kayıt başarılı. Lütfen e-posta adresinize gönderilen link ile hesabınızı doğrulayın.');
      } else {
        const text = await res.text();
        setErrorMsg(text || 'Kayıt başarısız.');
      }
    } catch {
      setErrorMsg('Bağlantı hatası.');
    }
    setIsLoading(false);
  };

  const handleForgotPassword = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email) {
      setErrorMsg('Lütfen e-posta adresinizi girin.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      if (res.ok) {
        const data = await res.json();
        setSuccessMsg(data.message || 'Şifre sıfırlama bağlantısı gönderildi.');
      } else {
        const text = await res.text();
        setErrorMsg(text || 'İşlem başarısız.');
      }
    } catch {
      setErrorMsg('Bağlantı hatası.');
    }
    setIsLoading(false);
  };

  const handleResetPassword = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!password) {
      setErrorMsg('Lütfen yeni şifrenizi girin.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: resetUserId, token: resetToken, newPassword: password })
      });
      if (res.ok) {
        const data = await res.json();
        setSuccessMsg(data.message || 'Şifreniz güncellendi. Giriş yapabilirsiniz.');
        setAuthState('login');
        setPassword('');
      } else {
        const text = await res.text();
        setErrorMsg(text || 'Sıfırlama başarısız.');
      }
    } catch {
      setErrorMsg('Bağlantı hatası.');
    }
    setIsLoading(false);
  };

  const handleUpdateStatus = async (status: string, message: string = '') => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE_URL}/api/users/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ customStatus: status, customStatusMessage: message })
      });
      if (res.ok) {
        setMyCustomStatus(status);
        setMyCustomStatusMessage(message);
        localStorage.setItem('customStatus', status);
        localStorage.setItem('customStatusMessage', message);
      }
    } catch (err) {
      console.error('Durum güncellenirken hata oluştu:', err);
    }
  };

  const handleLogout = async () => {
    // Paylaşılan cihazda eski hesaba push gelmesin (token silinmeden önce)
    await disableWebPush().catch(() => { });
    localStorage.removeItem('token');
    resetChatPrefs();
    localStorage.removeItem('username');
    localStorage.removeItem('firstName');
    localStorage.removeItem('lastName');
    localStorage.removeItem('avatarId');
    setUsername('');
    setFirstName('');
    setLastName('');
    setAvatarId('default');
    setEmail('');
    setPassword('');
    setAuthState('login');
    // It's good practice to stop connection if exists, but refreshing is safer
    window.location.reload();
  };

  const handleJoinRoom = (room: RoomData) => {
    // Arkaplanda süren sesli oturum varken aynı odaya girmek sadece görünümü
    // geri açar (yeniden bağlanma yok). Farklı odaya geçişte eski oturum
    // key değişimiyle temiz kapanır — kullanıcıya sor.
    if (activeRoom && !inRoom) {
      if (activeRoom.id === room.id) {
        setInRoom(true);
        return;
      }
      const wasVoice = activeRoom.id < 0 || activeRoom.name === 'Ana Salon' || activeRoom.name === 'Müzik Odası' || activeRoom.type === 'voice';
      if (wasVoice && !window.confirm(`"${activeRoom.name}" sesli sohbetinden ayrılıp "${room.name}" odasına geçilsin mi?`)) {
        return;
      }
    }
    // SM3.0: tiklanan oda karti buyuyerek oda ekranina donusur
    morphInto(
      document.querySelector(`[data-room-card="${room.id}"]`),
      '[data-room-screen]',
      () => { setActiveRoom(room); setRoomId(room.name); setInRoom(true); },
    );
  };

  const handleCreateRoom = async (data: { name: string; description?: string; isPrivate: boolean }) => {
    const token = localStorage.getItem('token');
    const res = await fetch(`${API_BASE_URL}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText || 'Oda oluşturulamadı.');
    }
    const created = await res.json();
    // Oluşturan kişi olarak listeye hemen ekle (gizli oda dahil — sadece kurucu görür)
    setRooms(prev => prev.some(r => r.id === created.id) ? prev : [...prev, created]);
    return { name: created.name, isPrivate: !!created.isPrivate, roomCode: created.roomCode };
  };

  // Oda arama (isim veya kod ile)
  const handleRoomSearch = useCallback(async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      setRoomSearchResults(null);
      return;
    }
    setIsSearching(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE_URL}/api/rooms/search?query=${encodeURIComponent(trimmed)}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setRoomSearchResults(data);
      } else {
        setRoomSearchResults([]);
      }
    } catch (err) {
      console.error('Oda araması başarısız:', err);
      setRoomSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  }, [API_BASE_URL]);

  // Oda silme (onaylı)
  const handleDeleteRoom = async (room: RoomData) => {
    setIsDeletingRoom(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE_URL}/api/rooms/${room.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok || res.status === 204) {
        setRooms(prev => prev.filter(r => r.id !== room.id));
        setRoomSearchResults(prev => prev ? prev.filter(r => r.id !== room.id) : prev);
        setDeleteConfirmRoom(null);
      } else {
        const errText = await res.text();
        alert(errText || 'Oda silinemedi.');
      }
    } catch (err) {
      console.error('Oda silme hatası:', err);
      alert('Oda silinirken bir hata oluştu.');
    } finally {
      setIsDeletingRoom(false);
    }
  };

  // Davet linki: oturum hazır olunca bekleyen kodu işle (?invite=KOD)
  useEffect(() => {
    if (authState !== 'rooms') return;
    const code = sessionStorage.getItem('pendingInvite');
    if (!code) return;
    sessionStorage.removeItem('pendingInvite');
    (async () => {
      try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_BASE_URL}/api/rooms/search?query=${encodeURIComponent(code)}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error();
        const data: RoomData[] = await res.json();
        const room = data.find(r => (r.roomCode || '').toUpperCase() === code);
        if (room) {
          setActiveRoom(room);
          setRoomId(room.name);
          setInRoom(true);
        } else {
          alert(`Davet kodu geçersiz ya da oda silinmiş: ${code}`);
        }
      } catch {
        alert('Davet linki işlenemedi. Daha sonra tekrar dene.');
      }
    })();
  }, [authState, API_BASE_URL]);

  // Login sonrası: çevrimdışıyken gelen DM'lerin okunmamış sayaçlarını yükle
  useEffect(() => {
    if (authState !== 'rooms') return;
    (async () => {
      try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_BASE_URL}/api/directmessages/unread-counts`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) return;
        const data: { otherUserId: string; count: number }[] = await res.json();
        if (data.length > 0) {
          setUnreadCounts(prev => {
            const next = { ...prev };
            for (const d of data) next[d.otherUserId] = Math.max(next[d.otherUserId] || 0, d.count);
            return next;
          });
        }
      } catch { /* rozetler bu oturumda canlı event'lerle dolar */ }
    })();
  }, [authState, API_BASE_URL]);

  // Arama debounce
  useEffect(() => {
    const t = setTimeout(() => { handleRoomSearch(roomSearchQuery); }, 350);
    return () => clearTimeout(t);
  }, [roomSearchQuery, handleRoomSearch]);

  // Ok tuşları ile oda sayfaları arasında geçiş (yazı alanı odakta değilken)
  useEffect(() => {
    if (authState !== 'rooms' || inRoom || inDMRoom) return;
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'ArrowRight') { setRoomPage(1); }
      else if (e.key === 'ArrowLeft') { setRoomPage(0); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authState, inRoom, inDMRoom]);

  const handleStartDM = (user: ModalUserData) => {
    // Oda içindeysek odadan çıkma — DM'yi overlay olarak aç
    if (inRoom) {
      handleOpenRoomDM(user);
      setIsNewMessageModalOpen(false);
      return;
    }
    // Buraya yalnızca lobiden (inRoom=false) gelinir; arkaplanda sesli oturum
    // varsa roomId'ye dokunma — gizli ChatRoom'un props'u bozulmasın.
    setActiveDMUser(user);
    setInDMRoom(true);

    if (!activeDMs.some(u => u.id === user.id)) {
      setActiveDMs(prev => [user, ...prev]);
    }
    // Okunmamışları sıfırla
    setUnreadCounts(prev => {
      const copy = { ...prev };
      delete copy[user.id];
      return copy;
    });
    setIsNewMessageModalOpen(false);
  };

  // Oda içindeyken DM overlay'i aç (SignalR singleton olduğu için oda bağlantısı kopmaz)
  const handleOpenRoomDM = (user: ModalUserData) => {
    setRoomDMUser(user);
    if (!activeDMs.some(u => u.id === user.id)) {
      setActiveDMs(prev => [user, ...prev]);
    }
    setUnreadCounts(prev => {
      const copy = { ...prev };
      delete copy[user.id];
      return copy;
    });
  };

  const handleProfileSave = async (data: ProfileSaveData) => {
    const token = localStorage.getItem('token');
    const res = await fetch(`${API_BASE_URL}/api/auth/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText || 'Profil güncellenemedi.');
    }
    const result = await res.json();
    localStorage.setItem('token', result.token);
    localStorage.setItem('username', result.username);
    localStorage.setItem('firstName', result.firstName || '');
    localStorage.setItem('lastName', result.lastName || '');
    localStorage.setItem('avatarId', result.avatarId || 'default');
    
    setUsername(result.username);
    setFirstName(result.firstName || '');
    setLastName(result.lastName || '');
    setAvatarId(result.avatarId || 'default');
  };

  // Sabit odalar (Ana Salon, Müzik Odası) ve SES odaları → ChatRoom (WebRTC).
  // Topluluk YAZI odaları → TextChatRoom (sadece mesajlaşma).
  const isVoiceStyle = !!activeRoom && (activeRoom.id < 0 || activeRoom.name === 'Ana Salon' || activeRoom.name === 'Müzik Odası' || activeRoom.type === 'voice');

  // Tam kapatma: oda oturumu unmount olur, ses/WebRTC kapanır. Üyelik
  // değişmiş olabilir (katılma / sunucudan çıkma) → "Sunucularım" tazelensin.
  const handleDisconnectRoom = () => { setInRoom(false); setRoomId(''); setActiveRoom(null); setRoomDMUser(null); setServerListVersion(v => v + 1); };
  // Lobiye dön: ses odalarında oturum arkaplanda mount kalır, ses sürer
  // (Discord tarzı). Yazı odalarında tutmanın anlamı yok — tam kapat.
  const handleReturnToLobby = () => {
    withViewTransition(() => {
      if (isVoiceStyle) { setInRoom(false); setRoomDMUser(null); }
      else handleDisconnectRoom();
    });
  };

  // Oda oturumu ağacı: activeRoom set olduğu sürece mount kalır; lobideyken
  // yalnızca gizlenir ki sesli sohbet kopmasın. ChatRoom'daki key={activeRoom.id}
  // oda değişiminde tam unmount/remount garantiler (useWebRTC temizliği unmount'ta
  // çalışır). key="room-session" ise farklı return dallarında React'in bu ağacı
  // aynı düğüm olarak korumasını sağlar.
  // ===== PWA "hazır olunca yenile" akışı =====
  // Yeni sürüm indirildiğinde haberdar ol
  useEffect(() => onUpdateReady(() => setSwUpdateReady(true)), []);

  // Güvenli anda otomatik uygula: oda/DM/arkaplan ses oturumu yokken
  // (lobi veya login ekranında yenileme kimseyi rahatsız etmez).
  useEffect(() => {
    if (!swUpdateReady) return;
    if (inRoom || inDMRoom || activeRoom) return;
    const t = setTimeout(() => applyUpdate(), 800);
    return () => clearTimeout(t);
  }, [swUpdateReady, inRoom, inDMRoom, activeRoom]);

  // Odadayken çıkmayan küçük bildirim — tıklayınca uygular
  const swUpdateToast = swUpdateReady && (inRoom || inDMRoom || !!activeRoom) && (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-3 px-4 py-2.5 rounded-2xl border shadow-2xl"
      style={{ background: 'var(--glass-solid-bg)', borderColor: 'rgba(var(--accent-rgb),0.35)' }}>
      <span className="text-[13px] font-medium" style={{ color: 'var(--color-text-main)' }}>Yeni sürüm hazır</span>
      <button onClick={applyUpdate}
        className="px-3 py-1.5 rounded-xl bg-primary-main text-white text-[12px] font-semibold hover:brightness-110 transition-all cursor-pointer">
        Yenile
      </button>
    </div>
  );

  const roomTree = activeRoom && (
      <div key="room-session" data-room-screen className={inRoom ? 'flex h-[100dvh] overflow-hidden bg-bg-base' : 'hidden'}>
        {/* Sol Mini Dock */}
        <MiniDock
          avatarId={avatarId}
          myCustomStatus={myCustomStatus}
          activeDMs={activeDMs}
          unreadCounts={unreadCounts}
          activeDMUserId={roomDMUser?.id}
          onLogoClick={handleReturnToLobby}
          onSelectDM={handleOpenRoomDM}
          onOpenProfile={() => setIsProfileModalOpen(true)}
          onOpenSettings={() => setIsSettingsModalOpen(true)}
          onNewMessage={() => setIsNewMessageModalOpen(true)}
        />

        {/* Oda içeriği */}
        <div className="flex-1 min-w-0 relative">
          {isVoiceStyle ? (
            <ChatRoom key={activeRoom.id} username={username} avatarId={avatarId} roomId={roomId} roomDbId={activeRoom.id} myUserId={userId} roomDescription={activeRoom.description} onLeave={handleDisconnectRoom}
              onOpenProfile={() => setIsProfileModalOpen(true)}
              onOpenDM={(pu) => { if (pu.userId) handleOpenRoomDM({ id: pu.userId, username: pu.username, firstName: '', lastName: '', avatarId: pu.avatarId || 'default', customStatus: 'online' }); }}
            />
          ) : (
            <TextChatRoom key={activeRoom.id} username={username} avatarId={avatarId} roomId={roomId} roomDbId={activeRoom.id} myUserId={userId} roomInfo={{ name: activeRoom.name, description: activeRoom.description, createdBy: activeRoom.createdBy, roomCode: activeRoom.roomCode }} onLeave={handleDisconnectRoom}
              onOpenProfile={() => setIsProfileModalOpen(true)}
              onOpenDM={(pu) => { if (pu.userId) handleOpenRoomDM({ id: pu.userId, username: pu.username, firstName: '', lastName: '', avatarId: pu.avatarId || 'default', customStatus: 'online' }); }}
            />
          )}
        </div>

        {/* DM Overlay Paneli — oda bağlantısı kopmadan */}
        <AnimatePresence>
          {roomDMUser && (
            <>
              {/* Mobil karartma */}
              <motion.div
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setRoomDMUser(null)}
                className="fixed inset-0 bg-black/60 z-40 md:hidden"
              />
              <motion.div
                initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 30, stiffness: 300 }}
                className="fixed top-0 right-0 h-full w-full md:w-[400px] z-50 shadow-2xl border-l border-white/10"
              >
                {/* Kapat butonu (overlay başlığı üzerinde) */}
                <button
                  onClick={() => setRoomDMUser(null)}
                  title="DM panelini kapat"
                  className="absolute top-3 right-3 z-[60] p-2 rounded-full bg-black/50 hover:bg-black/70 text-white/70 hover:text-white transition-colors"
                >
                  <X size={18} />
                </button>
                <DMChatRoom
                  currentUser={{ id: userId, username }}
                  targetUser={roomDMUser}
                  API_BASE_URL={API_BASE_URL}
                  onLeave={() => setRoomDMUser(null)}
                  reserveCloseSpace
                />
              </motion.div>
            </>
          )}
        </AnimatePresence>

      </div>
  );

  // Lobideyken arkaplanda süren sesli oturum göstergesi
  const voicePill = activeRoom && !inRoom && isVoiceStyle && (
    <VoiceConnectedPill
      key="voice-pill"
      roomName={activeRoom.name}
      onReturn={() => setInRoom(true)}
      onDisconnect={handleDisconnectRoom}
      aboveMobileNav={!inDMRoom}
    />
  );

  if (inRoom && activeRoom) {
    return (
      <>
        {roomTree}
        {swUpdateToast}
        <ConnectionStatusBanner />
        <MicWarning />
        {/* Oda içinden erişilebilen modallar */}
        <ProfileModal
          isOpen={isProfileModalOpen}
          userId={userId}
          onClose={() => setIsProfileModalOpen(false)}
          currentUsername={username}
          currentFirstName={firstName}
          currentLastName={lastName}
          currentAvatarId={avatarId}
          onSave={handleProfileSave}
        />
        <SettingsModal
          isOpen={isSettingsModalOpen}
          onClose={() => setIsSettingsModalOpen(false)}
          showLastSeen={myShowLastSeen}
          onUpdatePrivacy={handleUpdatePrivacy}
        />
        <NewMessageModal
          isOpen={isNewMessageModalOpen}
          onClose={() => setIsNewMessageModalOpen(false)}
          onSelectUser={handleStartDM}
          API_BASE_URL={API_BASE_URL}
        />
      </>
    );
  }
  if (inDMRoom && activeDMUser) {
    return (
      <>
        {roomTree}
        <DMChatRoom currentUser={{ id: userId, username }} targetUser={activeDMUser} API_BASE_URL={API_BASE_URL} onLeave={() => { setInDMRoom(false); setActiveDMUser(null); }} />
        {voicePill}
        {swUpdateToast}
        <ConnectionStatusBanner />
        <MicWarning />
      </>
    );
  }

  // Hareket azaltma MotionConfig'te (MotionRoot) — burada ayrica dallanmaya gerek yok.
  const containerVariants = staggerParent;
  const itemVariants = staggerItem;
  // Tifanny'nin DM panelinde sevinmesi icin
  const totalUnreadDMs = Object.values(unreadCounts).reduce((a, b) => a + b, 0);

  // Odalar artık dinamik olarak API'den çekiliyor (useState rooms)

  return (
    <>
    {roomTree}
    {voicePill}
    {swUpdateToast}
    <ConnectionStatusBanner />
    <MicWarning />
    <div className={`relative h-dvh md:h-auto min-h-screen flex flex-col items-center justify-start md:justify-center overflow-x-hidden overflow-y-auto pt-[max(1.5rem,env(safe-area-inset-top))] md:pt-6 ${authState === 'rooms' ? 'pb-[calc(7.5rem+env(safe-area-inset-bottom))]' : 'pb-[max(1.5rem,env(safe-area-inset-bottom))]'} md:pb-6 px-4 md:px-6 font-sans bg-bg-base`}>

      {/* Arka plan: lav lambasi + suzulen isik kureleri (index.css) */}
      <div className={`app-background ${authState !== 'rooms' ? 'app-background--auth' : ''}`}>
        {/* SM3.0: canli shader zemini; WebGL yoksa eski lav lambasi */}
        <ShaderBackground fallback={
          <div className="lava" aria-hidden>
            <span className="lava-blob" />
            <span className="lava-blob" />
            <span className="lava-blob" />
            <span className="lava-blob" />
            <span className="lava-blob" />
          </div>
        } />
        <FloatingOrbs />
      </div>




      <div className="relative z-10 w-full flex flex-col md:flex-row md:items-stretch justify-center gap-4 md:gap-4 max-w-full md:max-w-[1600px]">

      {authState === 'rooms' && (
        <>
          {/* Overlay (Mobile) */}
          {isSidebarOpen && (
            <div 
              className="fixed inset-0 bg-black/70 z-40 md:hidden"
              onClick={() => setIsSidebarOpen(false)}
            />
          )}

          {/* Sidebar */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.15, duration: 0.3 }}
            className={`stagger-col fixed md:static top-0 left-0 h-full md:h-auto z-50 md:z-auto flex flex-col gap-3 md:gap-4 w-72 md:w-64 md:shrink-0 max-h-screen md:max-h-[calc(100vh-40px)] bg-panel-deep md:bg-transparent p-5 md:p-0 transition-transform duration-300 shadow-2xl md:shadow-none ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0`}
          >
            {/* Close Button (Mobile) */}
            <div className="flex md:hidden justify-end mb-[-10px]">
              <button onClick={() => setIsSidebarOpen(false)} className="p-2 text-white/50 hover:text-white bg-white/5 rounded-full cursor-pointer">
                <X size={20} />
              </button>
            </div>
          
          <div className="flex items-center gap-1 bg-bg-surface/80 border border-white/10 p-1.5 rounded-full w-full shrink-0 relative md:glass-panel md:p-4">
            <button 
              ref={profileButtonRef}
              onClick={(e) => {
                const target = e.target as HTMLElement;
                if (target.closest('.avatar-container')) {
                  setIsStatusMenuOpen(prev => !prev);
                } else {
                  setIsProfileModalOpen(true);
                }
              }}
              className="flex items-center gap-2 flex-1 hover:bg-white/10 p-1 rounded-full transition-all group overflow-hidden"
            >
              <div className="avatar-container relative cursor-pointer group/avatar">
                <div className="w-9 h-9 rounded-full overflow-hidden border border-primary-main bg-panel-raised flex items-center justify-center text-lg shrink-0 group-hover/avatar:opacity-80 transition-opacity">
                  {renderAvatar(avatarId)}
                </div>
                <div className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 border-2 border-panel-deep rounded-full ${myCustomStatus === 'online' ? 'bg-green-500' : myCustomStatus === 'idle' ? 'bg-yellow-500' : myCustomStatus === 'dnd' ? 'bg-red-500' : 'bg-gray-500'}`} />
              </div>
              <div className="flex flex-col items-start min-w-0 flex-1">
                <span className="text-sm font-bold text-white group-hover:text-primary-main transition-colors truncate w-full text-left">{username}</span>
                <span className="text-[10px] text-white/50 truncate w-full text-left">{myCustomStatusMessage || "Profili Düzenle"}</span>
              </div>
            </button>
            <div className="flex items-center pr-1 gap-0.5 shrink-0">
              <button 
                onClick={voiceControls.toggleMic}
                className="p-1.5 rounded-full hover:bg-white/10 text-white/70 hover:text-white transition-colors"
                title={isMicMuted ? "Sesi Aç" : "Sustur"}
              >
                {isMicMuted ? <MicOff size={18} className="text-red-400" /> : <Mic size={18} />}
              </button>
              <button 
                onClick={voiceControls.toggleDeafen}
                className="p-1.5 rounded-full hover:bg-white/10 text-white/70 hover:text-white transition-colors"
                title={isDeafened ? "Sağırlaştırmayı Kaldır" : "Sağırlaştır"}
              >
                {isDeafened ? <HeadphoneOff size={18} className="text-red-400" /> : <Headphones size={18} />}
              </button>
              <button 
                onClick={() => setIsSettingsModalOpen(true)}
                className="p-1.5 rounded-full hover:bg-white/10 text-white/70 hover:text-white transition-colors"
                title="Ayarlar"
              >
                <Settings size={18} />
              </button>
            </div>
            <StatusMenu 
              isOpen={isStatusMenuOpen} 
              onClose={() => setIsStatusMenuOpen(false)} 
              currentStatus={myCustomStatus} 
              currentMessage={myCustomStatusMessage} 
              onUpdateStatus={handleUpdateStatus} 
              buttonRef={profileButtonRef} 
            />
          </div>

          {/* Özel Mesajlar (DM) Bölümü — layout spring'leri kaldirildi: panel
              boyutu CSS ile aninda degisir, icerik yalnizca opacity/transform
              ile girer (compositor isi, olcum-yerlesim animasyonu yok). */}
          <div
            className={`flex flex-col min-h-0 bg-bg-surface/60 border border-white/10 rounded-3xl p-4 overflow-hidden md:glass-panel md:flex-1 transition-[flex-grow] duration-300 ease-out ${isDMOpen ? 'grow' : 'grow-0'}`}
          >
            <button
              onClick={() => setIsDMOpen(!isDMOpen)}
              className="flex items-center justify-between px-1 cursor-pointer w-full hover:bg-white/5 p-1 rounded-lg transition-colors group shrink-0"
            >
              <div className="flex items-center gap-2">
                <MessageSquare size={16} className="text-primary-main" />
                <h3 className="text-sm font-bold text-white/80 uppercase tracking-wider group-hover:text-white transition-colors">Özel Mesajlar</h3>
                {!isDMOpen && Object.values(unreadCounts).reduce((a, b) => a + b, 0) > 0 && (
                  <span className="ml-1 bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-[0_0_8px_rgba(239,68,68,0.6)] animate-pulse">
                    {Object.values(unreadCounts).reduce((a, b) => a + b, 0)}
                  </span>
                )}
              </div>
              <ChevronDown size={16} className={`text-white/50 group-hover:text-white transition-transform duration-200 ${isDMOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* SM3.0: masaüstünde kapalı panelin boşluğunda Tifanny bekler */}
            {!isDMOpen && (
              <button
                type="button"
                onClick={() => setIsDMOpen(true)}
                className="hidden md:flex flex-1 min-h-0 flex-col items-center justify-center gap-3 text-white/40 hover:text-white/70 text-[12px] transition-colors cursor-pointer"
              >
                <Tifanny size={72} greet />
                <span>Mesajlarını görmek için tıkla</span>
              </button>
            )}

            <div
              className={`flex flex-col overflow-hidden basis-0 min-h-0 transition-[flex-grow,opacity,margin] duration-300 ease-out ${isDMOpen ? 'grow opacity-100 mt-2' : 'grow-0 opacity-0 mt-0 pointer-events-none'}`}
            >
              {/* DM Listesi */}
              <div className={`max-h-[60vh] flex-1 overflow-y-auto custom-scrollbar pr-2 pt-2 -mx-2 px-2 ${activeDMs.length > 0 ? 'pb-12' : 'pb-4'}`}>
                {activeDMs.length === 0 ? (
                  <div className="flex flex-col items-center text-center py-6 text-white/45 text-[12px] px-2 gap-3">
                    <Tifanny size={64} mood="hint" />
                    <span><b className="text-white/70">İpucu:</b> aşağıdaki “Yeni Mesaj” ile<br />bir arkadaşına yazabilirsin.</span>
                  </div>
                ) : (
                  sortedDMs.map(user => (
                    <button
                      key={user.id}
                      onClick={() => handleStartDM(user)}
                      className={`w-full flex items-center gap-3 p-2 rounded-xl transition-all ${
                        activeDMUser?.id === user.id ? 'bg-primary-main/20 border border-primary-main/30' : 'hover:bg-white/5 border border-transparent'
                      }`}
                    >
                      <div className="relative">
                        <div className="w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-sm bg-panel-raised border border-panel-line">
                          {renderAvatar(user.avatarId)}
                        </div>
                        <div className={`absolute -bottom-1 -right-1 w-3 h-3 border-2 border-panel-deep rounded-full ${user.customStatus === 'online' ? 'bg-green-500' : user.customStatus === 'idle' ? 'bg-yellow-500' : user.customStatus === 'dnd' ? 'bg-red-500' : 'bg-gray-500'}`} />
                      </div>
                      <div className="flex flex-col items-start truncate flex-1">
                        <span className={`text-sm font-semibold truncate ${activeDMUser?.id === user.id ? 'text-white' : 'text-white/80'}`}>
                          {user.username}
                        </span>
                      </div>
                      {chatPrefs.pinnedDms.includes(user.id) && <Pin size={12} className="shrink-0 text-primary-main/80 rotate-45" aria-label="Sabitlendi" />}
                      {isMuted(dmMuteKey(user.id), chatPrefs) && <BellOff size={12} className="shrink-0 text-white/35" aria-label="Susturuldu" />}
                      {unreadCounts[user.id] > 0 && (
                        <div className="bg-red-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-[0_0_8px_rgba(239,68,68,0.6)] animate-pulse">
                          {unreadCounts[user.id]}
                        </div>
                      )}
                    </button>
                  ))
                )}
              </div>

              {/* Yeni Mesaj + Kaydedilenler */}
              <div className="mt-4 flex gap-2 shrink-0 relative group/dmbar">
                {/* SM3.0: Tifanny "Yeni Mesaj" butonunun arkasindan kafasini uzatir.
                    Okunmamis DM varsa daha cok yukselir ve sevinir; uzerine
                    gelince tamamen cikar. Listeyi ortmesin diye liste altina
                    bosluk birakildi (pb-12). */}
                {activeDMs.length > 0 && (
                  <div className={`tif-peek ${totalUnreadDMs > 0 ? 'tif-peek--alert' : ''}`} aria-hidden>
                    <div className="tif-peek-inner">
                      <Tifanny size={46} mood={totalUnreadDMs > 0 ? 'mail' : (activeRoom && !inRoom && isVoiceStyle) ? 'music' : 'idle'} />
                              </div>
                  </div>
                )}
                <button
                  onClick={() => setIsNewMessageModalOpen(true)}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-primary-main/10 text-primary-main hover:bg-primary-main hover:text-white transition-all font-semibold text-sm border border-primary-main/30 hover:shadow-[0_0_20px_rgba(var(--accent-rgb),0.3)]"
                >
                  <Plus size={16} />
                  Yeni Mesaj
                </button>
                <SavedMessagesButton className="shrink-0 w-12 flex items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-white/60 hover:text-primary-main hover:border-primary-main/40 transition-colors cursor-pointer" />
              </div>
            </div>
          </div>
          </motion.div>
        </>
      )}

      <ProfileModal 
        isOpen={isProfileModalOpen}
        userId={userId}
        onClose={() => setIsProfileModalOpen(false)}
        currentUsername={username}
        currentFirstName={firstName}
        currentLastName={lastName}
        currentAvatarId={avatarId}
        onSave={handleProfileSave}
      />

      <NewMessageModal
        isOpen={isNewMessageModalOpen}
        onClose={() => setIsNewMessageModalOpen(false)}
        onSelectUser={handleStartDM}
        API_BASE_URL={API_BASE_URL}
      />

      <CreateRoomModal
        isOpen={isCreateRoomModalOpen}
        onClose={() => setIsCreateRoomModalOpen(false)}
        onCreateRoom={handleCreateRoom}
      />

      {/* Oda Silme Onay Diyalogu */}
      <AnimatePresence>
        {deleteConfirmRoom && (
          <motion.div
            {...overlayMotion}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            onClick={(e) => { if (e.target === e.currentTarget && !isDeletingRoom) setDeleteConfirmRoom(null); }}
          >
            <motion.div
              {...modalMotion}
              className="relative w-full max-w-sm bg-bg-surface border border-white/10 rounded-3xl overflow-hidden shadow-2xl p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-col items-center text-center gap-4">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center"
                  style={{ background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)', boxShadow: '0 0 24px rgba(239,68,68,0.2)' }}
                >
                  <AlertTriangle size={28} className="text-red-400" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">Bu odayı silmek istediğine emin misin?</h3>
                  <p className="text-sm text-white/50 mt-2">
                    <span className="text-white/80 font-semibold">{deleteConfirmRoom.name}</span> odasındaki tüm mesajlar kalıcı olarak silinecektir. Bu işlem geri alınamaz.
                  </p>
                </div>
                <div className="flex gap-3 w-full mt-2">
                  <button
                    onClick={() => setDeleteConfirmRoom(null)}
                    disabled={isDeletingRoom}
                    className="flex-1 py-3 rounded-xl bg-white/5 hover:bg-white/10 text-white/80 font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    İptal
                  </button>
                  <button
                    onClick={() => handleDeleteRoom(deleteConfirmRoom)}
                    disabled={isDeletingRoom}
                    className="flex-1 py-3 rounded-xl bg-red-500 hover:bg-red-600 text-white font-semibold text-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isDeletingRoom ? 'Siliniyor...' : <><Trash2 size={15} /> Sil</>}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobil tarih & saat şeridi + aktivite akışı — masaüstünde sağ kolonda */}
      {authState === 'rooms' && (
        <div className="md:hidden w-full max-w-[400px] space-y-3">
          <ClockPanel compact />
          {!settings.simpleMode && <ActivityFeed rooms={rooms} />}
        </div>
      )}
      {/* Mobil alt menü — menü butonunun yerini alır */}
      {authState === 'rooms' && (
        <MobileBottomNav
          activeTab={isSidebarOpen ? 'messages' : 'rooms'}
          unreadCount={Object.values(unreadCounts).reduce((a, b) => a + b, 0)}
          avatarId={avatarId}
          statusColor={myCustomStatus === 'online' ? 'bg-green-500' : myCustomStatus === 'idle' ? 'bg-yellow-500' : myCustomStatus === 'dnd' ? 'bg-red-500' : 'bg-gray-500'}
          onRooms={() => { setIsSidebarOpen(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
          onMessages={() => { setIsDMOpen(true); setIsSidebarOpen(true); }}
          onCreateRoom={() => { setIsSidebarOpen(false); setIsCreateRoomModalOpen(true); }}
          onProfile={() => { setIsSidebarOpen(false); setIsProfileModalOpen(true); }}
          onSettings={() => { setIsSidebarOpen(false); setIsSettingsModalOpen(true); }}
        />
      )}

      {/* Sol panel — Bazı Özellikler (yalnızca giriş/kayıt ekranlarında, masaüstü) */}
      {authState !== 'rooms' && (
        <motion.div
          initial={{ opacity: 0, x: -16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.25, duration: 0.5, ease: 'easeOut' }}
          className="hidden md:flex flex-col justify-center gap-2.5 w-[290px] shrink-0 self-center"
        >
          <span className="text-[11px] font-bold uppercase tracking-widest px-1 mb-1" style={{ color: 'rgba(255,255,255,0.3)' }}>
            Bazı Özellikler
          </span>
          {[
            { icon: Mic, title: 'Sesli Sohbet', desc: 'WebRTC ile kristal netliğinde ses' },
            { icon: Clapperboard, title: 'İzleme Partisi', desc: 'YouTube videolarını birlikte, senkron izle' },
            { icon: Zap, title: 'Gerçek Zamanlı', desc: 'Mesajlar, tepkiler ve daha fazlası anında' },
            { icon: Server, title: 'Topluluk Sunucuları', desc: 'Kendi sunucunu kur, davet linkiyle paylaş' },
            { icon: MonitorUp, title: 'Ekran Paylaşımı', desc: 'Görüntülü görüşme ve ekran paylaşımı' },
          ].map((f, i) => (
            <motion.div
              key={f.title}
              initial={{ opacity: 0, x: -24, filter: 'blur(6px)' }}
              animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
              transition={{ ...spring.smooth, delay: 0.3 + i * 0.07 }}
              whileHover={{ x: 6 }}
              className="group glass-panel rounded-2xl! flex items-center gap-3 p-3"
            >
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6"
                style={{ background: 'linear-gradient(135deg, rgba(var(--accent-rgb),0.22), rgba(var(--accent-light-rgb),0.10))', border: '1px solid rgba(var(--accent-rgb),0.3)' }}>
                <f.icon size={18} className="text-white" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-white leading-tight">{f.title}</div>
                <div className="text-[11px] mt-0.5 leading-snug" style={{ color: 'rgba(255,255,255,0.4)' }}>{f.desc}</div>
              </div>
            </motion.div>
          ))}

          {/* MADE BY EFECAN — özelliklerin altında */}
          <div className="flex items-center justify-center pt-2 pointer-events-none">
            <span
              className="text-[10px] font-bold tracking-[0.3em] uppercase opacity-60 mix-blend-screen"
              style={{
                fontFamily: "'Orbitron', sans-serif",
                color: '#F8FAFC',
                textShadow: '0 0 5px rgba(var(--accent-rgb),0.8), 0 0 10px rgba(var(--accent-rgb),0.6)'
              }}>
              MADE BY EFECAN
            </span>
          </div>
        </motion.div>
      )}

      <motion.div variants={containerVariants} initial="hidden" animate="visible"
        onPointerMove={(e) => {
          // SM3.0: kartin uzerinde imleci izleyen yumusak isik (index.css: .spotlight)
          const r = e.currentTarget.getBoundingClientRect();
          e.currentTarget.style.setProperty('--sx', `${e.clientX - r.left}px`);
          e.currentTarget.style.setProperty('--sy', `${e.clientY - r.top}px`);
        }}
        className={`relative z-10 w-full max-w-[400px] min-w-0 flex flex-col md:max-h-[calc(100vh-40px)] glass-panel glass-panel-hero spotlight-host ${authState === 'rooms' ? 'px-5 pt-7 pb-5 md:px-8 md:pt-9 md:pb-6 md:w-auto md:max-w-none md:flex-1' : 'px-5 pt-6 pb-4 md:px-7 md:pt-7'}`}>
        <span className="spotlight" aria-hidden />

        <motion.div variants={itemVariants} className={`text-center ${authState === 'rooms' ? 'mb-7' : 'mb-4'}`}>
          <div className={`relative group inline-block cursor-pointer ${authState === 'rooms' ? 'mb-5' : 'mb-2'}`} onClick={() => setIsMainLogoFlipped(!isMainLogoFlipped)}>
            <div className="absolute -inset-3 rounded-3xl opacity-0 group-hover:opacity-100 transition-all duration-500 blur-xl pointer-events-none"
              style={{ background: 'radial-gradient(circle, rgba(var(--accent-rgb),0.4) 0%, transparent 70%)' }} />
            
            {/* 3D Flip Logo */}
            <div
              className={`relative ${authState === 'rooms' ? 'w-24 h-24' : 'w-16 h-16'}`}
              style={{ perspective: '1000px' }}
            >
              <div 
                className="relative w-full h-full"
                style={{
                  transformStyle: 'preserve-3d',
                  transform: isMainLogoFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
                  transition: 'transform 0.7s cubic-bezier(0.4, 0.2, 0.2, 1)',
                }}
              >
                {/* Ön Yüz - Sandalye Logosu */}
                <div 
                  className="absolute inset-0 rounded-3xl overflow-hidden transition-all duration-500 group-hover:scale-110 group-hover:-translate-y-1"
                  style={{
                    backfaceVisibility: 'hidden',
                    boxShadow: '0 8px 32px rgba(var(--accent-rgb),0.3), 0 0 0 1px rgba(255,255,255,0.08)',
                    filter: 'drop-shadow(0 0 20px rgba(var(--accent-rgb),0.3))',
                  }}
                >
                  <img src="/logo.png" alt="SandalyeciMetin" className="w-full h-full object-cover transition-all duration-500 group-hover:brightness-110" />
                  <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"
                    style={{ background: 'linear-gradient(135deg, rgba(255,255,255,0.08) 0%, transparent 60%)' }} />
                </div>

                {/* Arka Yüz - SM Logosu */}
                <div 
                  className="absolute inset-0 rounded-3xl overflow-hidden flex items-center justify-center transition-all duration-500 group-hover:scale-110 group-hover:-translate-y-1"
                  style={{
                    backfaceVisibility: 'hidden',
                    transform: 'rotateY(180deg)',
                    boxShadow: '0 8px 32px rgba(var(--accent-rgb),0.3), 0 0 0 1px rgba(255,255,255,0.08)',
                    filter: 'drop-shadow(0 0 20px rgba(var(--accent-rgb),0.3))',
                  }}
                >
                  <img src="/sm-logo.jpg" alt="SM" className="w-full h-full object-contain mix-blend-screen transition-all duration-500 group-hover:brightness-125" />
                  <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"
                    style={{ background: 'linear-gradient(135deg, rgba(var(--accent-rgb),0.15) 0%, transparent 60%)' }} />
                </div>
              </div>
            </div>

            <div className="absolute -inset-1.5 rounded-3xl border border-primary-main/0 group-hover:border-primary-main/30 transition-all duration-500 group-hover:scale-105 pointer-events-none" />
          </div>
          <AnimatedTitle />
          <p className="text-[14px]" style={{ color: 'rgba(255,255,255,0.35)' }}>
            {authState === 'rooms' ? `Hoş geldin, ${username}` : (authState === 'login' ? 'Hesabına giriş yap' : 'Yeni hesap oluştur')}
          </p>
        </motion.div>

        {/* Auth ekranlarında içerik kart yüksekliğini aşarsa taşmak yerine kayar */}
        <div className={`flex-1 flex flex-col min-h-0 ${authState === 'rooms' ? 'space-y-5' : 'space-y-4 overflow-y-auto custom-scrollbar -mx-2 px-2'}`}>
          {errorMsg && (
            <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} 
              className="p-3 rounded-lg text-sm text-center" 
              style={{ background: 'rgba(239,68,68,0.1)', color: '#fca5a5', border: '1px solid rgba(239,68,68,0.2)' }}>
              {errorMsg}
            </motion.div>
          )}
          {successMsg && (
            <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} 
              className="p-3 rounded-lg text-sm text-center" 
              style={{ background: 'rgba(52,211,153,0.1)', color: '#6ee7b7', border: '1px solid rgba(52,211,153,0.2)' }}>
              {successMsg}
            </motion.div>
          )}

          {authState === 'forgot' ? (
             <form onSubmit={handleForgotPassword} className="space-y-4">
               <div className="relative">
                 <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-white/30" />
                 <input
                   type="email"
                   value={email}
                   onChange={e => setEmail(e.target.value)}
                   onFocus={() => setFocused('email')}
                   onBlur={() => setFocused(null)}
                   placeholder="E-posta Adresi"
                   autoComplete="email"
                   className="w-full pl-12 pr-5 py-2.5 rounded-2xl text-white placeholder:text-white/20 text-[15px] outline-none sm-input"
                   style={{
                     background: focused === 'email' ? 'rgba(var(--accent-rgb),0.08)' : 'rgba(255,255,255,0.04)',
                     border: focused === 'email' ? '1px solid rgba(var(--accent-rgb),0.5)' : '1px solid rgba(255,255,255,0.08)',
                   }}
                 />
               </div>
               <button
                 type="submit"
                 disabled={isLoading}
                 className="btn-fx btn-primary relative w-full py-3.5 mt-1 rounded-2xl text-white font-semibold text-[15px] overflow-hidden cursor-pointer"
                 style={{ background: 'linear-gradient(135deg, var(--color-primary-main) 0%, var(--accent-fill-end) 50%, var(--color-primary-main) 100%)', boxShadow: '0 8px 32px rgba(var(--accent-rgb),0.35), 0 1px 0 rgba(255,255,255,0.15) inset', opacity: isLoading ? 0.7 : 1 }}>
                 {isLoading ? 'Gönderiliyor...' : 'Şifre Sıfırlama Linki Gönder'}
               </button>
               <div className="text-center pt-1.5">
                 <button type="button" onClick={() => { setAuthState('login'); setErrorMsg(''); setSuccessMsg(''); }}
                   className="text-[13px] font-semibold cursor-pointer transition-colors duration-200 hover:text-white"
                   style={{ color: 'rgba(var(--accent-rgb),0.8)' }}>
                   Giriş Ekranına Dön
                 </button>
               </div>
             </form>
          ) : authState === 'reset' ? (
             <form onSubmit={handleResetPassword} className="space-y-4">
               <div className="relative">
                 <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-white/30" />
                 <input
                   type="password"
                   value={password}
                   onChange={e => setPassword(e.target.value)}
                   onFocus={() => setFocused('password')}
                   onBlur={() => setFocused(null)}
                   placeholder="Yeni Şifre"
                   autoComplete="new-password"
                   className="w-full pl-12 pr-5 py-2.5 rounded-2xl text-white placeholder:text-white/20 text-[15px] outline-none sm-input"
                   style={{
                     background: focused === 'password' ? 'rgba(var(--accent-rgb),0.08)' : 'rgba(255,255,255,0.04)',
                     border: focused === 'password' ? '1px solid rgba(var(--accent-rgb),0.5)' : '1px solid rgba(255,255,255,0.08)',
                   }}
                 />
               </div>
               <button
                 type="submit"
                 disabled={isLoading}
                 className="btn-fx btn-primary relative w-full py-3.5 mt-1 rounded-2xl text-white font-semibold text-[15px] overflow-hidden cursor-pointer"
                 style={{ background: 'linear-gradient(135deg, var(--color-primary-main) 0%, var(--accent-fill-end) 50%, var(--color-primary-main) 100%)', boxShadow: '0 8px 32px rgba(var(--accent-rgb),0.35), 0 1px 0 rgba(255,255,255,0.15) inset', opacity: isLoading ? 0.7 : 1 }}>
                 {isLoading ? 'Güncelleniyor...' : 'Şifreyi Güncelle'}
               </button>
             </form>
          ) : authState !== 'rooms' ? (
            <form onSubmit={authState === 'login' ? handleLogin : handleRegister} className="space-y-3">
              
              {authState === 'register' && (
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1 px-1 transition-colors duration-200"
                    style={{ color: focused === 'username' ? 'rgba(var(--accent-rgb),0.9)' : 'rgba(255,255,255,0.35)' }}>
                    Kullanıcı Adı
                  </label>
                  <div className="relative">
                    <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 transition-colors duration-200"
                      style={{ color: focused === 'username' ? 'rgba(var(--accent-rgb),0.8)' : 'rgba(255,255,255,0.3)' }} />
                    <input
                      type="text"
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                      onFocus={() => setFocused('username')}
                      onBlur={() => setFocused(null)}
                      placeholder="kullanici_adin"
                      autoComplete="username"
                      className="w-full pl-12 pr-5 py-2.5 rounded-2xl text-white placeholder:text-white/20 text-[15px] outline-none sm-input"
                      style={{
                        background: focused === 'username' ? 'rgba(var(--accent-rgb),0.08)' : 'rgba(255,255,255,0.04)',
                        border: focused === 'username' ? '1px solid rgba(var(--accent-rgb),0.5)' : '1px solid rgba(255,255,255,0.08)',
                        boxShadow: focused === 'username' ? '0 0 0 4px rgba(var(--accent-rgb),0.08)' : 'none',
                      }}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1 px-1 transition-colors duration-200"
                  style={{ color: focused === 'email' ? 'rgba(var(--accent-rgb),0.9)' : 'rgba(255,255,255,0.35)' }}>
                  E-posta
                </label>
                <div className="relative">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 transition-colors duration-200"
                    style={{ color: focused === 'email' ? 'rgba(var(--accent-rgb),0.8)' : 'rgba(255,255,255,0.3)' }} />
                  <input
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    onFocus={() => setFocused('email')}
                    onBlur={() => setFocused(null)}
                    placeholder="ornek@eposta.com"
                    autoComplete="email"
                    className="w-full pl-12 pr-5 py-2.5 rounded-2xl text-white placeholder:text-white/20 text-[15px] outline-none sm-input"
                    style={{
                      background: focused === 'email' ? 'rgba(var(--accent-rgb),0.08)' : 'rgba(255,255,255,0.04)',
                      border: focused === 'email' ? '1px solid rgba(var(--accent-rgb),0.5)' : '1px solid rgba(255,255,255,0.08)',
                      boxShadow: focused === 'email' ? '0 0 0 4px rgba(var(--accent-rgb),0.08)' : 'none',
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1 px-1 transition-colors duration-200"
                  style={{ color: focused === 'password' ? 'rgba(var(--accent-rgb),0.9)' : 'rgba(255,255,255,0.35)' }}>
                  Şifre
                </label>
                <div className="relative">
                  <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 transition-colors duration-200"
                    style={{ color: focused === 'password' ? 'rgba(var(--accent-rgb),0.8)' : 'rgba(255,255,255,0.3)' }} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    onFocus={() => setFocused('password')}
                    onBlur={() => setFocused(null)}
                    placeholder="••••••••"
                    autoComplete={authState === 'register' ? 'new-password' : 'current-password'}
                    className="w-full pl-12 pr-12 py-2.5 rounded-2xl text-white placeholder:text-white/20 text-[15px] outline-none sm-input"
                    style={{
                      background: focused === 'password' ? 'rgba(var(--accent-rgb),0.08)' : 'rgba(255,255,255,0.04)',
                      border: focused === 'password' ? '1px solid rgba(var(--accent-rgb),0.5)' : '1px solid rgba(255,255,255,0.08)',
                      boxShadow: focused === 'password' ? '0 0 0 4px rgba(var(--accent-rgb),0.08)' : 'none',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(p => !p)}
                    aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-white/30 hover:text-white/70 transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              {authState === 'register' && (
                <>
                  {/* Şifre gücü — yalnızca yazmaya başlayınca */}
                  {password && (
                    <div className="flex items-center gap-2 px-1">
                      <div className="flex gap-1 flex-1">
                        {PASSWORD_LEVELS.map((lvl, i) => (
                          <div
                            key={lvl.label}
                            className="h-1 flex-1 rounded-full transition-colors duration-200"
                            style={{ background: i < passwordScore(password) ? PASSWORD_LEVELS[passwordScore(password) - 1].color : 'rgba(255,255,255,0.08)' }}
                          />
                        ))}
                      </div>
                      <span className="text-[11px] shrink-0" style={{ color: PASSWORD_LEVELS[Math.max(0, passwordScore(password) - 1)].color }}>
                        {PASSWORD_LEVELS[Math.max(0, passwordScore(password) - 1)].label}
                      </span>
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1 px-1 transition-colors duration-200"
                      style={{ color: focused === 'passwordConfirm' ? 'rgba(var(--accent-rgb),0.9)' : 'rgba(255,255,255,0.35)' }}>
                      Şifre (Tekrar)
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 transition-colors duration-200"
                        style={{ color: focused === 'passwordConfirm' ? 'rgba(var(--accent-rgb),0.8)' : 'rgba(255,255,255,0.3)' }} />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={passwordConfirm}
                        onChange={e => setPasswordConfirm(e.target.value)}
                        onFocus={() => setFocused('passwordConfirm')}
                        onBlur={() => setFocused(null)}
                        placeholder="••••••••"
                        autoComplete="new-password"
                        className="w-full pl-12 pr-5 py-2.5 rounded-2xl text-white placeholder:text-white/20 text-[15px] outline-none sm-input"
                        style={{
                          background: focused === 'passwordConfirm' ? 'rgba(var(--accent-rgb),0.08)' : 'rgba(255,255,255,0.04)',
                          border: passwordConfirm && password !== passwordConfirm
                            ? '1px solid rgba(239,68,68,0.6)'
                            : focused === 'passwordConfirm' ? '1px solid rgba(var(--accent-rgb),0.5)' : '1px solid rgba(255,255,255,0.08)',
                          boxShadow: focused === 'passwordConfirm' ? '0 0 0 4px rgba(var(--accent-rgb),0.08)' : 'none',
                        }}
                      />
                    </div>
                  </div>
                  {passwordConfirm && password !== passwordConfirm && (
                    <p className="text-[12px] px-1" style={{ color: 'rgba(239,68,68,0.9)' }}>Şifreler eşleşmiyor</p>
                  )}
                </>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="btn-fx btn-primary relative w-full py-3.5 mt-1 rounded-2xl text-white font-semibold text-[15px] overflow-hidden cursor-pointer"
                style={{ background: 'linear-gradient(135deg, var(--color-primary-main) 0%, var(--accent-fill-end) 50%, var(--color-primary-main) 100%)', boxShadow: '0 8px 32px rgba(var(--accent-rgb),0.35), 0 1px 0 rgba(255,255,255,0.15) inset', opacity: isLoading ? 0.7 : 1 }}>
                <span className="relative flex items-center justify-center gap-2">
                  <Sparkles size={16} />
                  {isLoading ? 'Bekleniyor...' : (authState === 'login' ? 'Giriş Yap' : 'Kayıt Ol')}
                </span>
              </button>

              {/* SM3.0: sunucu uyanirken Tifanny kullaniciyi oyalar */}
              <AnimatePresence>
                {isLoading && slowWake && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="flex items-center gap-3 rounded-2xl px-3 py-2.5 bg-white/[0.04] border border-white/[0.08]"
                    role="status"
                  >
                    <Tifanny size={44} mood="waiting" />
                    <div className="text-left">
                      <div className="text-[13px] font-semibold text-white/90">Tifanny sunucuyu uyandırıyor...</div>
                      <div className="text-[11px] text-white/45">Uzun süre kimse girmediyse ilk giriş 15-20 saniye sürebilir.</div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* "veya" ayracı */}
              <div className="flex items-center gap-3 pt-1">
                <div className="flex-1 h-px" style={{ background: 'linear-gradient(to right, transparent, rgba(255,255,255,0.12))' }} />
                <span className="text-[11px] uppercase tracking-widest font-medium" style={{ color: 'rgba(255,255,255,0.25)' }}>veya</span>
                <div className="flex-1 h-px" style={{ background: 'linear-gradient(to left, transparent, rgba(255,255,255,0.12))' }} />
              </div>

              {/* Google ile giriş — ALTYAPI: şimdilik pasif (bkz. handleGoogleLogin) */}
              <button
                type="button"
                disabled
                onClick={handleGoogleLogin}
                title="Google ile giriş çok yakında aktif olacak"
                className="relative w-full py-2.5 rounded-2xl font-semibold text-[13px] flex items-center justify-center gap-2.5 cursor-not-allowed select-none"
                style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.45)' }}
              >
                <span className="opacity-60"><GoogleIcon /></span>
                Google ile {authState === 'login' ? 'giriş yap' : 'kayıt ol'}
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[9px] font-bold uppercase tracking-wider px-2 py-1 rounded-full"
                  style={{ background: 'rgba(var(--accent-rgb),0.12)', color: 'rgba(var(--accent-rgb),0.9)', border: '1px solid rgba(var(--accent-rgb),0.3)' }}>
                  Yakında
                </span>
              </button>

              <div className="text-center pt-1.5">
                {authState === 'login' && (
                  <div className="mb-2">
                    <button type="button" onClick={() => { setAuthState('forgot'); setErrorMsg(''); setSuccessMsg(''); }}
                      className="text-[13px] transition-colors duration-200 hover:text-white"
                      style={{ color: 'rgba(255,255,255,0.5)' }}>
                      Şifremi Unuttum
                    </button>
                  </div>
                )}
                <span className="text-[13px]" style={{ color: 'rgba(255,255,255,0.3)' }}>
                  {authState === 'login' ? 'Hesabın yok mu? ' : 'Zaten hesabın var mı? '}
                </span>
                <button type="button" onClick={() => { setAuthState(authState === 'login' ? 'register' : 'login'); setErrorMsg(''); setSuccessMsg(''); setPasswordConfirm(''); setShowPassword(false); }}
                  className="text-[13px] font-semibold cursor-pointer transition-colors duration-200 hover:text-white"
                  style={{ color: 'rgba(var(--accent-rgb),0.8)' }}>
                  {authState === 'login' ? 'Kayıt Ol' : 'Giriş Yap'}
                </button>
              </div>
            </form>
          ) : (
            <motion.div variants={itemVariants} className="space-y-3 pt-2 flex-1 flex flex-col min-h-0">
              <div className="flex items-center justify-between mb-4">
                <span className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: 'rgba(255,255,255,0.25)' }}>
                  Aktif Odalar
                </span>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <div className="live-dot w-1.5 h-1.5 rounded-full bg-emerald-400" style={{ boxShadow: '0 0 6px rgba(52,211,153,0.8)' }} />
                    <span 
                      className="text-[11px] group relative cursor-help" 
                      style={{ color: 'rgba(255,255,255,0.3)' }}
                      onMouseEnter={async () => {
                        try {
                          const token = localStorage.getItem('token');
                          const res = await fetch(`${API_BASE_URL}/api/users/online`, { headers: { Authorization: `Bearer ${token}` } });
                          if (res.ok) {
                            const data = await res.json();
                            if (data.length === 0) {
                              setOnlineUserList(['[Kimse Yok]']);
                            } else {
                              setOnlineUserList(data);
                            }
                          } else {
                            setOnlineUserList([`[Hata: Yüklenemedi (${res.status})]`]);
                          }
                        } catch {
                          setOnlineUserList(['[Hata: Bağlantı Yok]']);
                        }
                      }}
                      onMouseLeave={() => setOnlineUserList([])}
                    >
                      {globalActiveUsers} online
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-max px-3 py-2 bg-panel-deep border border-panel-line rounded-xl shadow-[0_10px_40px_rgba(0,0,0,0.5)] opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50 flex flex-col gap-1 text-[12px] font-medium text-white/90 max-h-48 overflow-y-auto">
                        {onlineUserList.length > 0 ? (
                          onlineUserList[0].startsWith('[Hata') ? (
                            <span className="text-red-400">{onlineUserList[0]}</span>
                          ) : onlineUserList[0].startsWith('[Kimse') ? (
                            <span className="text-white/50">{onlineUserList[0]}</span>
                          ) : (
                            onlineUserList.map(name => <span key={name} className="flex items-center gap-2"><div className="w-1.5 h-1.5 rounded-full bg-emerald-400"></div>{name}</span>)
                          )
                        ) : (
                          <span className="text-white/50">Yükleniyor...</span>
                        )}
                      </div>
                    </span>
                  </div>
                  <button onClick={handleLogout} className="text-[11px] text-red-400 hover:text-red-300 transition uppercase tracking-wider font-bold">
                    Çıkış
                  </button>
                </div>
              </div>

              {/* Kitap-çevirme iki sayfalı oda listesi */}
              {(() => {
                const fixedRooms = rooms.filter(r => r.id < 0 || r.name === 'Ana Salon' || r.name === 'Müzik Odası');
                const communityRooms = rooms
                  .filter(r => r.id > 0 && r.name !== 'Ana Salon' && r.name !== 'Müzik Odası')
                  .slice()
                  .sort((a, b) => a.id - b.id);
                const searchResults = roomSearchResults;
                const reduce = settings.reducedMotion;
                const goRoomPage = (n: number) => { if (n === roomPage) return; setRoomPage(n); };
                const tabs = [{ label: 'Ana Odalar', key: 0 }, { label: 'Topluluk Odaları', key: 1 }];

                const fixedPage = (
                  <div className="space-y-3 h-full overflow-y-auto custom-scrollbar pr-2 pb-2">
                    {fixedRooms.map((room) => renderRoomCard(room))}
                  </div>
                );

                const communityPage = (
                  <div className="flex flex-col h-full">
                    {/* Arama çubuğu */}
                    <div className="relative mb-3 shrink-0">
                      <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/30" />
                      <input
                        type="text"
                        value={roomSearchQuery}
                        onChange={(e) => setRoomSearchQuery(e.target.value)}
                        placeholder="İsim veya oda kodu ile ara..."
                        className="w-full bg-white/[0.03] border border-white/10 rounded-2xl pl-10 pr-9 py-3 text-white text-sm placeholder:text-white/25 outline-none focus:border-primary-main/50 transition-colors"
                      />
                      {roomSearchQuery && (
                        <button onClick={() => setRoomSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/30 hover:text-white transition-colors">
                          <X size={15} />
                        </button>
                      )}
                    </div>

                    {/* Sonuçlar / liste — her satirda 2 oda, kaydirdikca devam eder */}
                    <div className="flex-1 overflow-y-auto custom-scrollbar pr-2 pb-2">
                      {searchResults !== null ? (
                        isSearching ? (
                          <div className="text-center py-6 text-white/30 text-[12px]">Aranıyor...</div>
                        ) : searchResults.length === 0 ? (
                          <div className="text-center py-6 text-white/30 text-[12px] px-2">
                            Sonuç bulunamadı. Gizli bir oda için tam kodu girmelisin.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 content-start">
                            {searchResults.map((room) => renderRoomCard(room, { showMeta: true }))}
                          </div>
                        )
                      ) : communityRooms.length === 0 ? (
                        <div className="text-center py-6 text-white/30 text-[12px] px-2">
                          Henüz topluluk odası yok. İlk odayı sen oluştur!
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 content-start">
                          {communityRooms.map((room) => renderRoomCard(room, { showMeta: true }))}
                        </div>
                      )}
                    </div>
                  </div>
                );

                return (
                  <>
                    {/* Segment kontrol — arkada kayan mor hap (layoutId) */}
                    <div className="segmented flex p-1 mb-4 rounded-2xl shrink-0">
                      {tabs.map((t) => (
                        <button
                          key={t.key}
                          onClick={() => goRoomPage(t.key)}
                          className="relative flex-1 py-2 text-[13px] font-semibold rounded-xl transition-colors duration-200"
                          style={{ color: roomPage === t.key ? '#fff' : 'rgba(255,255,255,0.4)' }}
                        >
                          {roomPage === t.key && (
                            <motion.div
                              layoutId="roomTabPill"
                              className="absolute inset-0 rounded-xl"
                              style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-fill-end))', boxShadow: '0 6px 20px -4px rgba(var(--accent-rgb),0.55), inset 0 1px 0 rgba(255,255,255,0.2)' }}
                              transition={reduce ? { duration: 0 } : spring.snappy}
                            />
                          )}
                          <span className="relative z-10">{t.label}</span>
                        </button>
                      ))}
                    </div>

                    {/* İçerik: iki sayfa da yerinde durur, ray yalnizca
                        translateX ile kayar. Unmount/popLayout yok — cikan
                        sayfa akistan kopmadigi icin yerlesim hic bozulmaz,
                        transform animasyonu da tamamen compositor'da. */}
                    <div ref={roomPagerRef} className="relative flex-1 min-h-[40dvh] md:min-h-0 overflow-hidden">
                      <motion.div
                        className="flex h-full"
                        initial={false}
                        animate={{ x: roomPage === 0 ? '0%' : '-100%' }}
                        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 32, mass: 0.9 }}
                      >
                        <div
                          className="w-full h-full shrink-0 flex flex-col"
                          aria-hidden={roomPage !== 0}
                          style={{ pointerEvents: roomPage === 0 ? 'auto' : 'none' }}
                        >
                          {fixedPage}
                        </div>
                        <div
                          className="w-full h-full shrink-0 flex flex-col"
                          aria-hidden={roomPage !== 1}
                          style={{ pointerEvents: roomPage === 1 ? 'auto' : 'none' }}
                        >
                          {communityPage}
                        </div>
                      </motion.div>
                    </div>

                    {/* Sayfa göstergesi: alta iki nokta (swipe ipucu) */}
                    <div className="flex items-center justify-center gap-2 pt-3 shrink-0">
                      {tabs.map((t) => (
                        <button key={t.key} onClick={() => goRoomPage(t.key)} className="group py-1" title={t.label} aria-label={t.label}>
                          <div className={`h-1.5 rounded-full transition-all duration-300 ${roomPage === t.key ? 'w-5 bg-primary-main' : 'w-1.5 bg-white/20 group-hover:bg-white/40'}`} />
                        </button>
                      ))}
                    </div>
                  </>
                );
              })()}

              <div className="text-center pt-3 shrink-0">
                <span className="text-[13px]" style={{ color: 'rgba(255,255,255,0.25)' }}>Yeni bir oda mı açmak istiyorsun? </span>
                <button onClick={() => setIsCreateRoomModalOpen(true)}
                  className="text-[13px] font-semibold cursor-pointer transition-colors duration-200 hover:text-white"
                  style={{ color: 'rgba(var(--accent-rgb),0.8)' }}>
                  Tıkla
                </button>
              </div>
            </motion.div>
          )}
        </div>

        {/* MADE BY EFECAN — auth ekranlarında sol panelin altında gösterilir */}
        {authState === 'rooms' && (
          <div className="mt-auto pt-4 flex items-center justify-center pointer-events-none w-full">
            <span
              className="text-[10px] font-bold tracking-[0.3em] uppercase opacity-60 mix-blend-screen"
              style={{
                fontFamily: "'Orbitron', sans-serif",
                color: '#F8FAFC',
                textShadow: '0 0 5px rgba(var(--accent-rgb),0.8), 0 0 10px rgba(var(--accent-rgb),0.6)'
              }}>
              MADE BY EFECAN
            </span>
          </div>
        )}
      </motion.div>

      {/* Mobil auth footer — sol panel mobilde gizli olduğu için kartın altında */}
      {authState !== 'rooms' && (
        <div className="md:hidden flex items-center justify-center pt-1 pb-2 pointer-events-none">
          <span
            className="text-[10px] font-bold tracking-[0.3em] uppercase opacity-60 mix-blend-screen"
            style={{
              fontFamily: "'Orbitron', sans-serif",
              color: '#F8FAFC',
              textShadow: '0 0 5px rgba(var(--accent-rgb),0.8), 0 0 10px rgba(var(--accent-rgb),0.6)'
            }}>
            MADE BY EFECAN
          </span>
        </div>
      )}

      {authState === 'rooms' && (
        <div className="stagger-col hidden md:flex md:flex-col gap-4 md:shrink-0 md:w-[260px] lg:w-[300px] md:max-h-[calc(100vh-40px)] min-h-0">
          {/* Sunucularim: varsayilan kapali — baslik her zaman gorunur, liste
              tiklandiginda acilir ve ancak o zaman yuklenir. */}
          <div className={`glass-panel overflow-hidden flex flex-col p-0 relative ${isServersOpen ? 'flex-1 min-h-0' : 'shrink-0'}`}>
            <MyServersPanel
              open={isServersOpen}
              onToggle={() => setIsServersOpen(o => !o)}
              unreadByRoom={unread.byRoom}
              refreshSignal={rooms.length + serverListVersion * 1000}
              onSelectRoom={(r) => {
                const full = rooms.find(x => x.id === r.id);
                handleJoinRoom(full ?? { id: r.id, name: r.name, type: 'text', description: r.description, createdBy: '', createdAt: new Date().toISOString(), isPrivate: r.isPrivate, roomCode: r.roomCode });
              }}
            />
          </div>

          {/* Tarih & Saat — kısa pencerelerde yer Notlar'a kalsın diye gizlenir */}
          <div className="shrink-0 [@media(max-height:760px)]:hidden">
            <ClockPanel />
          </div>

          {/* Son Aktiviteler — oda kurulma/silinme akışı */}
          {/* Sade modda Son Aktiviteler ve Notlar gizlenir */}
          {!settings.simpleMode && <ActivityFeed rooms={rooms} />}

          {/* Notlar — kısa not ve tarihli oylama akışı; kalan yüksekliği doldurur */}
          {!settings.simpleMode && <NotesFeed username={username} userId={userId} className="flex-1 min-h-[160px]" />}

          {/* Sağ Alt Bölme — Sosyal İkonlar */}
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2, type: 'spring', stiffness: 260, damping: 28 }}
            className="shrink-0 flex items-center justify-center gap-3 p-4 glass-panel">
            <a href="https://github.com/efecanefee" target="_blank" rel="noopener noreferrer"
               className="p-3 rounded-2xl bg-bg-surface/80 border border-white/10 text-white/70 hover:text-white hover:bg-bg-surface hover:border-primary-main/50 hover:shadow-[0_0_15px_rgba(var(--accent-rgb),0.6)] transition-all duration-300">
              <Github size={20} />
            </a>
            <a href="https://www.linkedin.com/in/efecanefee/" target="_blank" rel="noopener noreferrer"
               className="p-3 rounded-2xl bg-bg-surface/80 border border-white/10 text-white/70 hover:text-white hover:bg-bg-surface hover:border-[#0a66c2]/50 hover:shadow-[0_0_15px_rgba(10,102,194,0.6)] transition-all duration-300">
              <Linkedin size={20} />
            </a>
            <a href="https://www.instagram.com/efecan.efeee/" target="_blank" rel="noopener noreferrer"
               className="p-3 rounded-2xl bg-bg-surface/80 border border-white/10 text-white/70 hover:text-white hover:bg-bg-surface hover:border-[#e1306c]/50 hover:shadow-[0_0_15px_rgba(225,48,108,0.6)] transition-all duration-300">
              <Instagram size={20} />
            </a>
          </motion.div>
        </div>
      )}

      </div>

      {/* Removed external MADE BY EFECAN */}
      {/* Notlar (yalnızca mobil) — oda listesinin altında, sosyal ikonların üstünde */}
      {authState === 'rooms' && !settings.simpleMode && (
        <div className="md:hidden relative z-10 w-full max-w-[400px] mt-4">
          <NotesFeed username={username} userId={userId} className="max-h-[75vh]" />
        </div>
      )}
      {/* Sosyal Medya İkonları (yalnızca mobil) — sabit değil, içerik akışında en altta */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3, duration: 0.3 }}
        className="md:hidden flex flex-row justify-center gap-3 mt-4 mb-2 w-full">
        <a href="https://github.com/efecanefee" target="_blank" rel="noopener noreferrer" 
           className="p-3 rounded-2xl bg-bg-surface/80 border border-white/10 text-white/70 hover:text-white hover:bg-bg-surface hover:border-primary-main/50 hover:shadow-[0_0_15px_rgba(var(--accent-rgb),0.6)] transition-all duration-300">
          <Github size={20} />
        </a>
        <a href="https://www.linkedin.com/in/efecanefee/" target="_blank" rel="noopener noreferrer" 
           className="p-3 rounded-2xl bg-bg-surface/80 border border-white/10 text-white/70 hover:text-white hover:bg-bg-surface hover:border-[#0a66c2]/50 hover:shadow-[0_0_15px_rgba(10,102,194,0.6)] transition-all duration-300">
          <Linkedin size={20} />
        </a>
        <a href="https://www.instagram.com/efecan.efeee/" target="_blank" rel="noopener noreferrer" 
           className="p-3 rounded-2xl bg-bg-surface/80 border border-white/10 text-white/70 hover:text-white hover:bg-bg-surface hover:border-[#e1306c]/50 hover:shadow-[0_0_15px_rgba(225,48,108,0.6)] transition-all duration-300">
          <Instagram size={20} />
        </a>
      </motion.div>

      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        showLastSeen={myShowLastSeen}
        onUpdatePrivacy={handleUpdatePrivacy}
      />
    </div>
    </>
  );
}

export default App;

