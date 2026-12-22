import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import signalrService from '../services/signalrService';
import { usePinnedMessages } from '../hooks/usePinnedMessages';
import PinnedMessagesButton from './PinnedMessagesButton';
import MessageSearchButton, { type MessageSearchFilters } from './MessageSearchButton';
import PingBadge, { SignalBars } from './PingBadge';
import SpeakingBars from './SpeakingBars';
import SpeakingAura from './SpeakingAura';
import { usePeerPings, useServerPing } from '../hooks/usePing';
import { useAudioNotifications } from '../hooks/useAudioNotifications';
import { Settings, LogOut, Send, Volume2, Mic, MicOff, VolumeX, Volume1, Camera, CameraOff, Monitor, MonitorOff, X, Code, Smile, Paperclip, Pencil, FileText, Reply, Users, Music2, Youtube, ListPlus, Maximize2, Minimize2, PictureInPicture2, Pin, Headphones, HeadphoneOff, Plus } from 'lucide-react';
import PastedImagePreview from './PastedImagePreview';
import { usePastedImage } from '../hooks/usePastedImage';
import { useWebRTC } from '../hooks/useWebRTC';
import { useKeybinds } from '../hooks/useKeybinds';
import { useStickToBottom } from '../hooks/useStickToBottom';
import { motion, AnimatePresence } from 'framer-motion';
import { messageMotion, voiceMemberMotion } from '../utils/motion';
import type { Variants } from 'framer-motion';
import EmojiPicker from './EmojiPicker';
import GifPicker from './GifPicker';
import SoundboardPanel from './SoundboardPanel';
import YoutubePlayerPanel from './YoutubePlayerPanel';
import { useElementFullscreen } from '../hooks/useElementFullscreen';
import MessageFileAttachment from './MessageFileAttachment';
import InlineMessageEditor from './InlineMessageEditor';
import TypingIndicator from './TypingIndicator';
import EditedTag from './EditedTag';
import LinkPreviews from './LinkPreviews';
import UserPopoverCard, { type PopoverUser } from './UserPopoverCard';
import PopoverPortal from './PopoverPortal';
import RoomSettingsModal from './RoomSettingsModal';
import { useSettings } from '../contexts/SettingsContext';
import { playSelfLeaveSound } from '../utils/sound';
import { renderAvatar } from '../constants/avatars';
import { roomApi } from '../services/roomApi';
import { roleBadgeEmoji, sortByRole, roleRank } from '../utils/roles';
import { applySinkId } from '../utils/audioOutput';
import { voiceControls, useVoiceControls } from '../utils/voiceControls';
import { parseMentions, containsMention, getActiveMentionQuery } from '../utils/mentions';
import { renderMarkdown } from '../utils/markdown';
import { useRoomExtras } from '../hooks/useRoomExtras';
import { useSlowMode } from '../hooks/useSlowMode';
import { withCustomEmojis } from '../utils/customEmoji';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL, uploadErrorMessage } from '../utils/uploadLimits';
import { useChatPrefs, isMuted as isChatMuted, isBlockedUsername, roomMuteKey } from '../utils/chatPrefs';
import MuteMenuButton from './MuteMenuButton';
import SavedMessagesButton from './SavedMessagesButton';
import SaveMessageButton from './SaveMessageButton';
import BlockedMessageStub from './BlockedMessageStub';
import MentionAutocomplete from './MentionAutocomplete';
import { notify } from '../utils/browserNotifications';
import { getLastRead, setLastRead } from '../utils/lastRead';
import ReactionChips, { type ReactionGroup } from './ReactionChips';
import { haptic } from '../utils/haptics';

interface ChatRoomProps {
    username: string;
    avatarId?: string;
    roomId: string;
    roomDbId: number;
    myUserId: string;
    roomDescription?: string;
    onLeave: () => void;
    onOpenDM?: (user: PopoverUser) => void;
    onOpenProfile?: () => void;
}

interface Message {
    id: number;
    serverId?: number;
    username: string;
    avatarId?: string;
    text: string;
    type: 'message' | 'system';
    pending?: boolean;
    timestamp: number;
    isEdited?: boolean;
    fileUrl?: string;
    fileName?: string;
    replyToId?: number;
    reactions?: ReactionGroup[];
}

type UserStatus = 'online' | 'away' | 'busy' | 'music';
const STATUS_LABELS: Record<UserStatus, string> = {
    online: 'Çevrimiçi',
    away: 'Uzakta',
    busy: 'Meşgul',
    music: 'Müzik Dinliyor',
};
const STATUS_COLORS: Record<UserStatus, string> = {
    online: 'bg-emerald-500',
    away: 'bg-yellow-400',
    busy: 'bg-red-500',
    music: 'bg-purple-500',
};

const TrackAudio: React.FC<{ track: MediaStreamTrack; volume: number; sinkId: string }> = ({ track, volume, sinkId }) => {
    const audioRef = useRef<HTMLAudioElement>(null);
    const stream = useMemo(() => new MediaStream([track]), [track]);
    useEffect(() => { if (audioRef.current) audioRef.current.srcObject = stream; }, [stream]);
    useEffect(() => { if (audioRef.current) audioRef.current.volume = volume; }, [volume]);
    useEffect(() => { applySinkId(audioRef.current, sinkId); }, [sinkId, stream]);
    return <audio ref={audioRef} autoPlay />;
};

// Bir kişinin tüm ses track'leri (mikrofon + varsa ekran sesi) — her biri ayrı
// <audio>'da çalar; tek elemana birden fazla ses track'i verince tarayıcı
// yalnızca birini çalabiliyor.
const AudioPlayer: React.FC<{ stream: MediaStream; volume: number; sinkId: string }> = ({ stream, volume, sinkId }) => (
    <>
        {stream.getAudioTracks().map(t => <TrackAudio key={t.id} track={t} volume={volume} sinkId={sinkId} />)}
    </>
);

// Kişinin her video track'i (kamera ve ekran aynı anda olabilir) ayrı oynatıcıda
const RemoteVideoTracks: React.FC<{
    stream: MediaStream;
    label: string;
    volume?: number;
    onVolumeChange?: (v: number) => void;
}> = ({ stream, label, volume, onVolumeChange }) => {
    const videoTracks = stream.getVideoTracks();
    const streams = useMemo(
        () => videoTracks.map(t => ({ id: t.id, stream: new MediaStream([t]) })),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [videoTracks.map(t => t.id).join(',')]
    );
    return (
        <>
            {streams.map((v, i) => (
                <RemoteVideoPlayer key={v.id} stream={v.stream} label={i === 0 ? label : `${label} (${i + 1})`}
                    volume={volume} onVolumeChange={onVolumeChange} />
            ))}
        </>
    );
};

const RemoteVideoPlayer: React.FC<{
    stream: MediaStream;
    label: string;
    volume?: number;                          // kişi başı ses (AudioPlayer üzerinden çalar)
    onVolumeChange?: (v: number) => void;
}> = ({ stream, label, volume, onVolumeChange }) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const { isFullscreen, controlsHidden, toggle: toggleFullscreen, poke } = useElementFullscreen(containerRef, videoRef);

    useEffect(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
    }, [stream]);

    const togglePiP = async () => {
        try {
            if (document.pictureInPictureElement === videoRef.current) {
                await document.exitPictureInPicture();
            } else {
                await videoRef.current?.requestPictureInPicture();
            }
        } catch { /* PiP desteklenmiyor olabilir */ }
    };

    // Track değişimlerini dinle — video track eklenince/silinince re-render
    const [hasVideo, setHasVideo] = useState(() => stream.getVideoTracks().some(t => t.enabled && t.readyState === 'live'));

    useEffect(() => {
        const checkTracks = () => {
            setHasVideo(stream.getVideoTracks().some(t => t.enabled && t.readyState === 'live'));
        };
        stream.addEventListener('addtrack', checkTracks);
        stream.addEventListener('removetrack', checkTracks);
        // Track ended event'ini de dinle
        stream.getVideoTracks().forEach(t => t.addEventListener('ended', checkTracks));
        return () => {
            stream.removeEventListener('addtrack', checkTracks);
            stream.removeEventListener('removetrack', checkTracks);
        };
    }, [stream]);

    if (!hasVideo) return null;

    return (
        <div ref={containerRef} tabIndex={0}
            onDoubleClick={toggleFullscreen}
            onMouseMove={poke}
            onKeyDown={e => { if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); } }}
            className={`group/video relative w-full h-full flex justify-center items-center overflow-hidden bg-black focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-main ${isFullscreen ? '' : 'rounded-xl border border-border-main'} ${controlsHidden ? 'cursor-none' : ''}`}
            title={isFullscreen ? undefined : 'Çift tıkla: tam ekran'}>
            {/* Ses AudioPlayer'dan gelir — video muted, çift ses olmaz */}
            <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain" />

            {/* Tam ekranda üst şerit: kim paylaşıyor + nasıl çıkılır */}
            {isFullscreen && (
                <div className={`absolute top-0 inset-x-0 px-5 py-4 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent text-white transition-opacity duration-300 ${controlsHidden ? 'opacity-0' : 'opacity-100'}`}>
                    <span className="flex items-center gap-2 text-sm font-semibold">
                        <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" aria-hidden />
                        {label}
                    </span>
                    <span className="text-xs text-white/70">Çıkmak için <kbd className="px-1.5 py-0.5 rounded bg-white/15 font-mono text-[11px]">Esc</kbd></span>
                </div>
            )}
            {!isFullscreen && (
                <div className="absolute bottom-2 left-2 px-2 py-1 bg-black/60 text-white text-xs rounded-lg backdrop-blur-sm flex items-center gap-1.5">
                    {label}
                </div>
            )}

            {/* Meet tarzı kontroller: ses / PiP / tam ekran. Dokunmatikte hep görünür */}
            <div onDoubleClick={e => e.stopPropagation()} className={`absolute flex items-center gap-1.5 transition-opacity duration-200 ${isFullscreen ? 'bottom-6 left-1/2 -translate-x-1/2 px-2 py-2 rounded-2xl bg-black/60 backdrop-blur-md' : 'bottom-2 right-2'} ${
                controlsHidden ? 'opacity-0 pointer-events-none' : isFullscreen ? 'opacity-100' : 'opacity-90 group-hover/video:opacity-100'}`}>
                {onVolumeChange && (
                    <div className="flex items-center gap-1.5 px-2 py-1.5 bg-black/60 rounded-lg backdrop-blur-sm">
                        {(volume ?? 1) === 0
                            ? <VolumeX size={14} className="text-red-400 shrink-0 cursor-pointer" onClick={() => onVolumeChange(1)} />
                            : <Volume2 size={14} className="text-white shrink-0 cursor-pointer" onClick={() => onVolumeChange(0)} />}
                        <input
                            type="range" min="0" max="1" step="0.01" value={volume ?? 1}
                            onChange={e => onVolumeChange(parseFloat(e.target.value))}
                            className={`${isFullscreen ? 'w-28' : 'w-16'} accent-white cursor-pointer`}
                            title="Ses seviyesi"
                        />
                    </div>
                )}
                <button onClick={togglePiP} title="Küçük pencerede izle (PiP)"
                    className="p-1.5 bg-black/60 hover:bg-black/80 text-white rounded-lg backdrop-blur-sm cursor-pointer">
                    <PictureInPicture2 size={isFullscreen ? 18 : 14} />
                </button>
                <button onClick={toggleFullscreen} title={isFullscreen ? 'Tam ekrandan çık (F)' : 'Tam ekran (F)'}
                    className="p-1.5 bg-black/60 hover:bg-black/80 text-white rounded-lg backdrop-blur-sm cursor-pointer">
                    {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={14} />}
                </button>
            </div>
        </div>
    );
};

const ChatRoom: React.FC<ChatRoomProps> = ({ username, avatarId = 'default', roomId, roomDbId, myUserId, roomDescription, onLeave, onOpenDM, onOpenProfile }) => {
    const [messages, setMessages] = useState<Message[]>([]);
    const [usersInRoom, setUsersInRoom] = useState<{ connectionId: string; username: string; avatarId?: string; userId?: string; role?: string }[]>([]);
    const [popoverUserConnId, setPopoverUserConnId] = useState<string | null>(null);
    const [popoverAnchor, setPopoverAnchor] = useState<DOMRect | null>(null);

    // Rol sistemi (Özellik 6): mevcut kullanıcının bu odadaki rolü + yönetim işlemleri
    const myRole = usersInRoom.find(u => u.userId === myUserId)?.role;
    const canManageRoom = roleRank(myRole) >= 1; // owner veya moderator
    const sortedUsers = [...usersInRoom].sort(sortByRole);
    const [showRoomSettings, setShowRoomSettings] = useState(false);
    // Sunucu emojileri + yavaş mod (sistem odalarında boş/kapalı)
    const roomExtras = useRoomExtras(roomDbId);
    // Sunucu geri çevirdiyse son gönderdiğim (henüz onaylanmamış) mesajı kaldır
    const slowMode = useSlowMode(roomExtras.effectiveSlowMode, roomId, () => {
        setMessages(prev => {
            for (let i = prev.length - 1; i >= 0; i--) {
                if (prev[i].username === username && prev[i].type === 'message' && !prev[i].serverId)
                    return [...prev.slice(0, i), ...prev.slice(i + 1)];
            }
            return prev;
        });
    });

    const handleSetModerator = async (uId: string, make: boolean) => {
        setPopoverUserConnId(null);
        try { await roomApi.setRole(roomDbId, uId, make ? 'moderator' : 'member'); }
        catch (e) { alert(e instanceof Error ? e.message : 'İşlem başarısız.'); }
    };
    const handleKickUser = async (uId: string) => {
        setPopoverUserConnId(null);
        try { await roomApi.kick(roomDbId, uId); }
        catch (e) { alert(e instanceof Error ? e.message : 'İşlem başarısız.'); }
    };
    const handleBanUser = async (uId: string) => {
        if (!window.confirm('Bu kullanıcıyı odadan yasaklamak istediğine emin misin?')) return;
        setPopoverUserConnId(null);
        try { await roomApi.ban(roomDbId, uId); }
        catch (e) { alert(e instanceof Error ? e.message : 'İşlem başarısız.'); }
    };
    const [messageInput, setMessageInput] = useState('');
    const [masterVolume, setMasterVolume] = useState(1.0);
    const [userVolumes, setUserVolumes] = useState<Record<string, number>>({});
    const [showDeviceMenu, setShowDeviceMenu] = useState(false);
    const [myStatus, setMyStatus] = useState<UserStatus>('online');
    const [showStatusMenu, setShowStatusMenu] = useState(false);
    const { settings, updateSettings } = useSettings();
    // Mobilde üye listesi masaüstündeki gibi yan panelde değil, kayan çekmecede açılır.
    const [showMobileMembers, setShowMobileMembers] = useState(false);
    const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
    const [isTyping, setIsTyping] = useState(false);
    // Yalnizca sekme basligini beslediginden ref: state olsaydi her gelen
    // mesajda bu bilesen bos yere yeniden render olurdu.
    const unreadCount = useRef(0);
    const isPageVisible = useRef(true);
    const originalTitle = useRef(document.title);
    // Pagination
    const [displayCount, setDisplayCount] = useState(50);
    const chatScrollRef = useRef<HTMLDivElement>(null);
    const localVideoRef = useRef<HTMLVideoElement>(null);
    const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Gelen "yazıyor" sinyalleri: kullanıcı başına 3sn'lik silme zamanlayıcısı
    const roomTypingTimeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
    // @mention autocomplete
    const [mentionQuery, setMentionQuery] = useState<{ start: number; query: string } | null>(null);
    const [mentionIndex, setMentionIndex] = useState(0);
    // "Yeni Mesajlar" ayracının üstünde duracağı mesajın id'si (history'den)
    const [firstUnreadId, setFirstUnreadId] = useState<number | null>(null);
    // Hangi mesajın hızlı emoji paleti açık (msg.id)
    const [reactionPickerFor, setReactionPickerFor] = useState<number | null>(null);
    const chatPrefs = useChatPrefs();
    // Engellenen kullanıcıların tek tek "Göster" denen mesajları
    const [revealedBlocked, setRevealedBlocked] = useState<Set<number>>(() => new Set());
    const messageIdCounter = useRef(0);
    // Emoji picker
    const [showEmojiPicker, setShowEmojiPicker] = useState(false);
    const [showGifPicker, setShowGifPicker] = useState(false);
    // Mesaj düzenleme
    const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
    const [editText, setEditText] = useState('');
    const [replyingToMessage, setReplyingToMessage] = useState<Message | null>(null);
    // Dosya yükleme
    const [isDragging, setIsDragging] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const pastedImage = usePastedImage();
    const fileInputRef = useRef<HTMLInputElement>(null);
    // Diğer kullanıcıların mute durumu
    const [mutedUsers, setMutedUsers] = useState<Record<string, boolean>>({});
    // Diğer kullanıcıların sağırlaştırma durumu
    const [deafenedUsers, setDeafenedUsers] = useState<Record<string, boolean>>({});
    const [isTalking, setIsTalking] = useState(false);
    const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5098';

    const {
        localStream, remoteStreams, isMuted, setMicEnabled, isReady,
        localVideoStream, screenStream,
        isCameraOn, isScreenSharing,
        toggleCamera, toggleScreenShare,
        hasScreenAudio, isScreenAudioOn, toggleScreenAudio,
        audioInputs, audioOutputs,
        selectedMicId, selectedOutputId,
        switchMicrophone, setSelectedOutputId,
        speakingUsers, connectionIssues,
        getMicLevel, getPeers,
    } = useWebRTC();
    const { micBlocked, deafened } = useVoiceControls();
    // Odaya (yeniden) girince güncel durumu tekrar bildirmek için — SignalR
    // effect'inin dep dizisine girmesinler diye ref.
    const isMutedRef = useRef(isMuted);
    useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);
    const deafenedRef = useRef(deafened);
    useEffect(() => { deafenedRef.current = deafened; }, [deafened]);

    // Ping: kişilere (WebRTC) ve sunucuya gidiş-dönüş süresi
    const peerPings = usePeerPings(getPeers, isReady);
    const serverPing = useServerPing(isReady);

    const { playJoinSound, playLeaveSound, playMuteSound, playUnmuteSound, playSendSound, playReceiveSound } = useAudioNotifications();

    // Oda içi gürültü kapısı çubuğu: cihaz menüsü açıkken aktif kapının
    // seviyesini oku (Ayarlar'daki gibi ek mikrofon stream'i AÇMADAN).
    const [inRoomMicLevel, setInRoomMicLevel] = useState(0);
    useEffect(() => {
        if (!showDeviceMenu || !settings.noiseGateEnabled) { setInRoomMicLevel(0); return; }
        let raf = 0;
        const loop = () => { setInRoomMicLevel(getMicLevel()); raf = requestAnimationFrame(loop); };
        loop();
        return () => cancelAnimationFrame(raf);
    }, [showDeviceMenu, settings.noiseGateEnabled, getMicLevel]);

    // ===== Soundboard + YouTube (yalnızca Ana Salon) =====
    const isAnaSalon = roomId === 'Ana Salon';
    const [showSoundboard, setShowSoundboard] = useState(false);
    const [showYoutubeInput, setShowYoutubeInput] = useState(false);
    const [showMoreTools, setShowMoreTools] = useState(false);
    const [youtubeUrlInput, setYoutubeUrlInput] = useState('');
    // SignalR effect'inin dep dizisine girmesinler diye ref üzerinden okunurlar
    const masterVolumeRef = useRef(masterVolume);
    useEffect(() => { masterVolumeRef.current = masterVolume; }, [masterVolume]);
    // Soundboard kendi seviyesiyle calar; calan ses de ayar degisince aninda kisilir
    const soundboardVolumeRef = useRef(settings.soundboardVolume);
    useEffect(() => {
        soundboardVolumeRef.current = settings.soundboardVolume;
        if (soundboardAudioRef.current) soundboardAudioRef.current.volume = Math.min(1, masterVolume * settings.soundboardVolume);
    }, [settings.soundboardVolume, masterVolume]);
    // Giriş sesi: odaya girince soundboard'dan seçilen ses bir kez herkese çalar.
    // Yalnızca soundboard yayınını (PlaySound) kullanır, ses bağlantısına dokunmaz.
    const entrySoundRef = useRef({ url: settings.entrySoundUrl, name: settings.entrySoundName });
    useEffect(() => { entrySoundRef.current = { url: settings.entrySoundUrl, name: settings.entrySoundName }; }, [settings.entrySoundUrl, settings.entrySoundName]);
    const entrySoundPlayedRef = useRef(false);
    // Sağırken çalan soundboard sesi de duyulmasın
    useEffect(() => {
        if (soundboardAudioRef.current) soundboardAudioRef.current.muted = deafened;
    }, [deafened]);
    const outputIdRef = useRef(selectedOutputId);
    useEffect(() => { outputIdRef.current = selectedOutputId; }, [selectedOutputId]);
    // Üst üste binmesin diye çalan son soundboard sesi
    const soundboardAudioRef = useRef<HTMLAudioElement | null>(null);

    const handleStartYoutube = async () => {
        const match = youtubeUrlInput.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
        if (!match) {
            alert('Geçerli bir YouTube linki yapıştır.');
            return;
        }
        try {
            await signalrService.startYoutube(roomId, match[1], 'video');
        } catch (err) {
            console.error('YouTube başlatma hatası:', err);
            alert('Başlatılamadı. Backend güncel değilse bir süre sonra tekrar dene.');
            return;
        }
        setYoutubeUrlInput('');
        setShowYoutubeInput(false);
    };

    // Linki kuyruğa ekle (çalan yoksa hub direkt başlatır)
    const handleEnqueueYoutube = async () => {
        const match = youtubeUrlInput.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
        if (!match) {
            alert('Geçerli bir YouTube linki yapıştır.');
            return;
        }
        try {
            await signalrService.enqueueYoutube(roomId, match[1]);
        } catch (err) {
            console.error('Kuyruğa ekleme hatası:', err);
            alert('Kuyruğa eklenemedi. Backend güncel değilse bir süre sonra tekrar dene.');
            return;
        }
        setYoutubeUrlInput('');
        setShowYoutubeInput(false);
    };

    // SignalR event'leri
    useEffect(() => {
        if (!isReady) return;
        let isMounted = true;

        const handleUserJoined = (u: string, connId: string) => {
            if (!isMounted) return;
            playJoinSound();
            setMessages(prev => [...prev, { id: ++messageIdCounter.current, username: 'System', text: `${u} odaya katıldı.`, type: 'system', timestamp: Date.now() }]);
            setUsersInRoom(prev => prev.find(x => x.connectionId === connId) ? prev : [...prev, { username: u, connectionId: connId }]);
        };

        const handleUserLeft = (u: string, connId: string) => {
            if (!isMounted) return;
            playLeaveSound();
            setMessages(prev => [...prev, { id: ++messageIdCounter.current, username: 'System', text: `${u} odadan ayrıldı.`, type: 'system', timestamp: Date.now() }]);
            setUsersInRoom(prev => prev.filter(x => x.connectionId !== connId));
            setTypingUsers(prev => { const n = new Set(prev); n.delete(u); return n; });
        };

        const handleReceiveMessage = (u: string, senderAvatarId: string, m: string, serverId: number, timestamp: number, replyToId?: number) => {
            if (!isMounted) return;
            if (u === username) {
                // Optimistic mesajın pending'ini kaldır, serverId'sini güncelle
                // Kelime filtresi kelimeleri • ile örtebilir (uzunluk aynı kalır)
                setMessages(prev => prev.map(msg =>
                    msg.pending && msg.username === username && (msg.text === m || (msg.text.length === m.length && m.includes('•')))
                        ? { ...msg, text: m, serverId: serverId || undefined, timestamp, pending: false }
                        : msg
                ));
                return;
            }
            playReceiveSound();
            setMessages(prev => [...prev, {
                id: timestamp, // serverId=0 gelirse timestamp'i geçici ID olarak kullan
                serverId: serverId || undefined,
                username: u,
                avatarId: senderAvatarId,
                text: m,
                type: 'message',
                timestamp,
                replyToId
            }]);
            setTypingUsers(prev => { const n = new Set(prev); n.delete(u); return n; });
        };

        const handleMessageIdAssigned = (timestamp: number, serverId: number) => {
            if (!isMounted) return;
            // Geçici timestamp ID'si ile gönderilmiş mesajın gerçek DB ID'sini güncelle
            setMessages(prev => prev.map(msg =>
                msg.timestamp === timestamp ? { ...msg, id: serverId, serverId } : msg
            ));
        };

        const handleRoomUsers = (usersDict: Record<string, { username: string; avatarId: string; userId?: string; role?: string }>) => {
            if (!isMounted) return;
            setUsersInRoom(Object.entries(usersDict || {}).map(([connId, data]) => ({ connectionId: connId, username: data.username, avatarId: data.avatarId, userId: data.userId, role: data.role })));
        };

        const handleRoomHistory = (history: { id: number; username: string; avatarId: string; text: string; timestamp: number; isEdited?: boolean; fileUrl?: string; fileName?: string; replyToId?: number; reactions?: ReactionGroup[] | null }[]) => {
            if (!isMounted) return;
            // Oda geçmişi JoinRoom'un sonunda gelir: artık odadayız, giriş sesi çalınabilir.
            // Yeniden bağlanmada tekrar çalmasın diye oda başına bir kez.
            const entry = entrySoundRef.current;
            if (roomId === 'Ana Salon' && entry.url && !entrySoundPlayedRef.current) {
                entrySoundPlayedRef.current = true;
                signalrService.playSound(roomId, entry.url, `${entry.name || 'ses'} (giriş sesi)`);
            }
            // "Yeni Mesajlar" ayracı: son okunandan yeni İLK yabancı mesaj —
            // bir kez hesaplanır, canlı mesajlarla kaymaz.
            const lastRead = getLastRead(roomId);
            const firstUnread = (history || []).find(m => m.timestamp > lastRead && m.username !== username);
            setFirstUnreadId(firstUnread ? firstUnread.id : null);
            setMessages((history || []).map(m => ({
                id: m.id,
                serverId: m.id,
                username: m.username,
                avatarId: m.avatarId,
                text: m.text,
                type: 'message' as const,
                timestamp: m.timestamp,
                isEdited: m.isEdited,
                fileUrl: m.fileUrl ?? undefined,
                fileName: m.fileName ?? undefined,
                replyToId: m.replyToId ?? undefined,
                reactions: m.reactions ?? undefined
            })));
        };

        // Bir mesajın tepki seti güncellendi (tam set gelir — idempotent)
        const handleReactionUpdated = (messageId: number, reactions: ReactionGroup[]) => {
            if (!isMounted) return;
            setMessages(prev => prev.map(m => m.serverId === messageId ? { ...m, reactions } : m));
        };

        const handleMessageDeleted = (messageId: number) => {
            if (!isMounted) return;
            setMessages(prev => prev.filter(m => m.serverId !== messageId));
        };

        const handleMessageEdited = (messageId: number, newText: string) => {
            if (!isMounted) return;
            setMessages(prev => prev.map(m =>
                m.serverId === messageId ? { ...m, text: newText, isEdited: true } : m
            ));
        };

        const handleReceiveFileMessage = (u: string, fileUrl: string, fileName: string, serverId: number, timestamp: number) => {
            if (!isMounted) return;
            if (u === username) {
                setMessages(prev => prev.map(msg =>
                    msg.pending && msg.username === username && msg.fileUrl === fileUrl
                        ? { ...msg, serverId: serverId || undefined, timestamp, pending: false }
                        : msg
                ));
                return;
            }
            playReceiveSound();
            setMessages(prev => [...prev, {
                id: timestamp,
                serverId: serverId || undefined,
                username: u,
                text: `[Dosya: ${fileName}]`,
                type: 'message',
                timestamp,
                fileUrl,
                fileName,
            }]);
        };

        const handleUserMuteChanged = (uName: string, connectionId: string, muted: boolean) => {
            if (!isMounted) return;
            console.log(`[WebRTC] UserMuteChanged alındı: ${uName} (${connectionId}) -> ${muted ? 'Muted' : 'Unmuted'}`);
            setMutedUsers(prev => ({ ...prev, [connectionId]: muted }));
        };

        const handleRoomMuteStates = (muteStates: Record<string, boolean>) => {
            if (!isMounted) return;
            setMutedUsers(muteStates);
            // Bu olay odaya her (yeniden) girişte gelir. Durumumuzu şimdi bildir:
            // bağlantı kurulmadan önce yapılan bildirim düşüyordu ve yenileme
            // sonrası sağırken diğerleri bunu hiç görmüyordu.
            signalrService.notifyMuteStatus(roomId, isMutedRef.current);
            signalrService.notifyDeafenStatus(roomId, deafenedRef.current);
        };

        const handleUserDeafenChanged = (_uName: string, connectionId: string, isDeafened: boolean) => {
            if (!isMounted) return;
            setDeafenedUsers(prev => ({ ...prev, [connectionId]: isDeafened }));
        };

        const handleRoomDeafenStates = (deafenStates: Record<string, boolean>) => {
            if (!isMounted) return;
            setDeafenedUsers(deafenStates);
        };

        // signalrService.onTyping?.(handleTyping);

        const handleForceDisconnect = (message: string) => {
            alert(message);
            onLeave();
            window.location.reload();
        };
        signalrService.onForceDisconnect(handleForceDisconnect);

        // ===== Rol sistemi (Özellik 6) =====
        let wasBanned = false;
        const handleMemberBanned = (_roomId: number, uId: string) => {
            if (uId === myUserId) wasBanned = true;
        };
        const handleMemberKicked = (_roomId: number, uId: string) => {
            if (!isMounted) return;
            if (uId === myUserId) {
                alert(wasBanned ? 'Bu odadan yasaklandınız.' : 'Odadan atıldınız.');
                onLeave();
            } else {
                setUsersInRoom(prev => prev.filter(u => u.userId !== uId));
            }
        };
        const handleMemberRoleChanged = (uId: string, role: string) => {
            if (!isMounted) return;
            setUsersInRoom(prev => prev.map(u => u.userId === uId ? { ...u, role } : u));
        };
        const handleJoinRejected = (reason: string) => {
            alert(reason === 'banned' ? 'Bu odaya girişiniz yasaklı.' : 'Odaya giriş reddedildi.');
            onLeave();
        };
        signalrService.onMemberBanned(handleMemberBanned);
        signalrService.onMemberKicked(handleMemberKicked);
        signalrService.onMemberRoleChanged(handleMemberRoleChanged);
        signalrService.onJoinRejected(handleJoinRejected);

        // ===== Soundboard (yalnızca Ana Salon) =====
        const handleSoundPlayed = (u: string, soundUrl: string, soundName: string) => {
            if (!isMounted) return;
            try {
                soundboardAudioRef.current?.pause();
                const audio = new Audio(soundUrl);
                audio.volume = Math.min(1, masterVolumeRef.current * soundboardVolumeRef.current);
                audio.muted = voiceControls.get().deafened;
                applySinkId(audio, outputIdRef.current);
                soundboardAudioRef.current = audio;
                audio.play().catch(() => { /* autoplay engellenmiş olabilir */ });
            } catch { /* geçersiz URL vb. — yoksay */ }
            setMessages(prev => [...prev, { id: ++messageIdCounter.current, username: 'System', text: `${u} bir ses çaldı: ${soundName} 🔊`, type: 'system', timestamp: Date.now() }]);
        };
        if (roomId === 'Ana Salon') signalrService.onSoundPlayed(handleSoundPlayed);

        // Oda içi "yazıyor..." — 3sn sinyal gelmezse listeden düş
        const handleRoomUserTyping = (u: string) => {
            if (!isMounted || u === username) return;
            setTypingUsers(prev => prev.has(u) ? prev : new Set(prev).add(u));
            const timeouts = roomTypingTimeoutsRef.current;
            const existing = timeouts.get(u);
            if (existing) clearTimeout(existing);
            timeouts.set(u, setTimeout(() => {
                timeouts.delete(u);
                setTypingUsers(prev => {
                    if (!prev.has(u)) return prev;
                    const next = new Set(prev);
                    next.delete(u);
                    return next;
                });
            }, 3000));
        };
        signalrService.onRoomUserTyping(handleRoomUserTyping);
        signalrService.onReactionUpdated(handleReactionUpdated);

        signalrService.onUserJoined(handleUserJoined);
        signalrService.onUserLeft(handleUserLeft);
        signalrService.onReceiveMessage(handleReceiveMessage);
        signalrService.onMessageIdAssigned(handleMessageIdAssigned);
        signalrService.onRoomUsers(handleRoomUsers);
        signalrService.onRoomHistory(handleRoomHistory);
        signalrService.onMessageDeleted(handleMessageDeleted);
        signalrService.onMessageEdited(handleMessageEdited);
        signalrService.onReceiveFileMessage(handleReceiveFileMessage);
        signalrService.onUserMuteChanged(handleUserMuteChanged);
        signalrService.onRoomMuteStates(handleRoomMuteStates);
        signalrService.onUserDeafenChanged(handleUserDeafenChanged);
        signalrService.onRoomDeafenStates(handleRoomDeafenStates);

        signalrService.startConnection(roomId, username);

        return () => {
            isMounted = false;
            signalrService.leaveRoom(roomId, username);
            // Odadan ayrıldığını duyulur kıl (eskiden sessizce kapanıyordu)
            playSelfLeaveSound();
            soundboardAudioRef.current?.pause();
            roomTypingTimeoutsRef.current.forEach(t => clearTimeout(t));
            roomTypingTimeoutsRef.current.clear();
            signalrService.offRoomUserTyping(handleRoomUserTyping);
            signalrService.offReactionUpdated(handleReactionUpdated);
            signalrService.offSoundPlayed(handleSoundPlayed);
            signalrService.offForceDisconnect(handleForceDisconnect);
            signalrService.offUserJoined(handleUserJoined);
            signalrService.offUserLeft(handleUserLeft);
            signalrService.offReceiveMessage(handleReceiveMessage);
            signalrService.offMessageIdAssigned(handleMessageIdAssigned);
            signalrService.offRoomUsers(handleRoomUsers);
            signalrService.offRoomHistory(handleRoomHistory);
            signalrService.offMessageDeleted(handleMessageDeleted);
            signalrService.offMessageEdited(handleMessageEdited);
            signalrService.offReceiveFileMessage(handleReceiveFileMessage);
            signalrService.offUserMuteChanged(handleUserMuteChanged);
            signalrService.offRoomMuteStates(handleRoomMuteStates);
            signalrService.offUserDeafenChanged(handleUserDeafenChanged);
            signalrService.offRoomDeafenStates(handleRoomDeafenStates);
            signalrService.offMemberBanned(handleMemberBanned);
            signalrService.offMemberKicked(handleMemberKicked);
            signalrService.offMemberRoleChanged(handleMemberRoleChanged);
            signalrService.offJoinRejected(handleJoinRejected);
        };
    }, [roomId, username, isReady, playJoinSound, playLeaveSound, playReceiveSound]);

    // Kamera önizleme
    useEffect(() => {
        if (localVideoRef.current && localVideoStream) localVideoRef.current.srcObject = localVideoStream;
    }, [localVideoStream]);

    // Mikrofon görselleştirme
    useEffect(() => {
        if (!localStream || isMuted) {
            setIsTalking(false);
            return;
        }
        let animationId: number;
        try {
            const audioCtx = new window.AudioContext();
            const source = audioCtx.createMediaStreamSource(localStream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            
            const checkAudioLevel = () => {
                analyser.getByteFrequencyData(dataArray);
                const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
                setIsTalking(avg > 10);
                animationId = requestAnimationFrame(checkAudioLevel);
            };
            checkAudioLevel();
        } catch (err) {
            console.error('[WebRTC] Analyser hatası:', err);
        }
        return () => { if (animationId) cancelAnimationFrame(animationId); };
    }, [localStream, isMuted]);

    // Mesaj kopyalama
    const handleCopyMessage = async (text: string, e: React.MouseEvent) => {
        try {
            await navigator.clipboard.writeText(text);
            const target = e.currentTarget as HTMLElement;
            target.classList.add('ring-2', 'ring-green-500', 'bg-green-500/10');
            setTimeout(() => {
                target.classList.remove('ring-2', 'ring-green-500', 'bg-green-500/10');
            }, 2000);
        } catch { /* pano erisimi yok */ }
    };

    // Ses testi
    const handleAudioTest = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const testAudio = new Audio();
            testAudio.srcObject = stream;
            testAudio.play();
            alert("Ses testi başladı. 5 saniye boyunca kendi sesinizi duyacaksınız.");
            setTimeout(() => {
                stream.getTracks().forEach(t => t.stop());
                alert("Ses testi bitti.");
            }, 5000);
        } catch {
            alert("Mikrofona erişilemedi.");
        }
    };

    // Sayfa görünürlüğü + tab title (bildirim izni ayarlardaki toggle'dan istenir)
    useEffect(() => {
        const handleVisibilityChange = () => {
            isPageVisible.current = !document.hidden;
            if (!document.hidden) {
                // Sekme aktif olunca unread sıfırla
                unreadCount.current = 0;
                document.title = originalTitle.current;
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, []);

    // Tab title ve tarayıcı bildirimi — yeni mesaj gelince (sekme gizliyken)
    useEffect(() => {
        if (messages.length === 0) return;
        const lastMsg = messages[messages.length - 1];
        if (lastMsg.type !== 'message' || lastMsg.username === username) return;

        if (document.hidden) {
            // Tab title güncelle
            unreadCount.current += 1;
            document.title = `(${unreadCount.current}) SandalyeciMetin`;

            const mentioned = containsMention(lastMsg.text, username);
            const silenced = isBlockedUsername(lastMsg.username, chatPrefs) || (!mentioned && isChatMuted(roomMuteKey(roomId), chatPrefs));
            if (settings.pushNotificationsEnabled && !silenced) {
                notify(mentioned ? `${lastMsg.username} seni etiketledi` : lastMsg.username, lastMsg.text, { tag: mentioned ? 'mention' : 'chat-message' });
            }
        }
    }, [messages, username, settings.pushNotificationsEnabled, chatPrefs, roomId]);

    // Görünürken gelen mesajlar okundu sayılır (ayraç bir sonraki girişte doğru olur)
    useEffect(() => {
        if (messages.length === 0) return;
        if (!document.hidden) setLastRead(roomId);
    }, [messages, roomId]);


    // Yazıyor bildirimi — isTyping true iken tekrar gönderilmez (~2sn throttle)
    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setMessageInput(e.target.value);
        // @mention autocomplete: caret'e göre aktif sorguyu çıkar
        const q = getActiveMentionQuery(e.target.value, e.target.selectionStart ?? e.target.value.length);
        setMentionQuery(q);
        setMentionIndex(0);
        if (!isTyping) {
            setIsTyping(true);
            signalrService.sendRoomTyping(roomId).catch(() => { /* bağlantı yoksa sessiz geç */ });
        }
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => setIsTyping(false), 2000);
    };

    // @mention adayları — odadaki bağlı kullanıcılar, kendim hariç
    const mentionCandidates = mentionQuery === null ? [] : usersInRoom
        .filter(u => u.username !== username && u.username.toLowerCase().startsWith(mentionQuery.query.toLowerCase()))
        .slice(0, 8)
        .map(u => ({ username: u.username, avatarId: u.avatarId }));

    // Seçilen adayı input'a yaz: "@ad " + kalan metin (caret hesabı sorgudan)
    const handleSelectMention = (selected: string) => {
        if (mentionQuery === null) return;
        const end = mentionQuery.start + 1 + mentionQuery.query.length;
        setMessageInput(`${messageInput.slice(0, mentionQuery.start)}@${selected} ${messageInput.slice(end)}`);
        setMentionQuery(null);
    };

    // Dropdown açıkken ok tuşları/Enter/Tab/Esc input'ta yakalanır
    const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Escape' && pastedImage.file && mentionQuery === null) { pastedImage.clear(); return; }
        // Boş kutuda ↑ = son mesajını düzenle (Discord kısayolu)
        if (e.key === 'ArrowUp' && !messageInput && mentionQuery === null) {
            const lastMine = [...messages].reverse().find(m => m.type === 'message' && m.username === username && m.serverId && !m.pending && !m.fileUrl);
            if (lastMine) { e.preventDefault(); handleStartEdit(lastMine); }
            return;
        }
        if (mentionQuery === null || mentionCandidates.length === 0) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIndex(i => (i + 1) % mentionCandidates.length); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIndex(i => (i - 1 + mentionCandidates.length) % mentionCandidates.length); }
        else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); handleSelectMention(mentionCandidates[mentionIndex].username); }
        else if (e.key === 'Escape') { setMentionQuery(null); }
    };

    // Optimistic UI — mesaj gönder
    // override: kutudaki metin yerine gönderilecek içerik (ör. seçilen GIF linki)
    const handleSendMessage = (e?: React.FormEvent, override?: string) => {
        e?.preventDefault();
        if (!(override ?? messageInput).trim() && !pastedImage.file) return;
        if (!slowMode.tryConsume()) return;
        if (override === undefined) {
            const pasted = pastedImage.take();
            if (pasted) handleFileUpload(pasted);
        }
        const raw = override ?? messageInput;
        if (!raw.trim()) return;
        const text = raw.trim();
        haptic();
        // Kendi mesajını gönderen yukarıdaysa da en alta iner
        scrollToBottom();

        // Anında ekrana yaz (optimistic)
        const tempId = ++messageIdCounter.current;
        setMessages(prev => [...prev, {
            id: tempId,
            username,
            avatarId,
            text,
            type: 'message',
            pending: true,
            timestamp: Date.now(),
            replyToId: replyingToMessage?.serverId || replyingToMessage?.id
        }]);

        playSendSound();
        if (override === undefined) setMessageInput('');
        setReplyingToMessage(null);

        // Backend'e gönder — SignalR confirm gelince pending kaldır
        signalrService.sendMessage(roomId, username, text, replyingToMessage?.serverId || replyingToMessage?.id);

        // Backend confirm gelince pending flag'i kaldır
        // (SignalR handleReceiveMessage'da kendi mesajını da alıyorsan aşağıdaki satırı sil)
        setTimeout(() => {
            setMessages(prev => prev.map(m => m.id === tempId ? { ...m, pending: false } : m));
        }, 500);
    };

    // Dosya yükleme
    const handleFileUpload = useCallback(async (file: File) => {
        if (file.size > MAX_UPLOAD_BYTES) {
            alert(`Dosya boyutu ${MAX_UPLOAD_LABEL}'ı geçemez.`);
            return;
        }
        setIsUploading(true);
        try {
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetch(`${API_BASE_URL}/api/upload`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
                body: formData,
            });
            if (!res.ok) throw new Error(await res.text());
            const data = await res.json();

            // Optimistic
            const tempId = ++messageIdCounter.current;
            const isImage = /\.(jpeg|jpg|gif|png|webp)$/i.test(file.name);
            setMessages(prev => [...prev, {
                id: tempId,
                username,
                avatarId,
                text: isImage ? '' : `[Dosya: ${file.name}]`,
                type: 'message',
                pending: true,
                timestamp: Date.now(),
                fileUrl: data.url,
                fileName: file.name,
            }]);
            playSendSound();

            // Backend'e gönder
            signalrService.sendFileMessage(roomId, username, data.url, file.name);
            setTimeout(() => {
                setMessages(prev => prev.map(m => m.id === tempId ? { ...m, pending: false } : m));
            }, 500);
        } catch (err) {
            console.error('Dosya yükleme hatası:', err);
            alert(uploadErrorMessage(err));
        }
        setIsUploading(false);
    }, [roomId, username, playSendSound, API_BASE_URL]);

    // Drag & drop
    const handleDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(true);
    }, []);
    const handleDragLeave = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
    }, []);
    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0 && slowMode.tryConsume()) handleFileUpload(files[0]);
    }, [handleFileUpload, slowMode]);
    const handleFileInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file && slowMode.tryConsume()) handleFileUpload(file);
        e.target.value = '';
    }, [handleFileUpload, slowMode]);

    // Mesaj düzenleme
    const handleStartEdit = useCallback((msg: Message) => {
        if (msg.serverId) {
            setEditingMessageId(msg.serverId);
            setEditText(msg.text);
        }
    }, []);
    const handleSaveEdit = useCallback(() => {
        const next = editText.trim();
        const original = messages.find(m => m.serverId === editingMessageId)?.text;
        // Boş ya da değişmemişse sunucuya gitmeden kapat
        if (editingMessageId && next && next !== original) {
            signalrService.editMessage(editingMessageId, next);
            setMessages(prev => prev.map(m =>
                m.serverId === editingMessageId ? { ...m, text: next, isEdited: true } : m
            ));
        }
        setEditingMessageId(null);
        setEditText('');
    }, [editingMessageId, editText, messages]);
    const handleCancelEdit = useCallback(() => {
        setEditingMessageId(null);
        setEditText('');
    }, []);

    // Emoji seçimi
    const handleEmojiSelect = useCallback((emoji: string) => {
        setMessageInput(prev => prev + emoji);
    }, []);

    // Sustur / sağırlaştır durumu lobideki kullanıcı kartıyla ortak
    const handleToggleMute = voiceControls.toggleMic;

    // Bas-konuş yalnızca bir tuş atanmışsa geçerli. Tuşu başka kısayola verince
    // pttKey boşalıyordu; PTT açık kalınca mikrofon hiçbir şekilde açılamıyordu.
    const pttActive = settings.pushToTalk && !!settings.pttKey;

    // Susturulmuşken bas-konuş tuşuna basınca neden açılmadığını göster
    const [micHint, setMicHint] = useState<string | null>(null);
    const micHintTimerRef = useRef<number | null>(null);
    const showMicHint = (text: string) => {
        setMicHint(text);
        if (micHintTimerRef.current) clearTimeout(micHintTimerRef.current);
        micHintTimerRef.current = window.setTimeout(() => setMicHint(null), 2500);
    };
    useEffect(() => () => { if (micHintTimerRef.current) clearTimeout(micHintTimerRef.current); }, []);

    // Mikrofonun durumu: sustur/sağırlaştır ve Bas-Konuş modundan türetilir.
    // PTT açıkken mikrofon varsayılan olarak KAPALI; sadece tuş basılıyken açılır.
    const prevMicBlockedRef = useRef<boolean | null>(null);
    useEffect(() => {
        if (!isReady) return;
        const enabled = !pttActive && !micBlocked;
        setMicEnabled(enabled);
        signalrService.notifyMuteStatus(roomId, !enabled);
        // İlk uygulamada değil, yalnızca kullanıcı değiştirdiğinde ses çal
        if (prevMicBlockedRef.current !== null && prevMicBlockedRef.current !== micBlocked) {
            if (micBlocked) playMuteSound(); else playUnmuteSound();
        }
        prevMicBlockedRef.current = micBlocked;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pttActive, isReady, micBlocked]);

    // Sağırlaştırma durumunu odadakilere bildir (mikrofon gibi onlarda da görünsün)
    useEffect(() => {
        if (!isReady) return;
        signalrService.notifyDeafenStatus(roomId, deafened);
    }, [isReady, deafened, roomId]);

    // Global kısayollar: bas-konuş + mikrofon aç/kapat
    useKeybinds({
        pttEnabled: pttActive,
        pttKey: settings.pttKey,
        muteToggleKey: settings.muteToggleKey,
        // Susturulmuş veya sağırken bas-konuş mikrofonu açmaz
        onPTTDown: () => {
            if (micBlocked) { showMicHint(deafened ? 'Sağırlaştırılmışsın — önce kaldır' : 'Mikrofonun kapalı — önce mikrofon butonuyla aç'); return; }
            setMicEnabled(true); playUnmuteSound(); signalrService.notifyMuteStatus(roomId, false);
        },
        onPTTUp: () => { if (micBlocked) return; setMicEnabled(false); playMuteSound(); signalrService.notifyMuteStatus(roomId, true); },
        onMuteToggle: () => { handleToggleMute(); },
    });

    const hasRemoteVideo = Array.from(remoteStreams.values()).some(s => s.getVideoTracks().length > 0);
    const isMediaActive = isCameraOn || isScreenSharing || hasRemoteVideo;
    // Sahne görünümünde görüntüsü olmayan herkes avatar kutucuğu olarak çıkar (Discord gibi)
    const stageAvatarUsers = sortedUsers.filter(u => {
        if (u.connectionId === signalrService.connectionId) return !isCameraOn && !isScreenSharing;
        const s = remoteStreams.get(u.connectionId);
        return !s || !s.getVideoTracks().some(t => t.enabled && t.readyState === 'live');
    });


    // Pagination — sadece son N mesajı göster
    const visibleMessages = messages.slice(-displayCount);

    // Sohbet en son mesajdan açılır ve alttayken altta kalır; üste yaklaşınca eski mesajlar
    // yüklenir. Medya moduna girip çıkınca sohbet paneli farklı ağaçta yeniden mount olur,
    // o yüzden isMediaActive de sıfırlama anahtarında.
    const loadOlderMessages = useCallback(() => setDisplayCount(prev => prev + 30), []);
    const lastVisible = visibleMessages[visibleMessages.length - 1];
    const { onScroll: handleChatScroll, scrollToBottom } = useStickToBottom(chatScrollRef, {
        contentKey: `${visibleMessages.length}:${lastVisible?.id}:${lastVisible?.pending}:${displayCount}:${typingUsers.size}`,
        resetKey: `${roomId}:${isMediaActive}`,
        onReachTop: loadOlderMessages,
    });

    const containerVariants: Variants = {
        hidden: { opacity: 0, y: 10 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.4, ease: 'easeOut', staggerChildren: 0.05, delayChildren: 0.1 } },
    };
    const itemVariants: Variants = {
        hidden: { opacity: 0, y: 10 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.3, ease: 'easeOut' } },
    };

    // Mesaj sabitleme — sistem odalarında (rol yok) herkes, topluluk odalarında kurucu/moderatör
    const { pins, pinnedIds, togglePin } = usePinnedMessages(roomId);
    const canPin = canManageRoom || !myRole;
    // Mesaja kaydır. Yüklü ama sayfalama yüzünden görünmeyen mesajda önce görünür alanı genişletir.
    // Mesaj sohbette hiç yüklü değilse (eski mesaj) false döner.
    const jumpToMessage = (serverId: number): boolean => {
        const idx = messages.findIndex(m => m.serverId === serverId);
        if (idx === -1) return false;
        const target = messages[idx];
        const needed = messages.length - idx;
        const flash = () => {
            const el = document.getElementById(`room-msg-${target.id}`) || document.getElementById(`compact-msg-${target.id}`);
            if (!el) return;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.remove('msg-flash');
            void el.offsetWidth; // animasyonu yeniden başlat
            el.classList.add('msg-flash');
        };
        if (needed > displayCount) { setDisplayCount(needed + 5); setTimeout(flash, 80); }
        else flash();
        return true;
    };
    // Arama: veritabanında, odadaki tüm (7 günlük) mesajlarda
    const searchRoomMessages = useCallback((f: MessageSearchFilters) =>
        signalrService.searchMessages(roomId, { query: f.query || undefined, from: f.from || undefined, after: f.after, before: f.before, has: f.has || undefined }),
    [roomId]);
    const searchPeople = useMemo(() => {
        const names = new Set<string>();
        usersInRoom.forEach(u => names.add(u.username));
        messages.forEach(m => { if (m.type === 'message' && m.username) names.add(m.username); });
        return Array.from(names).sort((a, b) => a.localeCompare(b, 'tr')).map(n => ({ value: n, label: n === username ? `${n} (sen)` : n }));
    }, [usersInRoom, messages, username]);
    const pinButton = (msg: Message, size: number) => canPin && msg.serverId && !msg.pending ? (
        <button onClick={() => togglePin(msg.serverId!)} className={`w-6 h-6 rounded-full border flex items-center justify-center cursor-pointer ${pinnedIds.has(msg.serverId) ? 'bg-primary-main border-primary-main' : 'bg-bg-surface border-border-main hover:bg-border-main'}`} title={pinnedIds.has(msg.serverId) ? 'Sabitlemeyi kaldır' : 'Sabitle'}>
            <Pin size={size} className={pinnedIds.has(msg.serverId) ? 'text-white' : 'text-text-main'} />
        </button>
    ) : null;
    const saveButton = (msg: Message, size: number) => !msg.pending ? (
        <SaveMessageButton size={size} payload={() => ({ kind: 'room', location: roomId, author: msg.username, authorAvatarId: msg.avatarId, text: msg.text, fileUrl: msg.fileUrl, fileName: msg.fileName, messageTs: msg.timestamp })} />
    ) : null;
    const pinMark = (msg: Message, size: number) => msg.serverId != null && pinnedIds.has(msg.serverId)
        ? <Pin size={size} className="inline-block ml-1 -mt-0.5 text-primary-main anim-pop" aria-label="Sabitlenmiş" />
        : null;

    const formatTime = (ts: number) => new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

    // Düz metin parçasında @mention'ları vurgular (odadaki adlarla sınırlı)
    const renderWithMentions = (chunk: string, key: string) => {
        const segs = parseMentions(chunk, usersInRoom.map(u => u.username).concat(username));
        if (!segs.some(s => s.type === 'mention')) return <span key={key}>{chunk}</span>;
        return (
            <span key={key}>
                {segs.map((s, i) => s.type === 'mention'
                    ? <span key={i} className="px-1 py-0.5 rounded-md bg-primary-main/20 text-primary-main font-semibold">@{s.value}</span>
                    : <span key={i}>{s.value}</span>)}
            </span>
        );
    };

    const renderTextWithLinks = (plainText: string, keyPrefix: string) => {
        const urlRegex = /(https?:\/\/[^\s]+)/g;
        const textParts: React.ReactNode[] = [];
        let lastIdx = 0;
        let match;

        while ((match = urlRegex.exec(plainText)) !== null) {
            if (match.index > lastIdx) {
                textParts.push(renderWithMentions(plainText.slice(lastIdx, match.index), `${keyPrefix}_t${lastIdx}`));
            }
            const url = match[0];
            const isImage = /\.(jpeg|jpg|gif|png|webp)(\?.*)?$/i.test(url);
            
            if (isImage) {
                textParts.push(
                    <div key={`${keyPrefix}_img${match.index}`} className="my-2 max-w-[280px] sm:max-w-[400px]">
                        <a href={url} target="_blank" rel="noopener noreferrer" className="block w-fit">
                            <img src={url} alt="Kullanıcı Eki" className="w-full h-auto max-h-64 rounded-lg border border-border-main object-contain bg-black/20" loading="lazy" />
                        </a>
                    </div>
                );
            } else {
                textParts.push(
                    <a key={`${keyPrefix}_link${match.index}`} href={url} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:text-blue-300 underline underline-offset-2 break-all font-medium">
                        {url}
                    </a>
                );
            }
            lastIdx = match.index + url.length;
        }

        if (lastIdx < plainText.length) {
            textParts.push(renderWithMentions(plainText.slice(lastIdx), `${keyPrefix}_t${lastIdx}`));
        }

        return textParts.length > 0 ? textParts : plainText;
    };

    // Bağlantı/mention renderer'ı + sunucu emojileri (:ad:)
    const emojiLeaf = withCustomEmojis(renderTextWithLinks, roomExtras.emojiMap);

    // Kod bloğu renderer — `kod` veya ```kod``` formatını parse eder
    const renderMessageText = (text: string) => {
        // Çok satırlı kod bloğu: ```...```
        const multiCodeRegex = /```([\s\S]*?)```/g;
        // Tek satır kod: `...`
        const inlineCodeRegex = /`([^`]+)`/g;

        const parts: React.ReactNode[] = [];
        let lastIndex = 0;
        let match;

        // Önce çok satırlı blokları işle
        const segments: { start: number; end: number; code: string; inline: boolean }[] = [];
        while ((match = multiCodeRegex.exec(text)) !== null) {
            segments.push({ start: match.index, end: match.index + match[0].length, code: match[1], inline: false });
        }
        while ((match = inlineCodeRegex.exec(text)) !== null) {
            // Çok satırlı bloğun içinde değilse ekle
            const inMulti = segments.some(s => match!.index >= s.start && match!.index < s.end);
            if (!inMulti) {
                segments.push({ start: match.index, end: match.index + match[0].length, code: match[1], inline: true });
            }
        }
        segments.sort((a, b) => a.start - b.start);

        segments.forEach((seg, i) => {
            if (seg.start > lastIndex) {
                parts.push(<React.Fragment key={`text${i}`}>{renderMarkdown(text.slice(lastIndex, seg.start), `txt_${i}`, emojiLeaf)}</React.Fragment>);
            }
            if (seg.inline) {
                parts.push(
                    <code key={`c${i}`} className="px-1.5 py-0.5 rounded-md text-[13px] font-mono"
                        style={{ background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.1)', color: 'var(--accent-light)' }}>
                        {seg.code}
                    </code>
                );
            } else {
                parts.push(
                    <div key={`cb${i}`} className="mt-2 mb-1 rounded-xl overflow-hidden border border-border-main"
                        style={{ background: 'rgba(0,0,0,0.4)' }}>
                        <div className="flex items-center justify-between px-3 py-1.5 border-b border-border-main"
                            style={{ background: 'rgba(0,0,0,0.2)' }}>
                            <div className="flex gap-1.5">
                                <div className="w-2.5 h-2.5 rounded-full bg-red-500/60" />
                                <div className="w-2.5 h-2.5 rounded-full bg-yellow-500/60" />
                                <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/60" />
                            </div>
                            <Code size={11} className="text-text-muted" />
                        </div>
                        <pre className="px-4 py-3 text-[12px] font-mono text-emerald-300 overflow-x-auto leading-relaxed whitespace-pre">
                            {seg.code.trim()}
                        </pre>
                    </div>
                );
            }
            lastIndex = seg.end;
        });

        if (lastIndex < text.length) {
            parts.push(<React.Fragment key="last">{renderMarkdown(text.slice(lastIndex), 'last', emojiLeaf)}</React.Fragment>);
        }

        return parts.length > 0 ? parts : text;
    };

    return (
        <div 
            className="relative flex flex-col h-[100dvh] overflow-hidden bg-bg-base font-sans selection:bg-primary-main/30 selection:text-text-main"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
        >
            {isDragging && (
                <div className="absolute inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center border-4 border-dashed border-primary-main/50 m-4 rounded-3xl pointer-events-none">
                    <div className="flex flex-col items-center gap-4 text-white">
                        <div className="w-20 h-20 bg-primary-main/20 rounded-full flex items-center justify-center">
                            <FileText size={40} className="text-primary-main animate-bounce" />
                        </div>
                        <h2 className="text-3xl font-bold">Dosyaları Buraya Bırak</h2>
                        <p className="text-white/70">{MAX_UPLOAD_LABEL}'a kadar resim veya belge yükleyebilirsin</p>
                    </div>
                </div>
            )}
            {/* Audio streams */}
            {Array.from(remoteStreams.entries()).map(([connId, stream]) => {
                const userObj = usersInRoom.find(u => u.connectionId === connId);
                const uName = userObj?.username ?? 'Unknown';
                return <AudioPlayer key={connId} stream={stream} volume={deafened ? 0 : masterVolume * (userVolumes[uName] ?? 1.0)} sinkId={selectedOutputId} />;
            })}

            {/* Senkron YouTube müzik oynatıcısı (yalnızca Ana Salon) */}
            {isAnaSalon && <YoutubePlayerPanel roomId={roomId} username={username} />}

            <motion.div variants={containerVariants} initial="hidden" animate="visible"
                className="relative z-10 flex flex-col h-full max-w-[1600px] mx-auto w-full p-3 sm:p-4 lg:px-5 lg:py-4">

                {/* ===== HEADER ===== */}
                <motion.div variants={itemVariants}
                    className="flex flex-wrap items-center justify-between gap-3 px-1 py-1 mb-3">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-bg-card rounded-xl border border-border-main">
                            <Users className="text-primary-main" size={18} />
                        </div>
                        <div className="flex items-baseline gap-2.5 min-w-0">
                            <h2 className="text-[18px] font-semibold text-text-main tracking-tight leading-none truncate">{roomId}</h2>
                            <span className="hidden sm:inline text-[13px] text-text-muted whitespace-nowrap">Sohbet Odası</span>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {/* Kullanıcı adı + durum */}
                        <div className="relative">
                            <button onClick={() => setShowStatusMenu(p => !p)}
                                className={`hidden sm:flex items-center gap-2 px-3 py-2 bg-bg-base rounded-xl border cursor-pointer transition-all duration-300 ${isTalking ? 'border-emerald-500 shadow-[0_0_15px_rgba(16,185,129,0.4)] scale-105' : 'border-border-main hover:border-primary-main/40'}`}>
                                <div className={`w-2 h-2 rounded-full ${STATUS_COLORS[myStatus]} shadow-[0_0_6px_rgba(16,185,129,0.5)]`} />
                                <span className="text-sm text-text-main font-medium">{username}</span>
                            </button>
                            {showStatusMenu && (
                                <div className="absolute right-0 top-12 z-50 w-44 bg-bg-card border border-border-main rounded-xl shadow-2xl p-1.5">
                                    {(Object.keys(STATUS_LABELS) as UserStatus[]).map(s => (
                                        <button key={s} onClick={() => { setMyStatus(s); setShowStatusMenu(false); }}
                                            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors cursor-pointer ${myStatus === s ? 'bg-primary-main/10 text-primary-main' : 'text-text-muted hover:text-text-main hover:bg-bg-surface'}`}>
                                            <div className={`w-2 h-2 rounded-full ${STATUS_COLORS[s]}`} />
                                            {STATUS_LABELS[s]}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Cihaz ayarları */}
                        <div className="relative">
                            <button onClick={() => setShowDeviceMenu(p => !p)}
                                className="flex items-center justify-center p-2.5 rounded-xl border bg-bg-base border-border-main text-text-muted hover:text-primary-main hover:border-primary-main/40 transition-colors cursor-pointer">
                                <Settings size={18} />
                            </button>
                            {showDeviceMenu && (
                                <div className="absolute right-0 top-12 z-50 w-72 bg-bg-card border border-border-main rounded-2xl shadow-2xl p-4 space-y-4">
                                    <div>
                                        <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Mikrofon</p>
                                        <select value={selectedMicId} onChange={e => switchMicrophone(e.target.value)}
                                            className="w-full bg-bg-surface border border-border-main text-text-main text-sm rounded-xl px-3 py-2 focus:outline-none focus:border-primary-main cursor-pointer mb-3">
                                            {!audioInputs.some(d => d.deviceId === 'default') && <option value="default">Varsayılan Mikrofon</option>}
                                            {audioInputs.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
                                        </select>
                                        
                                        <label className="flex items-center justify-between cursor-pointer p-2 rounded-xl hover:bg-white/5 transition-colors">
                                            <div className="flex flex-col gap-0.5">
                                                <span className="text-sm font-semibold text-text-main">Yankı ve Gürültü Filtresi</span>
                                                <span className="text-[10px] text-text-muted leading-tight">Yankı engelleme + fan/uğultu azaltma</span>
                                            </div>
                                            <div className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${settings.noiseSuppression ? 'bg-primary-main' : 'bg-white/10'}`}>
                                                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings.noiseSuppression ? 'translate-x-4' : 'translate-x-1'}`} />
                                            </div>
                                            <input type="checkbox" className="hidden" checked={settings.noiseSuppression} onChange={() => updateSettings({ noiseSuppression: !settings.noiseSuppression })} />
                                        </label>

                                        <label className="flex items-center justify-between cursor-pointer p-2 rounded-xl hover:bg-white/5 transition-colors">
                                            <div className="flex flex-col gap-0.5">
                                                <span className="text-sm font-semibold text-text-main">Giriş Hassasiyeti</span>
                                                <span className="text-[10px] text-text-muted leading-tight">Eşik altındaki sesi tamamen keser</span>
                                            </div>
                                            <div className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${settings.noiseGateEnabled ? 'bg-primary-main' : 'bg-white/10'}`}>
                                                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings.noiseGateEnabled ? 'translate-x-4' : 'translate-x-1'}`} />
                                            </div>
                                            <input type="checkbox" className="hidden" checked={settings.noiseGateEnabled} onChange={() => updateSettings({ noiseGateEnabled: !settings.noiseGateEnabled })} />
                                        </label>

                                        {/* Eşik kaydırıcısı + canlı seviye — Ayarlar'daki kontrolün oda içi eşi */}
                                        {settings.noiseGateEnabled && (
                                            <div className="px-2 pt-1.5 pb-1 space-y-2">
                                                <div className="relative h-2 w-full rounded-full bg-black/40 overflow-hidden">
                                                    <div
                                                        className={`h-full rounded-full transition-[width] duration-75 ${inRoomMicLevel >= settings.noiseGateThreshold ? 'bg-emerald-400' : 'bg-surface-subtle-strong'}`}
                                                        style={{ width: `${inRoomMicLevel}%` }}
                                                    />
                                                    <div
                                                        className="absolute top-0 bottom-0 w-0.5 bg-primary-main"
                                                        style={{ left: `${settings.noiseGateThreshold}%` }}
                                                    />
                                                </div>
                                                <input
                                                    type="range" min={0} max={100} step={1}
                                                    value={settings.noiseGateThreshold}
                                                    onChange={e => updateSettings({ noiseGateThreshold: Number(e.target.value) })}
                                                    className="w-full h-1.5 bg-black/40 rounded-full appearance-none cursor-pointer accent-primary-main"
                                                />
                                                <p className="text-[10px] text-text-muted leading-tight">
                                                    Konuşurken çubuk <b className="text-emerald-400">yeşile</b> dönmeli. Sesin kesiliyorsa eşiği azalt.
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                    {audioOutputs.length > 0 && (
                                        <div>
                                            <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Ses Çıkışı</p>
                                            <select value={selectedOutputId} onChange={e => setSelectedOutputId(e.target.value)}
                                                className="w-full bg-bg-surface border border-border-main text-text-main text-sm rounded-xl px-3 py-2 focus:outline-none focus:border-primary-main cursor-pointer">
                                                {!audioOutputs.some(d => d.deviceId === 'default') && <option value="default">Varsayılan Çıkış</option>}
                                                {audioOutputs.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
                                            </select>
                                        </div>
                                    )}
                                    <button onClick={handleAudioTest} className="w-full py-2 bg-primary-main/20 text-primary-main hover:bg-primary-main/30 rounded-xl text-xs font-semibold transition-colors cursor-pointer mb-2">
                                        Sesimi Test Et
                                    </button>
                                    <button onClick={() => setShowDeviceMenu(false)}
                                        className="w-full py-2 text-xs text-text-muted hover:text-text-main transition-colors cursor-pointer">Kapat</button>
                                </div>
                            )}
                        </div>

                        {/* Kamera */}
                        <button onClick={toggleCamera}
                            className={`flex items-center justify-center p-2.5 rounded-xl border cursor-pointer transition-colors ${isCameraOn ? 'bg-primary-main/10 border-primary-main/30 text-primary-main' : 'bg-bg-base border-border-main text-text-muted hover:text-primary-main'}`}>
                            {isCameraOn ? <Camera size={18} /> : <CameraOff size={18} />}
                        </button>

                        {/* Ekran paylaşımı */}
                        <button onClick={toggleScreenShare}
                            className={`flex items-center justify-center p-2.5 rounded-xl border cursor-pointer transition-colors ${isScreenSharing ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-bg-base border-border-main text-text-muted hover:text-emerald-500'}`}>
                            {isScreenSharing ? <Monitor size={18} /> : <MonitorOff size={18} />}
                        </button>

                        {/* Paylaşılan sistem sesini aç/kapat (yalnızca ses paylaşılıyorsa) */}
                        {isScreenSharing && hasScreenAudio && (
                            <button onClick={toggleScreenAudio} title={isScreenAudioOn ? 'Sistem sesini kapat' : 'Sistem sesini aç'}
                                className={`flex items-center justify-center p-2.5 rounded-xl border cursor-pointer transition-colors ${isScreenAudioOn ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-red-500/10 border-red-500/30 text-red-500'}`}>
                                {isScreenAudioOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
                            </button>
                        )}

                        {/* Mikrofon — kullanıcının sustur seçimini gösterir. Eskiden track
                            durumunu gösteriyordu: bas-konuş açıkken buton hep kırmızı kalıyor,
                            tıklamak hiçbir şey yapmıyor gibi görünüyordu. */}
                        <div className="relative">
                            <button onClick={handleToggleMute}
                                title={micBlocked ? 'Mikrofonu aç' : pttActive ? `Bas-konuş açık — konuşmak için ${settings.pttKey} tuşunu basılı tut. Tıkla: sustur` : 'Mikrofonu kapat'}
                                className={`relative flex items-center justify-center p-2.5 rounded-xl border cursor-pointer transition-colors ${micBlocked ? 'bg-red-500/10 border-red-500/30 text-red-500' : pttActive && !isMuted ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-bg-base border-border-main text-text-main hover:text-primary-main'}`}>
                                {micBlocked ? <MicOff size={18} /> : <Mic size={18} />}
                                {pttActive && !micBlocked && (
                                    <span className="absolute -bottom-1 -right-1 px-1 rounded bg-bg-surface border border-border-main text-[8px] font-bold leading-[12px] text-text-muted">BK</span>
                                )}
                            </button>
                            {micHint && (
                                <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 whitespace-nowrap px-2.5 py-1.5 rounded-lg bg-black/80 text-white text-xs shadow-lg z-50 pointer-events-none">
                                    {micHint}
                                </div>
                            )}
                        </div>

                        {/* Sağırlaştır */}
                        <button onClick={voiceControls.toggleDeafen} title={deafened ? 'Sağırlaştırmayı Kaldır' : 'Sağırlaştır'}
                            className={`flex items-center justify-center p-2.5 rounded-xl border cursor-pointer transition-colors ${deafened ? 'bg-red-500/10 border-red-500/30 text-red-500' : 'bg-bg-base border-border-main text-text-main hover:text-primary-main'}`}>
                            {deafened ? <HeadphoneOff size={18} /> : <Headphones size={18} />}
                        </button>

                        {isCameraOn && <video ref={localVideoRef} autoPlay muted className="w-9 h-9 rounded-xl object-cover border border-border-main" />}

                        <span className="hidden sm:inline-flex">
                            <PingBadge serverPing={serverPing} peerPings={peerPings}
                                names={new Map(usersInRoom.map(u => [u.connectionId, u.username]))} />
                        </span>

                        {/* Oda ayarları — kurucu ve moderatörler (açıklama yalnızca kurucuda) */}
                        {roomDbId > 0 && canManageRoom && (
                            <button onClick={() => setShowRoomSettings(true)} title="Oda ayarları"
                                className="flex items-center gap-2 px-3 py-2.5 bg-bg-base hover:bg-primary-main/10 text-text-muted hover:text-primary-main border border-border-main hover:border-primary-main/30 rounded-xl text-sm font-semibold transition-colors cursor-pointer">
                                <Settings size={17} />
                            </button>
                        )}

                        {/* Üyeler (yalnızca mobil, normal mod) — masaüstünde yan panel her zaman görünür */}
                        {!isMediaActive && (
                        <button onClick={() => setShowMobileMembers(true)} title="Odadakiler"
                            className="md:hidden flex items-center justify-center p-2.5 rounded-xl border bg-bg-base border-border-main text-text-muted hover:text-primary-main hover:border-primary-main/40 transition-colors cursor-pointer relative">
                            <Users size={18} />
                            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-primary-main text-white text-[10px] font-bold">
                                {Math.max(1, new Set(usersInRoom.map(u => u.username)).size)}
                            </span>
                        </button>
                        )}

                        {/* Ayrıl */}
                        <button onClick={onLeave}
                            className="flex items-center gap-2 px-4 py-2.5 bg-bg-base hover:bg-red-500/10 text-text-muted hover:text-red-500 border border-border-main hover:border-red-500/30 rounded-xl text-sm font-semibold transition-colors cursor-pointer">
                            <LogOut size={17} /><span className="hidden sm:inline">Ayrıl</span>
                        </button>
                    </div>
                </motion.div>

                <AnimatePresence>
                    {showRoomSettings && (
                        <RoomSettingsModal
                            roomDbId={roomDbId}
                            roomName={roomId}
                            initialDescription={roomDescription}
                            isOwner={myRole === 'owner'}
                            onEmojisChanged={roomExtras.reloadEmojis}
                            onClose={() => setShowRoomSettings(false)}
                        />
                    )}
                </AnimatePresence>

                {/* ===== MEDYA MODU ===== */}
                {isMediaActive ? (
                    <div className="flex flex-col lg:flex-row flex-1 min-h-0 gap-3">
                        {/* Sahne: görüntüler + kamerası kapalı olanlar avatar kutucuğu olarak */}
                        <motion.div variants={itemVariants} className="flex-1 flex flex-col overflow-hidden bg-bg-card border border-border-main rounded-2xl shadow-card min-w-0">
                            <div className="relative flex-1 flex flex-col bg-black/40 rounded-2xl overflow-hidden">
                                <div className={`flex-1 grid auto-rows-fr gap-2 p-2 overflow-y-auto custom-scrollbar ${(() => {
                                    const total = (isCameraOn && !isScreenSharing ? 1 : 0) + (isScreenSharing ? 1 : 0) + Array.from(remoteStreams.values()).reduce((n, s) => n + s.getVideoTracks().length, 0) + stageAvatarUsers.length;
                                    return total <= 1 ? 'grid-cols-1' : total <= 4 ? 'grid-cols-2' : 'grid-cols-3';
                                })()}`}>
                                    {screenStream && (
                                        <div className="relative rounded-xl overflow-hidden border border-border-main bg-black col-span-full">
                                            <video autoPlay muted className="w-full h-full object-contain" ref={el => { if (el && el.srcObject !== screenStream) el.srcObject = screenStream; }} />
                                            <div className="absolute bottom-2 left-2 px-2 py-1 bg-black/60 text-white text-xs rounded-lg">{username} (Ekran)</div>
                                            <div className="absolute top-3 right-3 flex items-center gap-1.5">
                                                <button
                                                    onClick={(e) => {
                                                        const el = (e.currentTarget as HTMLElement).closest('.relative') as HTMLElement | null;
                                                        if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* yoksay */ });
                                                        else el?.requestFullscreen().catch(() => { /* desteklenmiyor */ });
                                                    }}
                                                    title="Tam ekran"
                                                    className="p-1.5 bg-black/60 hover:bg-black/80 text-white rounded-lg cursor-pointer">
                                                    <Maximize2 size={14} />
                                                </button>
                                                {hasScreenAudio && (
                                                    <button onClick={toggleScreenAudio}
                                                        title={isScreenAudioOn ? 'Sistem sesini kapat' : 'Sistem sesini aç'}
                                                        className={`p-1.5 rounded-lg cursor-pointer text-white ${isScreenAudioOn ? 'bg-black/60 hover:bg-black/80' : 'bg-red-500/90 hover:bg-red-600'}`}>
                                                        {isScreenAudioOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
                                                    </button>
                                                )}
                                                <button onClick={toggleScreenShare} className="px-3 py-1.5 bg-red-500/90 hover:bg-red-600 text-white rounded-lg text-xs font-semibold cursor-pointer">Durdur</button>
                                            </div>
                                        </div>
                                    )}
                                    {isCameraOn && !isScreenSharing && (
                                        <div className="relative w-full h-full flex justify-center items-center rounded-xl overflow-hidden border border-border-main bg-black">
                                            <video ref={localVideoRef} autoPlay muted className="w-full h-full object-contain" />
                                            <div className="absolute bottom-2 left-2 px-2 py-1 bg-black/60 text-white text-xs rounded-lg flex items-center gap-1.5 backdrop-blur-sm">
                                                {username} (Sen)
                                                {deafened
                                                    ? <span title="Sağırlaştırıldın"><HeadphoneOff size={12} className="text-red-500" /></span>
                                                    : isMuted && <span title="Mikrofonun kapalı"><MicOff size={12} className="text-red-500" /></span>}
                                            </div>
                                        </div>
                                    )}
                                    {Array.from(remoteStreams.entries()).map(([connId, stream]) => {
                                        const uName = usersInRoom.find(u => u.connectionId === connId)?.username ?? 'Bilinmeyen';
                                        return (
                                            <div key={connId} className="relative">
                                                <RemoteVideoTracks
                                                    stream={stream}
                                                    label={uName}
                                                    volume={userVolumes[uName] ?? 1.0}
                                                    onVolumeChange={(v) => setUserVolumes(prev => ({ ...prev, [uName]: v }))}
                                                />
                                                {deafenedUsers[connId] ? (
                                                    <div className="absolute top-2 right-2 px-1.5 py-1.5 bg-black/60 rounded-lg backdrop-blur-sm" title="Sağırlaştırıldı">
                                                        <HeadphoneOff size={14} className="text-red-500" />
                                                    </div>
                                                ) : mutedUsers[connId] && (
                                                    <div className="absolute top-2 right-2 px-1.5 py-1.5 bg-black/60 rounded-lg backdrop-blur-sm" title="Mikrofonu kapalı">
                                                        <MicOff size={14} className="text-red-500" />
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {stageAvatarUsers.map((u) => {
                                        const isMe = u.connectionId === signalrService.connectionId;
                                        const isSpeaking = [...speakingUsers].some(id => id === u.connectionId);
                                        const isDeaf = isMe ? deafened : deafenedUsers[u.connectionId];
                                        const isMicOff = isMe ? isMuted : mutedUsers[u.connectionId];
                                        const vol = userVolumes[u.username] ?? 1.0;
                                        return (
                                            <div key={u.connectionId}
                                                className={`relative min-h-[140px] flex flex-col items-center justify-center gap-3 rounded-xl border bg-bg-surface transition-colors ${isSpeaking ? 'border-emerald-500 shadow-[inset_0_0_0_1px_rgb(16,185,129)]' : 'border-border-main'}`}>
<div className="relative w-20 h-20">
<SpeakingAura active={isSpeaking} />
                                                <div className={`relative z-10 w-20 h-20 rounded-full overflow-hidden flex items-center justify-center text-3xl bg-bg-card ${isSpeaking ? 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-bg-surface' : ''}`}>
                                                    {renderAvatar(u.avatarId || 'default')}
                                                </div>
</div>
                                                <span className="flex items-center gap-1.5 text-[14px] font-semibold text-text-main max-w-[90%] truncate">
                                                    {u.username}{isMe && <span className="text-[12px] font-normal text-text-muted">(Sen)</span>}
                                                    <SpeakingBars active={isSpeaking} />
                                                </span>
                                                {(isDeaf || isMicOff || connectionIssues.has(u.connectionId)) && (
                                                    <div className="absolute top-2 right-2 flex items-center gap-1 px-1.5 py-1.5 bg-black/50 rounded-lg">
                                                        {connectionIssues.has(u.connectionId)
                                                            ? <span className="text-[11px] text-amber-400" title="Ses bağlantısı kurulamadı">bağlanılamadı</span>
                                                            : isDeaf
                                                                ? <span title="Sağırlaştırıldı"><HeadphoneOff size={14} className="text-red-500" /></span>
                                                                : <span title="Mikrofonu kapalı"><MicOff size={14} className="text-red-500" /></span>}
                                                    </div>
                                                )}
                                                {/* Kişi başı ses ayarı — her zaman görünür */}
                                                {!isMe && (
                                                    <div className="absolute bottom-2 right-2 flex items-center gap-1.5 px-2 py-1.5 bg-black/50 rounded-lg">
                                                        <button type="button" onClick={() => setUserVolumes(prev => ({ ...prev, [u.username]: vol === 0 ? 1 : 0 }))}
                                                            title={vol === 0 ? 'Sesi aç' : 'Sesi kapat'} aria-label={vol === 0 ? `${u.username} sesini aç` : `${u.username} sesini kapat`}
                                                            className="cursor-pointer">
                                                            {vol === 0 ? <VolumeX size={14} className="text-red-400" /> : <Volume2 size={14} className="text-white" />}
                                                        </button>
                                                        <input type="range" min="0" max="1" step="0.01" value={vol}
                                                            onChange={e => setUserVolumes(prev => ({ ...prev, [u.username]: parseFloat(e.target.value) }))}
                                                            title={`${u.username} ses seviyesi`} aria-label={`${u.username} ses seviyesi`}
                                                            className="w-20 accent-white cursor-pointer" />
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                                {isCameraOn && isScreenSharing && (
                                    <div className="absolute bottom-4 right-4 w-48 h-36 rounded-xl overflow-hidden border-2 border-border-main shadow-2xl bg-black z-10 flex justify-center items-center">
                                        <video ref={localVideoRef} autoPlay muted className="w-full h-full object-contain" />
                                    </div>
                                )}
                            </div>
                            {/* Odada olanlar şeridi — sahne ne gösterirse göstersin herkes burada görünür */}
                            <div className="shrink-0 flex items-center gap-2 px-3 py-2.5 border-t border-border-main overflow-x-auto custom-scrollbar" aria-label="Odada olanlar">
                                <span className="shrink-0 text-[11px] font-semibold text-text-muted uppercase tracking-wider pr-1">
                                    Odada · {Math.max(1, new Set(usersInRoom.map(u => u.username)).size)}
                                </span>
                                {sortedUsers.map((u) => {
                                    const isMe = u.connectionId === signalrService.connectionId;
                                    const isSpeaking = [...speakingUsers].some(id => id === u.connectionId);
                                    const isDeaf = isMe ? deafened : deafenedUsers[u.connectionId];
                                    const isMicOff = isMe ? isMuted : mutedUsers[u.connectionId];
                                    const vol = userVolumes[u.username] ?? 1.0;
                                    const badge = roleBadgeEmoji(u.role);
                                    return (
                                        <div key={u.connectionId}
                                            className={`shrink-0 flex items-center gap-2 pl-1.5 pr-2.5 py-1.5 rounded-xl border transition-colors ${isSpeaking ? 'bg-emerald-500/10 border-emerald-500/40' : 'bg-bg-surface border-border-main'}`}>
                                            <div className={`w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-base bg-bg-card ${isSpeaking ? 'ring-2 ring-emerald-500' : ''}`}>
                                                {renderAvatar(u.avatarId || 'default')}
                                            </div>
                                            <div className="flex flex-col min-w-0">
                                                <span className="flex items-center gap-1 text-[13px] font-semibold text-text-main max-w-[140px] truncate">
                                                    {u.username}{badge && <span>{badge}</span>}{isMe && <span className="text-[11px] font-normal text-text-muted">(Sen)</span>}
                                                    {connectionIssues.has(u.connectionId)
                                                        ? <span className="text-[10px] text-amber-400" title="Ses bağlantısı kurulamadı">bağlanılamadı</span>
                                                        : isDeaf
                                                            ? <span title="Sağırlaştırıldı"><HeadphoneOff size={12} className="text-red-500" /></span>
                                                            : isMicOff && <span title="Mikrofonu kapalı"><MicOff size={12} className="text-red-500" /></span>}
                                                </span>
                                                {!isMe && (
                                                    <div className="flex items-center gap-1">
                                                        <button type="button" onClick={() => setUserVolumes(prev => ({ ...prev, [u.username]: vol === 0 ? 1 : 0 }))}
                                                            title={vol === 0 ? 'Sesi aç' : 'Sesi kapat'} aria-label={vol === 0 ? `${u.username} sesini aç` : `${u.username} sesini kapat`}
                                                            className="cursor-pointer text-text-muted hover:text-text-main">
                                                            {vol === 0 ? <VolumeX size={12} className="text-red-400" /> : <Volume2 size={12} />}
                                                        </button>
                                                        <input type="range" min="0" max="1" step="0.01" value={vol}
                                                            onChange={e => setUserVolumes(prev => ({ ...prev, [u.username]: parseFloat(e.target.value) }))}
                                                            title={`${u.username} ses seviyesi`} aria-label={`${u.username} ses seviyesi`}
                                                            className="w-20 h-1 accent-primary-main cursor-pointer" />
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </motion.div>

                        {/* Kompakt Chat */}
                        <motion.div variants={itemVariants} className="w-full lg:w-[400px] h-80 lg:h-auto flex flex-col bg-bg-card border border-border-main rounded-2xl shadow-card overflow-hidden shrink-0">
                            <div className="p-3 border-b border-border-main bg-bg-surface/30 flex items-center justify-between">
                                <span className="text-xs font-semibold text-text-muted uppercase tracking-wider">Sohbet</span>
                                <div className="flex items-center gap-2">
                                    <span className="bg-bg-surface px-2 py-0.5 rounded-lg border border-border-main text-text-main font-semibold text-[11px]">{messages.filter(m => m.type === 'message').length}</span>
                                    <MuteMenuButton muteKey={roomMuteKey(roomId)} targetLabel="Odayı" mentionsStillNotify
                                        className="relative text-text-muted hover:text-text-main transition-colors cursor-pointer [&>svg]:w-[13px] [&>svg]:h-[13px]" />
                                    <SavedMessagesButton className="relative text-text-muted hover:text-text-main transition-colors cursor-pointer [&>svg]:w-[13px] [&>svg]:h-[13px]" />
                                    <PinnedMessagesButton pins={pins} canPin={canPin} myUsername={username} onUnpin={togglePin} onJump={jumpToMessage}
                                        className="relative text-text-muted hover:text-text-main transition-colors cursor-pointer [&>svg]:w-[13px] [&>svg]:h-[13px]" />
                                    <MessageSearchButton search={searchRoomMessages} people={searchPeople} myUsername={username} onJump={jumpToMessage} resetKey={roomId} emojiMap={roomExtras.emojiMap} iconSize={13}
                                        className="relative text-text-muted hover:text-text-main transition-colors cursor-pointer" />
                                </div>
                            </div>
                            <div ref={chatScrollRef} onScroll={handleChatScroll} className="relative flex-1 overflow-y-auto p-3 custom-scrollbar">
                                {visibleMessages.length === 0 && (
                                    <div className="absolute inset-0 flex items-center justify-center flex-col gap-3 pointer-events-none">
                                        <Send size={24} className="text-text-muted" />
                                        <span className="text-text-muted font-medium text-xs">İlk mesajı sen gönder...</span>
                                    </div>
                                )}
                                <div className="space-y-3">
                                    <AnimatePresence initial={false}>
                                        {visibleMessages.map((msg) => {
                                            if (msg.type === 'system') return (
                                                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} key={msg.id} className="flex justify-center my-2">
                                                    <span className="bg-bg-surface border border-border-main px-3 py-1 rounded-lg text-[11px] text-text-muted">{msg.text}</span>
                                                </motion.div>
                                            );
                                            const isMine = msg.username === username;
                                            if (!isMine && isBlockedUsername(msg.username, chatPrefs) && !revealedBlocked.has(msg.id)) return (
                                                <BlockedMessageStub key={msg.id} onReveal={() => setRevealedBlocked(prev => new Set(prev).add(msg.id))} />
                                            );
                                            return (
                                                <motion.div initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} key={msg.id}
                                                    className={`flex w-full ${isMine ? 'justify-end' : 'justify-start'}`}>
                                                    <div className={`flex max-w-[90%] gap-2 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                                                        <div className="w-7 h-7 mt-0.5 rounded-full bg-bg-surface flex flex-shrink-0 items-center justify-center border-2 border-primary-main shadow-[0_0_8px_rgba(var(--accent-rgb),0.2)] overflow-hidden text-sm">
                                                            {renderAvatar(msg.avatarId || (isMine ? avatarId : 'default'))}
                                                        </div>
                                                        <div className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                                                            <span className="text-[10px] text-text-muted mb-0.5 mx-0.5 font-medium">{isMine ? 'Sen' : msg.username} · {formatTime(msg.timestamp)}{pinMark(msg, 9)}</span>
                                                            
                                                            {msg.replyToId && (() => {
                                                                const replyMsg = messages.find(m => m.serverId === msg.replyToId || m.id === msg.replyToId);
                                                                if (replyMsg) {
                                                                    return (
                                                                        <div className={`flex items-center gap-1 mb-0.5 text-[9px] text-text-muted cursor-pointer hover:text-text-main transition-colors ${isMine ? 'justify-end' : 'justify-start'}`} onClick={() => {
                                                                            const el = document.getElementById(`compact-msg-${replyMsg.id}`);
                                                                            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                                        }}>
                                                                            <div className="w-2 h-2 rounded border-l border-t border-border-main ml-0.5 opacity-60" />
                                                                            <span className="font-semibold">{replyMsg.username === username ? 'Sen' : replyMsg.username}</span>
                                                                            <span className="truncate max-w-[80px]">{replyMsg.text}</span>
                                                                        </div>
                                                                    );
                                                                }
                                                                return null;
                                                            })()}

                                                            <div className="relative group/msg" id={`compact-msg-${msg.id}`}>
                                                                <div className={`px-3 py-2 rounded-xl shadow-sm text-[13px] leading-snug transition-opacity ${msg.pending ? 'opacity-60' : 'opacity-100'} ${editingMessageId != null && msg.serverId === editingMessageId ? 'msg-editing' : ''} ${isMine ? 'bg-[linear-gradient(135deg,var(--color-primary-main),var(--accent-fill-end))] text-white rounded-tr-sm' : containsMention(msg.text, username) ? 'bg-primary-main/20 border border-primary-main/50 text-text-main rounded-tl-sm' : 'bubble-in text-text-main rounded-tl-sm'}`}>
                                                                    {msg.fileUrl && <MessageFileAttachment fileUrl={msg.fileUrl} fileName={msg.fileName} onDark={isMine} />}
                                                                {editingMessageId != null && msg.serverId === editingMessageId ? (
                                                                    <InlineMessageEditor value={editText} onChange={setEditText} onSave={handleSaveEdit} onCancel={handleCancelEdit} onDark={isMine} compact />
                                                                ) : (!msg.fileUrl || !msg.text.startsWith('[Dosya:')) && msg.text && (
                                                                    <div className="whitespace-pre-wrap break-words cursor-pointer transition-all duration-200 p-1 rounded" title="Kopyalamak için tıkla" onClick={(e) => handleCopyMessage(msg.text, e)}>{renderMessageText(msg.text)}{msg.isEdited && <EditedTag />}</div>
                                                                )}
                                                                </div>
                                                                <div className={`absolute -top-7 ${isMine ? 'right-0' : 'left-0'} opacity-0 group-hover/msg:opacity-100 transition-opacity duration-150 pointer-events-none z-10`}>
                                                                    <div className="px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap"
                                                                        style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)', color: 'rgba(255,255,255,0.8)', border: '1px solid rgba(255,255,255,0.1)' }}>
                                                                        {new Date(msg.timestamp).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                                                        {msg.isEdited && ' (Düzenlendi)'}
                                                                        {msg.pending && ' · gönderiliyor...'}
                                                                    </div>
                                                                </div>
                                                                    <div className={`absolute -top-3 ${isMine ? '-left-16' : '-right-8'} opacity-0 group-hover/msg:opacity-100 transition-opacity duration-150 flex gap-1 z-20`}>
                                                                        {isMine && msg.serverId && !msg.pending && (
                                                                            <>
                                                                                <button onClick={() => handleStartEdit(msg)} className="w-6 h-6 rounded-full bg-blue-500/80 hover:bg-blue-500 flex items-center justify-center cursor-pointer" title="Düzenle">
                                                                                    <Pencil size={11} className="text-white" />
                                                                                </button>
                                                                                <button onClick={() => signalrService.deleteMessage(msg.serverId!)} className="w-6 h-6 rounded-full bg-red-500/80 hover:bg-red-500 flex items-center justify-center cursor-pointer" title="Sil">
                                                                                    <X size={11} className="text-white" />
                                                                                </button>
                                                                            </>
                                                                        )}
                                                                        {!isMine && canManageRoom && msg.serverId && !msg.pending && (
                                                                            <button onClick={() => signalrService.deleteMessage(msg.serverId!)} className="w-6 h-6 rounded-full bg-red-500/80 hover:bg-red-500 flex items-center justify-center cursor-pointer" title="Sil (yönetici)">
                                                                                <X size={11} className="text-white" />
                                                                            </button>
                                                                        )}
                                                                        {!msg.pending && (
                                                                            <button onClick={() => setReplyingToMessage(msg)} className="w-6 h-6 rounded-full bg-bg-surface border border-border-main hover:bg-border-main flex items-center justify-center cursor-pointer" title="Yanıtla">
                                                                                <Reply size={11} className="text-text-main" />
                                                                            </button>
                                                                        )}
                                                                        {saveButton(msg, 10)}
                                                                        {pinButton(msg, 10)}
                                                                    </div>
                                                            </div>
                                                            {!msg.fileUrl && <LinkPreviews text={msg.text} align={isMine ? 'end' : 'start'} compact />}
                                                        </div>
                                                    </div>
                                                </motion.div>
                                            );
                                        })}
                                    </AnimatePresence>
                                    <TypingIndicator names={[...typingUsers]} compact />
                                    <div className="h-1" />
                                </div>
                            </div>
                            <div className="p-3 border-t border-border-main sticky bottom-0 z-20 bg-bg-card pb-[max(0.75rem,env(safe-area-inset-bottom))] relative">
                                {mentionQuery !== null && (
                                    <MentionAutocomplete candidates={mentionCandidates} activeIndex={mentionIndex} onSelect={handleSelectMention} onHover={setMentionIndex} />
                                )}
                                <form onSubmit={handleSendMessage} className="flex flex-col gap-2">
                                    <PastedImagePreview file={pastedImage.file} previewUrl={pastedImage.previewUrl} onCancel={pastedImage.clear} />
                                    <div className="flex items-center gap-1.5">
                                        <button type="button" onClick={() => setShowEmojiPicker(p => !p)} className="p-2.5 text-text-muted hover:text-text-main cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center"><Smile size={20} /></button>
                                        <button type="button" onClick={() => { setShowGifPicker(p => !p); setShowEmojiPicker(false); }} title="GIF gönder" aria-label="GIF gönder"
                                            className={`p-2.5 transition-colors cursor-pointer min-w-[40px] min-h-[44px] flex items-center justify-center ${showGifPicker ? 'text-primary-main' : 'text-text-muted hover:text-text-main'}`}>
                                            <span className="text-[10px] font-black leading-none tracking-wide border-[1.5px] border-current rounded-[5px] px-1 py-[3px]">GIF</span>
                                        </button>
                                        <button type="button" onClick={() => fileInputRef.current?.click()} className="p-2.5 text-text-muted hover:text-text-main cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center"><Paperclip size={20} /></button>
                                        <input type="file" ref={fileInputRef} className="hidden" onChange={handleFileInputChange} />
                                        <input type="text" value={messageInput} onChange={handleInputChange}
                                            onKeyDown={handleInputKeyDown} onPaste={pastedImage.onPaste} onBlur={() => setMentionQuery(null)}
                                            placeholder={isUploading ? "Yükleniyor..." : slowMode.secondsLeft > 0 ? `Yavaş mod: ${slowMode.secondsLeft} sn` : "Mesaj yaz..."} disabled={isUploading}
                                            className="flex-1 bg-bg-surface border border-border-main rounded-xl px-3 py-3 text-[14px] text-text-main placeholder:text-text-muted focus:outline-none focus:border-primary-main" autoFocus />
                                        <button type="button" onClick={handleSendMessage} disabled={(!messageInput.trim() && !pastedImage.file) || isUploading || slowMode.secondsLeft > 0}
                                            className="p-3 rounded-xl bg-[linear-gradient(135deg,var(--color-primary-main),var(--accent-fill-end))] text-white disabled:opacity-50 transition-all active:scale-95 cursor-pointer ml-1 min-w-[44px] min-h-[44px] flex items-center justify-center shadow-md">
                                            <Send size={18} />
                                        </button>
                                    </div>
                                </form>
                                <EmojiPicker isOpen={showEmojiPicker} onClose={() => setShowEmojiPicker(false)} onEmojiSelect={handleEmojiSelect} customEmojis={roomExtras.emojis} />
                                <GifPicker isOpen={showGifPicker} onClose={() => setShowGifPicker(false)} onSelect={g => handleSendMessage(undefined, g.url)} />
                            </div>
                        </motion.div>
                    </div>
                ) : (
                    /* ===== NORMAL MOD ===== */
                    <>
                        <div className="flex flex-1 min-h-0 gap-3">
                            {/* Chat alanı — mesaj kutusu da bu kartın içinde */}
                            <motion.div variants={itemVariants} className="relative flex-1 flex flex-col min-h-0 bg-bg-card border border-border-main rounded-2xl shadow-card min-w-0">
                                {/* Arama */}
                                <div className="flex items-center gap-1.5 h-12 shrink-0 pl-5 pr-3 border-b border-border-main">
                                    <span className="text-[13px] font-semibold text-text-muted mr-auto">Sohbet</span>
                                    <MuteMenuButton muteKey={roomMuteKey(roomId)} targetLabel="Odayı" mentionsStillNotify
                                        className="relative p-1.5 rounded-lg text-text-muted hover:text-text-main transition-colors cursor-pointer [&>svg]:w-4 [&>svg]:h-4" />
                                    <SavedMessagesButton className="relative p-1.5 rounded-lg text-text-muted hover:text-text-main transition-colors cursor-pointer [&>svg]:w-4 [&>svg]:h-4" />
                                    <PinnedMessagesButton pins={pins} canPin={canPin} myUsername={username} onUnpin={togglePin} onJump={jumpToMessage}
                                        className="relative p-1.5 rounded-lg text-text-muted hover:text-text-main transition-colors cursor-pointer [&>svg]:w-4 [&>svg]:h-4" />
                                    <MessageSearchButton search={searchRoomMessages} people={searchPeople} myUsername={username} onJump={jumpToMessage} resetKey={roomId} emojiMap={roomExtras.emojiMap} iconSize={16}
                                        className="relative p-1.5 rounded-lg text-text-muted hover:text-text-main transition-colors cursor-pointer" />
                                </div>

                                <div ref={chatScrollRef} onScroll={handleChatScroll} className="relative flex-1 min-h-0 overflow-y-auto px-5 py-4 sm:px-6 custom-scrollbar">
                                    {visibleMessages.length === 0 && (
                                        <div className="absolute inset-0 flex items-center justify-center flex-col gap-4 pointer-events-none">
                                            <div className="p-4 bg-bg-surface rounded-2xl border border-border-main shadow-sm"><Send size={32} className="text-text-muted" /></div>
                                            <span className="text-text-muted font-medium text-sm">İlk mesajı sen gönder...</span>
                                        </div>
                                    )}
                                    <div className="space-y-6">
                                        <AnimatePresence initial={false}>
                                            {visibleMessages.map((msg) => {
                                                // "Yeni Mesajlar" ayracı — son okunandan yeni ilk mesajın üstünde
                                                const unreadDivider = msg.serverId != null && msg.serverId === firstUnreadId && (
                                                    <div key={`unread-${msg.id}`} className="flex items-center gap-3 my-3" aria-label="Yeni mesajlar">
                                                        <div className="flex-1 h-px bg-red-400/50" />
                                                        <span className="text-[10px] font-bold uppercase tracking-wider text-red-400">Yeni Mesajlar</span>
                                                        <div className="flex-1 h-px bg-red-400/50" />
                                                    </div>
                                                );
                                                if (msg.type === 'system') return (
                                                    <React.Fragment key={msg.id}>
                                                        {unreadDivider}
                                                        <motion.div initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} className="flex justify-center my-4">
                                                            <span className="bg-bg-surface border border-border-main px-4 py-1.5 rounded-[12px] text-[12px] text-text-muted shadow-sm">{msg.text}</span>
                                                        </motion.div>
                                                    </React.Fragment>
                                                );
                                                const isMine = msg.username === username;
                                                if (!isMine && isBlockedUsername(msg.username, chatPrefs) && !revealedBlocked.has(msg.id)) return (
                                                    <React.Fragment key={msg.id}>
                                                        {unreadDivider}
                                                        <BlockedMessageStub onReveal={() => setRevealedBlocked(prev => new Set(prev).add(msg.id))} />
                                                    </React.Fragment>
                                                );
                                                return (
                                                    <React.Fragment key={msg.id}>
                                                    {unreadDivider}
                                                    <motion.div {...messageMotion}
                                                        className={`flex w-full ${isMine ? 'justify-end' : 'justify-start'}`}>
                                                        <div className={`flex max-w-[85%] sm:max-w-[75%] gap-3 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                                                            <div className="w-10 h-10 mt-1 rounded-full bg-bg-surface flex flex-shrink-0 items-center justify-center border-2 border-primary-main shadow-[0_0_10px_rgba(var(--accent-rgb),0.2)] overflow-hidden text-xl">
                                                                {renderAvatar(msg.avatarId || (isMine ? avatarId : 'default'))}
                                                            </div>
                                                            <div className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                                                                <span className="text-[12px] text-text-muted mb-1.5 mx-1 font-medium">
                                                                    {isMine ? 'Sen' : msg.username} · {formatTime(msg.timestamp)}{pinMark(msg, 11)}
                                                                </span>
                                                                
                                                                {msg.replyToId && (() => {
                                                                    const replyMsg = messages.find(m => m.serverId === msg.replyToId || m.id === msg.replyToId);
                                                                    if (replyMsg) {
                                                                        return (
                                                                            <div className={`flex items-center gap-1.5 mb-1 text-[11px] text-text-muted cursor-pointer hover:text-text-main transition-colors ${isMine ? 'justify-end' : 'justify-start'}`} onClick={() => {
                                                                                const el = document.getElementById(`room-msg-${replyMsg.id}`);
                                                                                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                                            }}>
                                                                                <div className="w-3 h-3 rounded border-l border-t border-border-main ml-1 opacity-60" />
                                                                                <span className="font-semibold">{replyMsg.username === username ? 'Sen' : replyMsg.username}</span>
                                                                                <span className="truncate max-w-[120px]">{replyMsg.text}</span>
                                                                            </div>
                                                                        );
                                                                    }
                                                                    return null;
                                                                })()}

                                                                <div className="relative group/msg" id={`room-msg-${msg.id}`}>
                                                                    <div className={`px-5 py-3.5 rounded-2xl shadow-sm transition-opacity ${msg.pending ? 'opacity-60' : 'opacity-100'} ${editingMessageId != null && msg.serverId === editingMessageId ? 'msg-editing' : ''} ${isMine ? 'bg-[linear-gradient(135deg,var(--color-primary-main),var(--accent-fill-end))] text-white rounded-tr-sm' : containsMention(msg.text, username) ? 'bg-primary-main/20 border border-primary-main/50 text-text-main rounded-tl-sm' : 'bubble-in text-text-main rounded-tl-sm'}`}>
                                                                        {msg.fileUrl && <MessageFileAttachment fileUrl={msg.fileUrl} fileName={msg.fileName} onDark={isMine} />}
                                                                    {editingMessageId != null && msg.serverId === editingMessageId ? (
                                                                        <InlineMessageEditor value={editText} onChange={setEditText} onSave={handleSaveEdit} onCancel={handleCancelEdit} onDark={isMine} />
                                                                    ) : (!msg.fileUrl || !msg.text.startsWith('[Dosya:')) && msg.text && (
                                                                        <div className="whitespace-pre-wrap text-[15px] leading-relaxed break-words cursor-pointer transition-all duration-200 p-1 rounded" title="Kopyalamak için tıkla" onClick={(e) => handleCopyMessage(msg.text, e)}>{renderMessageText(msg.text)}{msg.isEdited && <EditedTag />}</div>
                                                                    )}
                                                                    </div>
                                                                    {/* Zaman damgası tooltip */}
                                                                    <div className={`absolute -top-7 ${isMine ? 'right-0' : 'left-0'} opacity-0 group-hover/msg:opacity-100 transition-opacity duration-150 pointer-events-none z-10`}>
                                                                        <div className="px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap"
                                                                            style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)', color: 'rgba(255,255,255,0.8)', border: '1px solid rgba(255,255,255,0.1)' }}>
                                                                            {new Date(msg.timestamp).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                                                            {msg.pending && ' · gönderiliyor...'}
                                                                        </div>
                                                                    </div>
                                                                    <div className={`absolute -top-3 ${isMine ? '-left-16' : '-right-8'} opacity-0 group-hover/msg:opacity-100 transition-opacity duration-150 flex gap-1 z-20`}>
                                                                        {isMine && msg.serverId && !msg.pending && (
                                                                            <button
                                                                                onClick={() => handleStartEdit(msg)}
                                                                                className="w-6 h-6 rounded-full bg-blue-500/80 hover:bg-blue-500 flex items-center justify-center cursor-pointer"
                                                                                title="Düzenle"
                                                                            >
                                                                                <Pencil size={11} className="text-white" />
                                                                            </button>
                                                                        )}
                                                                        {isMine && msg.serverId && !msg.pending && (
                                                                            <button
                                                                                onClick={() => signalrService.deleteMessage(msg.serverId!)}
                                                                                className="w-6 h-6 rounded-full bg-red-500/80 hover:bg-red-500 flex items-center justify-center cursor-pointer"
                                                                                title="Mesajı sil"
                                                                            >
                                                                                <X size={10} className="text-white" />
                                                                            </button>
                                                                        )}
                                                                        {!isMine && canManageRoom && msg.serverId && !msg.pending && (
                                                                            <button
                                                                                onClick={() => signalrService.deleteMessage(msg.serverId!)}
                                                                                className="w-6 h-6 rounded-full bg-red-500/80 hover:bg-red-500 flex items-center justify-center cursor-pointer"
                                                                                title="Mesajı sil (yönetici)"
                                                                            >
                                                                                <X size={10} className="text-white" />
                                                                            </button>
                                                                        )}
                                                                        {!msg.pending && (
                                                                            <button
                                                                                onClick={() => setReplyingToMessage(msg)}
                                                                                className="w-6 h-6 rounded-full bg-bg-surface border border-border-main hover:bg-border-main flex items-center justify-center cursor-pointer"
                                                                                title="Yanıtla"
                                                                            >
                                                                                <Reply size={12} className="text-text-main" />
                                                                            </button>
                                                                        )}
                                                                        {saveButton(msg, 11)}
                                                                        {pinButton(msg, 11)}
                                                                        {msg.serverId && !msg.pending && (
                                                                            <div className="relative">
                                                                                <button onClick={() => setReactionPickerFor(p => p === msg.id ? null : msg.id)} className="w-6 h-6 rounded-full bg-bg-surface border border-border-main hover:bg-border-main flex items-center justify-center cursor-pointer" title="Tepki ekle">
                                                                                    <Smile size={12} className="text-text-main" />
                                                                                </button>
                                                                                {reactionPickerFor === msg.id && (
                                                                                    <div className="absolute bottom-full mb-1 right-0 flex gap-0.5 bg-bg-surface border border-border-main rounded-full px-1.5 py-1 shadow-xl z-30">
                                                                                        {['👍', '❤️', '😂', '😮', '😢', '🔥'].map(e => (
                                                                                            <button key={e} onClick={() => { haptic(); signalrService.toggleReaction(roomId, msg.serverId!, e); setReactionPickerFor(null); }}
                                                                                                className="w-7 h-7 flex items-center justify-center text-[16px] rounded-full hover:bg-border-main transition-colors cursor-pointer">
                                                                                                {e}
                                                                                            </button>
                                                                                        ))}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                                {!msg.fileUrl && <LinkPreviews text={msg.text} align={isMine ? 'end' : 'start'} />}
                                                                {msg.reactions && msg.serverId && (
                                                                    <ReactionChips reactions={msg.reactions} myUsername={username} onToggle={(e) => signalrService.toggleReaction(roomId, msg.serverId!, e)} />
                                                                )}
                                                            </div>
                                                        </div>
                                                    </motion.div>
                                                    </React.Fragment>
                                                );
                                            })}
                                        </AnimatePresence>
                                        <TypingIndicator names={[...typingUsers]} />
                                        <div className="h-2" />
                                    </div>
                                </div>
                            {/* Mesaj input */}
                            <div className="relative z-20 px-3 sm:px-4 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                                {replyingToMessage && (
                                    <div className="absolute -top-12 left-3 right-3 sm:left-4 sm:right-4 flex items-center justify-between bg-bg-surface px-4 py-2.5 rounded-xl border border-primary-main/30 shadow-lg text-sm z-10">
                                        <span className="text-primary-main flex items-center gap-2 font-medium"><Reply size={14} /> {replyingToMessage.username} yanıtlanıyor: <span className="text-text-muted truncate max-w-[150px]">{replyingToMessage.text}</span></span>
                                        <button type="button" onClick={() => setReplyingToMessage(null)} className="text-text-muted hover:text-text-main p-1 cursor-pointer"><X size={14} /></button>
                                    </div>
                                )}
                                <PastedImagePreview file={pastedImage.file} previewUrl={pastedImage.previewUrl} onCancel={pastedImage.clear} />
                                {showMoreTools && (
                                    <div onClick={() => setShowMoreTools(false)}
                                        className="sm:hidden absolute bottom-full mb-2 left-3 z-40 flex items-center gap-0.5 px-1 py-0.5 bg-bg-surface border border-border-main rounded-xl shadow-xl">
                                    <button type="button" onClick={() => { setShowGifPicker(p => !p); setShowEmojiPicker(false); }} title="GIF gönder" aria-label="GIF gönder"
                                        className={`p-2.5 transition-colors cursor-pointer min-w-[40px] min-h-[44px] flex items-center justify-center ${showGifPicker ? 'text-primary-main' : 'text-text-muted hover:text-text-main'}`}>
                                        <span className="text-[10px] font-black leading-none tracking-wide border-[1.5px] border-current rounded-[5px] px-1 py-[3px]">GIF</span>
                                    </button>
                                    <button type="button" onClick={() => fileInputRef.current?.click()} className="p-3 text-text-muted hover:text-text-main transition-colors cursor-pointer">
                                        <Paperclip size={20} />
                                    </button>
                                    {isAnaSalon && (
                                        <>
                                            <button type="button" onClick={() => { setShowSoundboard(p => !p); setShowYoutubeInput(false); setShowEmojiPicker(false); }} title="Soundboard & Ses Mağazası" data-open={showSoundboard} className="sb-trigger p-3 transition-colors cursor-pointer">
                                                <Music2 size={20} />
                                            </button>
                                            <button type="button" onClick={() => { setShowYoutubeInput(p => !p); setShowSoundboard(false); setShowEmojiPicker(false); }} title="YouTube'dan müzik aç" className={`p-3 transition-colors cursor-pointer ${showYoutubeInput ? 'text-primary-main' : 'text-text-muted hover:text-text-main'}`}>
                                                <Youtube size={20} />
                                            </button>
                                        </>
                                    )}
                                    </div>
                                )}
                                <form onSubmit={handleSendMessage}
                                    className="flex flex-row items-center p-1.5 bg-bg-surface border border-border-main rounded-xl focus-within:border-primary-main transition-all duration-200 relative z-20">
                                
                                    <button type="button" onClick={() => { setShowEmojiPicker(p => !p); setShowSoundboard(false); setShowYoutubeInput(false); }} className="p-2 sm:p-3 text-text-muted hover:text-text-main transition-colors cursor-pointer sm:ml-1">
                                        <Smile size={20} />
                                    </button>
                                    <input type="file" ref={fileInputRef} className="hidden" onChange={handleFileInputChange} />
                                    {/* Telefonda yer açmak için ek araçlar + menüsünde; masaüstünde yerinde durur */}
                                    <button type="button" onClick={() => setShowMoreTools(v => !v)} title="Diğer araçlar" aria-label="Diğer araçlar" aria-expanded={showMoreTools}
                                        className={`sm:hidden p-2 min-w-[40px] min-h-[44px] flex items-center justify-center transition-colors cursor-pointer ${showMoreTools ? 'text-primary-main' : 'text-text-muted hover:text-text-main'}`}>
                                        <Plus size={20} className={`transition-transform ${showMoreTools ? 'rotate-45' : ''}`} />
                                    </button>
                                    <div className="hidden sm:contents">
                                    <button type="button" onClick={() => { setShowGifPicker(p => !p); setShowEmojiPicker(false); }} title="GIF gönder" aria-label="GIF gönder"
                                        className={`p-2.5 transition-colors cursor-pointer min-w-[40px] min-h-[44px] flex items-center justify-center ${showGifPicker ? 'text-primary-main' : 'text-text-muted hover:text-text-main'}`}>
                                        <span className="text-[10px] font-black leading-none tracking-wide border-[1.5px] border-current rounded-[5px] px-1 py-[3px]">GIF</span>
                                    </button>
                                    <button type="button" onClick={() => fileInputRef.current?.click()} className="p-3 text-text-muted hover:text-text-main transition-colors cursor-pointer">
                                        <Paperclip size={20} />
                                    </button>
                                    {isAnaSalon && (
                                        <>
                                            <button type="button" onClick={() => { setShowSoundboard(p => !p); setShowYoutubeInput(false); setShowEmojiPicker(false); }} title="Soundboard & Ses Mağazası" data-open={showSoundboard} className="sb-trigger p-3 transition-colors cursor-pointer">
                                                <Music2 size={20} />
                                            </button>
                                            <button type="button" onClick={() => { setShowYoutubeInput(p => !p); setShowSoundboard(false); setShowEmojiPicker(false); }} title="YouTube'dan müzik aç" className={`p-3 transition-colors cursor-pointer ${showYoutubeInput ? 'text-primary-main' : 'text-text-muted hover:text-text-main'}`}>
                                                <Youtube size={20} />
                                            </button>
                                        </>
                                    )}
                                    </div>
                                
                                    <input type="text" value={messageInput} onChange={handleInputChange}
                                        onKeyDown={handleInputKeyDown} onPaste={pastedImage.onPaste} onBlur={() => setMentionQuery(null)}
                                        placeholder={isUploading ? "Dosya yükleniyor..." : slowMode.secondsLeft > 0 ? `Yavaş mod: ${slowMode.secondsLeft} sn bekle` : "Sohbete mesajını yaz..."} disabled={isUploading}
                                        className="w-full min-w-0 bg-transparent px-2 sm:px-3 py-2.5 placeholder:text-text-muted text-text-main focus:outline-none text-[15px] flex-1" autoFocus />
                                
                                    <button type="submit" disabled={(!messageInput.trim() && !pastedImage.file) || isUploading || slowMode.secondsLeft > 0}
                                        className="flex items-center justify-center px-3 sm:px-4 py-2.5 mr-0.5 rounded-xl bg-[linear-gradient(135deg,var(--color-primary-main),var(--accent-fill-end))] text-white font-semibold disabled:opacity-50 transition-all hover:brightness-110 active:scale-[0.97] shadow-sm cursor-pointer min-w-[44px] min-h-[44px]">
                                        <Send size={18} className="mr-0 sm:mr-2" />
                                        <span className="hidden sm:inline">Gönder</span>
                                    </button>
                                </form>
                                <div className="absolute bottom-full mb-2 left-0 z-50">
                                    <EmojiPicker isOpen={showEmojiPicker} onClose={() => setShowEmojiPicker(false)} onEmojiSelect={handleEmojiSelect} customEmojis={roomExtras.emojis} />
                                    <GifPicker isOpen={showGifPicker} onClose={() => setShowGifPicker(false)} onSelect={g => handleSendMessage(undefined, g.url)} />
                                </div>
                                {mentionQuery !== null && (
                                    <MentionAutocomplete candidates={mentionCandidates} activeIndex={mentionIndex} onSelect={handleSelectMention} onHover={setMentionIndex} />
                                )}
                                {isAnaSalon && (
                                    <div className="absolute bottom-full mb-2 left-0 right-0 sm:right-auto z-50">
                                        <SoundboardPanel isOpen={showSoundboard} onClose={() => setShowSoundboard(false)} roomId={roomId} apiBaseUrl={API_BASE_URL} />
                                    </div>
                                )}
                                {isAnaSalon && showYoutubeInput && (
                                    <div className="absolute bottom-full mb-2 left-0 z-50">
                                        <div className="flex flex-col gap-2 bg-bg-surface border border-border-main rounded-2xl shadow-2xl p-3 w-[320px] max-w-[calc(100vw-1.5rem)]">
                                            <div className="flex items-center gap-2">
                                                <Youtube size={18} className="text-red-500 shrink-0" />
                                                <input
                                                    type="text"
                                                    value={youtubeUrlInput}
                                                    onChange={e => setYoutubeUrlInput(e.target.value)}
                                                    onKeyDown={e => { if (e.key === 'Enter') handleStartYoutube(); }}
                                                    placeholder="YouTube linkini yapıştır..."
                                                    autoFocus
                                                    className="flex-1 min-w-0 bg-bg-base border border-border-main rounded-xl px-3 py-2 text-text-main text-sm outline-none focus:border-primary-main transition-colors"
                                                />
                                            </div>
                                            <div className="flex gap-2">
                                                <button type="button" onClick={() => handleStartYoutube()} disabled={!youtubeUrlInput.trim()}
                                                    title="Odadakilere izleme partisi daveti gönderir; kabul edenler birlikte izler"
                                                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/15 text-red-400 text-xs font-semibold hover:bg-red-500/25 transition-colors disabled:opacity-40">
                                                    <Youtube size={14} /> Aç
                                                </button>
                                                <button type="button" onClick={() => handleEnqueueYoutube()} disabled={!youtubeUrlInput.trim()}
                                                    title="Videoyu sıraya ekler; çalan bittiğinde otomatik geçilir"
                                                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-primary-main/15 text-primary-main text-xs font-semibold hover:bg-primary-main/25 transition-colors disabled:opacity-40">
                                                    <ListPlus size={14} /> Kuyruğa ekle
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                            </motion.div>

                            {/* Mobil çekmece karartması */}
                            <AnimatePresence>
                                {showMobileMembers && (
                                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                                        onClick={() => setShowMobileMembers(false)}
                                        className="fixed inset-0 bg-black/60 z-40 md:hidden" />
                                )}
                            </AnimatePresence>

                            {/* Users Sidebar — masaüstünde sabit yan panel, mobilde sağdan kayan çekmece */}
                            <motion.div variants={itemVariants}
                                className={`flex-col bg-bg-card border border-border-main shadow-card overflow-hidden shrink-0
                                    md:static md:flex md:w-[260px] md:h-auto md:rounded-2xl md:z-auto md:translate-x-0 md:transition-none
                                    fixed top-0 right-0 h-[100dvh] w-[85%] max-w-xs z-50 border-l transition-transform duration-300 ease-out
                                    ${showMobileMembers ? 'flex translate-x-0' : 'flex translate-x-full md:translate-x-0'}`}>
                                <div className="p-5 border-b border-border-main bg-bg-surface/30">
                                    <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wider flex items-center justify-between gap-2 mb-4">
                                        <span>Odada Olanlar</span>
                                        <div className="flex items-center gap-2">
                                            <span className="bg-bg-surface px-2.5 py-1 rounded-[8px] border border-border-main text-text-main font-semibold text-[12px]">
                                                {Math.max(1, new Set(usersInRoom.map(u => u.username)).size)}
                                            </span>
                                            <button onClick={() => setShowMobileMembers(false)} className="md:hidden p-1 rounded-lg text-text-muted hover:text-text-main hover:bg-bg-surface transition-colors" title="Kapat">
                                                <X size={16} />
                                            </button>
                                        </div>
                                    </h3>
                                    <div className="flex flex-col gap-2">
                                        <span className="text-[13px] text-text-muted font-medium">Sistem Sesi</span>
                                        <input type="range" min="0" max="1" step="0.01" value={masterVolume}
                                            onChange={e => setMasterVolume(parseFloat(e.target.value))}
                                            className="w-full h-1.5 bg-bg-base rounded-full appearance-none cursor-pointer accent-primary-main" />
                                    </div>
                                </div>

                                <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
                                    <AnimatePresence>
                                        {sortedUsers.map((u) => {
                                            const isSpeaking = [...speakingUsers].some(id => id === u.connectionId);
                                            const badge = roleBadgeEmoji(u.role);
                                            return (
                                                <motion.div layout {...voiceMemberMotion} key={u.connectionId}
                                                    className="relative flex flex-col gap-2 p-3 rounded-[16px] border border-transparent hover:border-border-main hover:bg-bg-surface transition-colors duration-200">
                                                    <div className="flex items-center justify-between cursor-pointer"
                                                        onClick={(e) => { setPopoverAnchor(e.currentTarget.getBoundingClientRect()); setPopoverUserConnId(prev => prev === u.connectionId ? null : u.connectionId); }}>
                                                        <div className="flex items-center gap-3">
                                                            <div className="relative">
                                                                {/* SM3.0: konuşma aurası */}
                                                                <SpeakingAura active={isSpeaking} />
                                                                <span className="voice-join-ring z-0" />
                                                                <div className={`relative z-10 w-10 h-10 rounded-full bg-bg-surface flex items-center justify-center overflow-hidden border-2 shadow-sm transition-all duration-150 text-xl ${isSpeaking ? 'border-emerald-500 shadow-[0_0_16px_rgba(16,185,129,0.5)]' : 'border-primary-main'}`}>
                                                                    {renderAvatar(u.avatarId || 'default')}
                                                                </div>
                                                                <div className={`absolute -bottom-1 -right-1 w-3 h-3 ${STATUS_COLORS[u.username === username ? myStatus : 'online']} rounded-full border-[2.5px] border-bg-card z-20`} />
                                                            </div>
                                                            <div>
                                                                <span className="font-semibold text-[14px] text-text-main truncate max-w-[110px] flex items-center gap-1">
                                                                    {u.username} {badge && <span title={u.role === 'owner' ? 'Kurucu' : 'Moderatör'}>{badge}</span>} {u.connectionId === signalrService.connectionId && <span className="text-[11px] text-text-muted font-normal">(Sen)</span>}
                                                                    <SpeakingBars active={isSpeaking} className="ml-0.5" />
                                                                    {(u.connectionId === signalrService.connectionId ? deafened : deafenedUsers[u.connectionId]) ? (
                                                                        <span title="Sağırlaştırıldı" className="flex items-center justify-center">
                                                                            <HeadphoneOff size={12} className="text-red-500 flex-shrink-0" />
                                                                        </span>
                                                                    ) : (u.connectionId === signalrService.connectionId ? isMuted : mutedUsers[u.connectionId]) && (
                                                                        <span title="Mikrofonu kapalı" className="flex items-center justify-center">
                                                                            <MicOff size={12} className="text-red-500 flex-shrink-0" />
                                                                        </span>
                                                                    )}
                                                                </span>
                                                                {connectionIssues.has(u.connectionId)
                                                                    ? <span title="Ses baglantisi kurulamadi — karsi taraf seni duyamiyor olabilir" className="text-[11px] text-amber-400/80">⚠ bağlanılamadı</span>
                                                                    : <span className="text-[11px] text-text-muted flex items-center gap-1.5">
                                                                        {u.connectionId === signalrService.connectionId ? STATUS_LABELS[myStatus] : 'Çevrimiçi'}
                                                                        {peerPings.has(u.connectionId) && (
                                                                            <span className="flex items-center gap-1" title="Bu kişiyle aranızdaki gecikme">
                                                                                <SignalBars ms={peerPings.get(u.connectionId)} />
                                                                                <span className="font-mono tabular-nums text-[10px]">{peerPings.get(u.connectionId)} ms</span>
                                                                            </span>
                                                                        )}
                                                                    </span>}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {popoverUserConnId === u.connectionId && (
                                                        <PopoverPortal anchorRect={popoverAnchor} onClose={() => setPopoverUserConnId(null)}>
                                                            <UserPopoverCard
                                                                user={{ userId: u.userId, username: u.username, avatarId: u.avatarId, customStatus: 'online', role: u.role }}
                                                                isSelf={u.username === username}
                                                                viewerRole={myRole}
                                                                onSendMessage={() => { setPopoverUserConnId(null); onOpenDM?.({ userId: u.userId, username: u.username, avatarId: u.avatarId }); }}
                                                                onEditProfile={() => { setPopoverUserConnId(null); onOpenProfile?.(); }}
                                                                onSetModerator={u.userId ? (make) => handleSetModerator(u.userId!, make) : undefined}
                                                                onKick={u.userId ? () => handleKickUser(u.userId!) : undefined}
                                                                onBan={u.userId ? () => handleBanUser(u.userId!) : undefined}
                                                            />
                                                        </PopoverPortal>
                                                    )}

                                                    {u.username !== username && (
                                                        <div className="flex items-center gap-2 pl-[52px] pr-2 opacity-60 hover:opacity-100 transition-opacity">
                                                            {(userVolumes[u.username] ?? 1.0) === 0 ? <VolumeX size={14} className="text-text-muted" /> : <Volume1 size={14} className="text-text-muted" />}
                                                            <input type="range" min="0" max="1" step="0.01" value={userVolumes[u.username] ?? 1.0}
                                                                onChange={e => setUserVolumes(prev => ({ ...prev, [u.username]: parseFloat(e.target.value) }))}
                                                                className="w-full h-1 bg-bg-base rounded-full appearance-none cursor-pointer accent-primary-main" />
                                                            <Volume2 size={14} className="text-text-muted" />
                                                        </div>
                                                    )}
                                                </motion.div>
                                            );
                                        })}
                                    </AnimatePresence>
                                </div>
                            </motion.div>
                        </div>
                    </>
                )}
            </motion.div>
        </div>
    );
};

export default ChatRoom;

