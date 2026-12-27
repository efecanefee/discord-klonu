import { formatClock } from '../utils/timeFormat';
import ComposerInput from './ComposerInput';
import ChatImage from './ChatImage';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Send, Check, CheckCheck, X, Pencil, Reply, Smile, Paperclip, Pin, PinOff, MoreVertical, Ban, ShieldCheck } from 'lucide-react';
import PastedImagePreview from './PastedImagePreview';
import { usePastedImage } from '../hooks/usePastedImage';
import { renderAvatar } from '../constants/avatars';
import signalrService from '../services/signalrService';
import EmojiPicker from './EmojiPicker';
import GifPicker from './GifPicker';
import MessageFileAttachment from './MessageFileAttachment';
import InlineMessageEditor from './InlineMessageEditor';
import TypingIndicator from './TypingIndicator';
import EditedTag from './EditedTag';
import LinkPreviews from './LinkPreviews';
import { useStickToBottom } from '../hooks/useStickToBottom';
import { renderMarkdown } from '../utils/markdown';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL, uploadErrorMessage } from '../utils/uploadLimits';
import { useChatPrefs, dmMuteKey, blockUser, unblockUser, setDmPinned, loadChatPrefs } from '../utils/chatPrefs';
import MuteMenuButton from './MuteMenuButton';
import SaveMessageButton from './SaveMessageButton';
import SavedMessagesButton from './SavedMessagesButton';
import AnchoredPanel from './AnchoredPanel';
import MessageSearchButton, { type MessageSearchFilters, type MessageSearchResult } from './MessageSearchButton';
import { haptic } from '../utils/haptics';

// Metindeki http(s) linklerini tıklanabilir yapar; doğrudan resim/GIF linki görsel olarak açılır
const linkify = (text: string, onDark: boolean): React.ReactNode[] =>
  text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    if (/\.(jpe?g|gif|png|webp)(\?.*)?$/i.test(part)) {
      return (
        <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="block my-1 w-fit" onClick={e => e.stopPropagation()}>
          <ChatImage src={part} alt="" loading="lazy" className="max-w-[260px] sm:max-w-[340px] max-h-64 rounded-lg object-contain bg-black/20" />
        </a>
      );
    }
    return (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
        className={`underline underline-offset-2 break-all ${onDark ? 'text-white' : 'text-blue-400 hover:text-blue-300'}`}>
        {part}
      </a>
    );
  });

interface DirectMessage {
  id: number;
  senderId: string;
  receiverId: string;
  content: string;
  createdAt: string;
  isRead: boolean;
  isDeleted: boolean;
  isEdited?: boolean;
  replyToId?: number;
  fileUrl?: string;
  fileName?: string;
  senderUsername?: string;
  senderAvatarId?: string;
  senderCustomStatus?: string;
}

interface UserData {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  avatarId: string;
  customStatus: string;
  lastSeen?: string;
}

interface DMChatRoomProps {
  currentUser: { id: string; username: string };
  targetUser: UserData;
  API_BASE_URL: string;
  onLeave: () => void;
  // Oda içi overlay'de sağ üstteki kapat butonuna yer bırak
  reserveCloseSpace?: boolean;
}

const DMChatRoom: React.FC<DMChatRoomProps> = ({ currentUser, targetUser, API_BASE_URL, onLeave, reserveCloseSpace }) => {
  const chatPrefs = useChatPrefs();
  const iBlocked = chatPrefs.blocked.some(b => b.id === targetUser.id);
  const blockedMe = chatPrefs.blockedBy.includes(targetUser.id);
  const isPinned = chatPrefs.pinnedDms.includes(targetUser.id);
  const [showMore, setShowMore] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);

  const toggleBlock = async () => {
    setShowMore(false);
    if (iBlocked) { await unblockUser(targetUser.id); return; }
    if (!window.confirm(`${targetUser.username} engellensin mi?\n\nSana mesaj gönderemez, odalardaki mesajları gizlenir. İstediğin zaman engeli kaldırabilirsin.`)) return;
    await blockUser({ id: targetUser.id, username: targetUser.username, avatarId: targetUser.avatarId });
  };

  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [replyingToMessage, setReplyingToMessage] = useState<DirectMessage | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  // Giden "yazıyor" sinyali her tuşta değil ~2.5 sn'de bir gönderilir
  const lastTypingSentRef = useRef(0);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const pastedImage = usePastedImage();
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // "Yeni Mesajlar" ayracının üstünde duracağı mesajın id'si (history'den)
  const [firstUnreadId, setFirstUnreadId] = useState<number | null>(null);

  useEffect(() => {
    fetchHistory();

    const handleReceiveMessage = (dm: DirectMessage) => {
      if (
        (dm.senderId === currentUser.id && dm.receiverId === targetUser.id) ||
        (dm.senderId === targetUser.id && dm.receiverId === currentUser.id)
      ) {
        setMessages(prev => [...prev, dm]);
        if (dm.senderId === targetUser.id) {
          setIsTyping(false);
          signalrService.sendMarkAsRead(targetUser.id);
        }
      }
    };

    const handleTyping = (userId: string) => {
      if (userId === targetUser.id) {
        setIsTyping(true);
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => {
          setIsTyping(false);
        }, 3000);
      }
    };

    const handleMessagesRead = (userId: string) => {
      if (userId === targetUser.id) {
        setMessages(prev => prev.map(m => 
          (m.senderId === currentUser.id && !m.isRead) ? { ...m, isRead: true } : m
        ));
      }
    };

    signalrService.sendMarkAsRead(targetUser.id);

    signalrService.onReceiveDirectMessage(handleReceiveMessage);
    signalrService.onUserTyping(handleTyping);
    signalrService.onMessagesRead(handleMessagesRead);

    // Düzenleme ve silme eventleri
    const handleMessageEdited = (msgId: number, newContent: string) => {
      setMessages(prev => prev.map(m => m.id === msgId ? { ...m, content: newContent, isEdited: true } : m));
    };

    const handleMessageDeleted = (msgId: number) => {
      setMessages(prev => prev.filter(m => m.id !== msgId));
    };

    signalrService.onDirectMessageEdited(handleMessageEdited);
    signalrService.onDirectMessageDeleted(handleMessageDeleted);

    return () => {
      signalrService.offReceiveDirectMessage(handleReceiveMessage);
      signalrService.offUserTyping(handleTyping);
      signalrService.offMessagesRead(handleMessagesRead);
      signalrService.offDirectMessageEdited(handleMessageEdited);
      signalrService.offDirectMessageDeleted(handleMessageDeleted);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, [targetUser.id, currentUser.id]);

  // Sohbet en son mesajdan açılır, alttayken yeni mesajda altta kalır
  const lastMessage = messages[messages.length - 1];
  const { onScroll: handleChatScroll, scrollToBottom } = useStickToBottom(chatScrollRef, {
    contentKey: `${isLoading}:${messages.length}:${lastMessage?.id}:${isTyping}`,
    resetKey: targetUser.id,
  });

  // Arama: sunucuda, bu kişiyle olan tüm mesajlarda
  const searchDm = useCallback(async (f: MessageSearchFilters): Promise<MessageSearchResult[]> => {
    const params = new URLSearchParams();
    if (f.query) params.set('q', f.query);
    if (f.from) params.set('from', f.from);
    if (f.after != null) params.set('after', String(f.after));
    if (f.before != null) params.set('before', String(f.before));
    if (f.has) params.set('has', f.has);
    const res = await fetch(`${API_BASE_URL}/api/directmessages/${encodeURIComponent(targetUser.id)}/search?${params}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });
    if (!res.ok) throw new Error('search failed');
    const rows: { id: number; senderId: string; content: string; createdAt: string; fileUrl?: string | null; fileName?: string | null }[] = await res.json();
    const myAvatar = localStorage.getItem('avatarId') || 'default';
    return rows.map(r => {
      const mine = r.senderId === currentUser.id;
      // Sunucu UTC DateTime'ı "Z" olmadan döndürebilir
      const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(r.createdAt) ? r.createdAt : `${r.createdAt}Z`;
      return {
        id: r.id,
        username: mine ? currentUser.username : targetUser.username,
        avatarId: mine ? myAvatar : targetUser.avatarId,
        text: r.content,
        timestamp: new Date(iso).getTime(),
        fileUrl: r.fileUrl,
        fileName: r.fileName,
      };
    });
  }, [API_BASE_URL, targetUser.id, targetUser.username, targetUser.avatarId, currentUser.id, currentUser.username]);
  const dmSearchPeople = useMemo(() => [
    { value: 'me', label: 'Ben' },
    { value: 'them', label: targetUser.username },
  ], [targetUser.username]);
  const jumpToDm = (id: number): boolean => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return false;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('msg-flash');
    void el.offsetWidth;
    el.classList.add('msg-flash');
    return true;
  };

  const fetchHistory = async () => {
    setIsLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE_URL}/api/directmessages/${targetUser.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data: DirectMessage[] = await res.json();
        // "Yeni Mesajlar" ayracı: karşı taraftan gelen ilk okunmamış mesaj
        // (sendMarkAsRead hepsini okundu yapmadan önce yakala)
        const firstUnread = data.find(m => m.senderId === targetUser.id && !m.isRead);
        setFirstUnreadId(firstUnread ? firstUnread.id : null);
        setMessages(data);
      }
    } catch (e) {
      console.error("DM geçmişi çekilemedi:", e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const pasted = pastedImage.take();
    if (pasted) handleFileUpload(pasted);

    if (!newMessage.trim()) return;
    haptic();
    scrollToBottom();

    const sent = await signalrService.sendDirectMessage(targetUser.id, newMessage.trim(), replyingToMessage?.id);
    // Karşı taraf az önce engellemiş olabilir: tercihleri tazele, giriş kutusu kapansın
    if (!sent) { loadChatPrefs(); return; }
    lastTypingSentRef.current = 0;
    setNewMessage('');
    setReplyingToMessage(null);
  };

  const startEditing = (msg: DirectMessage) => {
    setEditingMessageId(msg.id);
    setEditText(msg.content);
  };
  const cancelEditing = () => {
    setEditingMessageId(null);
    setEditText('');
  };
  const saveEditing = () => {
    const next = editText.trim();
    const original = messages.find(m => m.id === editingMessageId)?.content;
    if (editingMessageId && next && next !== original) {
      signalrService.editDirectMessage(editingMessageId, next);
      setMessages(prev => prev.map(m => m.id === editingMessageId ? { ...m, content: next, isEdited: true } : m));
    }
    cancelEditing();
  };

  // Boş kutuda ↑ = son mesajını düzenle
  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'ArrowUp' || newMessage) return;
    const lastMine = [...messages].reverse().find(m => m.senderId === currentUser.id && !m.isDeleted && !m.fileUrl);
    if (lastMine) { e.preventDefault(); startEditing(lastMine); }
  };

  const handleTypingStart = () => {
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2500) return;
    lastTypingSentRef.current = now;
    signalrService.sendUserTyping(targetUser.id);
  };

  const handleFileUpload = async (file: File) => {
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
      if (!await signalrService.sendDirectFileMessage(targetUser.id, data.url, file.name)) loadChatPrefs();
    } catch (err) {
      console.error('DM dosya yükleme hatası:', err);
      alert(uploadErrorMessage(err));
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileUpload(file);
    e.target.value = '';
  };

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-panel-deep relative">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-[20%] -right-[10%] w-[70vw] h-[70vw] rounded-full bg-primary-main/5 blur-[120px]" />
        <div className="absolute -bottom-[20%] -left-[10%] w-[60vw] h-[60vw] rounded-full bg-[rgba(var(--accent-light-rgb),0.05)] blur-[120px]" />
      </div>

      <div className="h-16 sm:h-[88px] shrink-0 border-b border-white/5 bg-white/[0.02] flex items-center justify-between gap-2 px-2 sm:px-8 relative z-10">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <button
            onClick={onLeave}
            className="shrink-0 p-2 sm:p-3 min-w-[40px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center hover:bg-white/10 rounded-xl text-white/50 hover:text-white transition-colors cursor-pointer"
          >
            ←
          </button>
          <div className="relative shrink-0">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full overflow-hidden flex items-center justify-center text-2xl bg-panel-raised border border-panel-line shadow-lg">
              {renderAvatar(targetUser.avatarId)}
            </div>
            <div className={`absolute -bottom-1 -right-1 w-4 h-4 border-2 border-panel-deep rounded-full ${targetUser.customStatus === 'online' ? 'bg-green-500' : targetUser.customStatus === 'idle' ? 'bg-yellow-500' : targetUser.customStatus === 'dnd' ? 'bg-red-500' : 'bg-gray-500'}`} />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-semibold text-white flex items-center gap-2 truncate">
              {targetUser.username}
            </h2>
            <p className="text-xs sm:text-sm text-white/50 truncate">
              {targetUser.customStatus === 'online' ? 'Çevrimiçi' : targetUser.customStatus === 'idle' ? 'Boşta' : targetUser.customStatus === 'dnd' ? 'Rahatsız Etmeyin' : targetUser.lastSeen ? `Son görülme: ${(() => {
                const date = new Date(targetUser.lastSeen);
                const now = new Date();
                const isToday = date.getDate() === now.getDate() && date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
                const timeStr = formatClock(date);
                return isToday ? `Bugün ${timeStr}` : `${date.toLocaleDateString()} ${timeStr}`;
              })()}` : 'Çevrimdışı'}
            </p>
          </div>
        </div>

        <div className={`flex items-center gap-0.5 sm:gap-1.5 shrink-0 ${reserveCloseSpace ? 'mr-10' : ''}`}>
          <button onClick={() => setDmPinned(targetUser.id, !isPinned)} disabled={iBlocked}
            title={isPinned ? 'Sabitlemeyi kaldır' : 'Sohbeti en üste sabitle'} aria-label={isPinned ? 'Sabitlemeyi kaldır' : 'Sohbeti sabitle'}
            className={`p-2 sm:p-2.5 rounded-xl transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${isPinned ? 'text-primary-main bg-primary-main/10' : 'text-white/50 hover:text-white hover:bg-white/10'}`}>
            {isPinned ? <PinOff size={18} /> : <Pin size={18} />}
          </button>
          <MessageSearchButton search={searchDm} people={dmSearchPeople} myUsername={currentUser.username} onJump={jumpToDm} resetKey={targetUser.id}
            className="relative p-2 sm:p-2.5 rounded-xl text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" />
          <MuteMenuButton muteKey={dmMuteKey(targetUser.id)} targetLabel="Sohbeti"
            className="p-2 sm:p-2.5 rounded-xl text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" />
          <SavedMessagesButton className="p-2 sm:p-2.5 rounded-xl text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer" />
          <button ref={moreButtonRef} onClick={() => setShowMore(o => !o)} title="Diğer" aria-label="Diğer seçenekler"
            className="p-2 sm:p-2.5 rounded-xl text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer">
            <MoreVertical size={18} />
          </button>
          <AnchoredPanel open={showMore} anchorRef={moreButtonRef} onClose={() => setShowMore(false)} width={210}>
            <div className="p-1.5">
              <button onClick={toggleBlock}
                className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${iBlocked ? 'text-emerald-300 hover:bg-emerald-500/10' : 'text-red-400 hover:bg-red-500/10'}`}>
                {iBlocked ? <><ShieldCheck size={15} /> Engeli kaldır</> : <><Ban size={15} /> Engelle</>}
              </button>
            </div>
          </AnchoredPanel>
        </div>
      </div>

      <div ref={chatScrollRef} onScroll={handleChatScroll} className="flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6 space-y-6 msg-list">
        {isLoading ? (
          <div className="flex items-center justify-center h-full text-white/30">Yükleniyor...</div>
        ) : messages.length === 0 ? (
          <div className="flex items-center justify-center h-full text-white/30 text-sm">
            Henüz mesaj yok
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isMe = msg.senderId === currentUser.id;
            const replyMsg = msg.replyToId ? messages.find(m => m.id === msg.replyToId) : null;

            return (
              <React.Fragment key={msg.id || idx}>
              {msg.id === firstUnreadId && (
                <div className="flex items-center gap-3 my-3" aria-label="Yeni mesajlar">
                  <div className="flex-1 h-px bg-red-400/50" />
                  <span className="text-[10px] font-medium text-red-400">Yeni Mesajlar</span>
                  <div className="flex-1 h-px bg-red-400/50" />
                </div>
              )}
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className={`flex w-full group/msg ${isMe ? 'justify-end' : 'justify-start'}`}
              >
                <div className="flex flex-col max-w-[70%]">
                  {replyMsg && (
                    <div className={`flex items-center gap-2 mb-1 text-xs text-white/50 cursor-pointer hover:text-white/80 transition-colors ${isMe ? 'justify-end' : 'justify-start'}`} onClick={() => {
                        const el = document.getElementById(`msg-${replyMsg.id}`);
                        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}>
                      <div className="w-4 h-4 rounded border-l-2 border-t-2 border-white/20 opacity-50 ml-2" />
                      <span className="font-semibold">{replyMsg.senderId === currentUser.id ? 'Sen' : replyMsg.senderUsername || targetUser.username}</span>
                      <span className="truncate max-w-[150px]">{replyMsg.content}</span>
                    </div>
                  )}
                  
                  <div className="relative flex items-center gap-2" id={`msg-${msg.id}`}>
                    <div className={`absolute top-1 ${isMe ? '-left-[124px]' : '-right-16'} flex gap-1 opacity-0 group-hover/msg:opacity-100 transition-opacity z-20`}>
                        {isMe && !msg.isDeleted && (
                          <>
                            <button onClick={() => startEditing(msg)} className="w-6 h-6 rounded-full bg-blue-500/80 hover:bg-blue-500 flex items-center justify-center text-white" title="Düzenle">
                               <Pencil size={11} />
                            </button>
                            <button onClick={() => signalrService.deleteDirectMessage(msg.id)} className="w-6 h-6 rounded-full bg-red-500/80 hover:bg-red-500 flex items-center justify-center text-white" title="Sil">
                               <X size={11} />
                            </button>
                          </>
                        )}
                        <button onClick={() => setReplyingToMessage(msg)} className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white" title="Yanıtla">
                           <Reply size={12} />
                        </button>
                        <SaveMessageButton
                          className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                          iconClassName="text-white/70"
                          payload={() => ({
                            kind: 'dm', location: `${targetUser.username} ile özel mesaj`,
                            author: isMe ? currentUser.username : (msg.senderUsername || targetUser.username),
                            authorAvatarId: isMe ? undefined : (msg.senderAvatarId || targetUser.avatarId),
                            text: msg.content, fileUrl: msg.fileUrl, fileName: msg.fileName,
                            messageTs: new Date(msg.createdAt).getTime(),
                          })} />
                    </div>

                    <div 
                      className={`msg-bubble rounded-2xl px-5 py-3 cursor-pointer ${editingMessageId === msg.id ? 'msg-editing' : ''} ${isMe ? 'bg-primary-main text-white rounded-br-none shadow-[0_4px_20px_rgba(var(--accent-rgb),0.3)]' : 'bubble-in text-white/90 rounded-bl-none shadow-lg'}`}
                      title="Kopyalamak için tıkla"
                      onClick={() => { if (!msg.fileUrl && editingMessageId !== msg.id) navigator.clipboard.writeText(msg.content); }}
                    >
                      {msg.fileUrl && <MessageFileAttachment fileUrl={msg.fileUrl} fileName={msg.fileName} onDark={isMe} />}
                      {editingMessageId === msg.id ? (
                        <InlineMessageEditor value={editText} onChange={setEditText} onSave={saveEditing} onCancel={cancelEditing} onDark={isMe} />
                      ) : (!msg.fileUrl || !msg.content.startsWith('[Dosya:')) && (
                        <p className="msg-text text-[15px] leading-relaxed break-words whitespace-pre-wrap">{renderMarkdown(msg.content, `dm${msg.id}`, (t, k) => <React.Fragment key={k}>{linkify(t, isMe)}</React.Fragment>)}{msg.isEdited && <EditedTag />}</p>
                      )}
                      <div className={`flex items-center gap-1.5 mt-2 text-[10px] ${isMe ? 'text-white/60 justify-end' : 'text-white/40'}`}>
                        <span>{formatClock(msg.createdAt)}</span>
                        {isMe && (
                          msg.isRead ? <CheckCheck size={12} className="text-blue-300" /> : <Check size={12} />
                        )}
                      </div>
                    </div>
                  </div>
                  {!msg.fileUrl && !msg.isDeleted && editingMessageId !== msg.id && <LinkPreviews text={msg.content} align={isMe ? 'end' : 'start'} />}
                </div>
              </motion.div>
              </React.Fragment>
            );
          })
        )}

        <TypingIndicator names={isTyping ? [targetUser.username] : []} />
      </div>

      {/* Input Area */}
      <div className="p-4 sm:p-6 bg-panel-deep border-t border-white/5 sticky bottom-0 z-20 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {replyingToMessage && (
          <div className="flex items-center justify-between mb-2 bg-white/5 rounded-xl px-4 py-2 border border-white/10">
            <div className="flex items-center gap-2 text-sm text-white/70">
              <Reply size={14} className="text-primary-main" />
              <span className="font-semibold">{replyingToMessage.senderId === currentUser.id ? 'Kendine' : targetUser.username}</span>
              <span>yanıt veriliyor:</span>
              <span className="truncate max-w-[200px] text-white/40">{replyingToMessage.content}</span>
            </div>
            <button onClick={() => setReplyingToMessage(null)} className="text-white/40 hover:text-white transition-colors cursor-pointer">
              <X size={16} />
            </button>
          </div>
        )}
        {(iBlocked || blockedMe) ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5 text-sm text-white/60">
            <span className="flex items-center gap-2"><Ban size={16} className="shrink-0 text-red-400/80" />
              {iBlocked ? 'Bu kullanıcıyı engelledin. Mesaj gönderemezsiniz.' : 'Bu kullanıcıya mesaj gönderemezsin.'}
            </span>
            {iBlocked && (
              <button onClick={toggleBlock} className="shrink-0 font-semibold text-primary-main hover:underline cursor-pointer">Engeli kaldır</button>
            )}
          </div>
        ) : (<>
        {!editingMessageId && <PastedImagePreview file={pastedImage.file} previewUrl={pastedImage.previewUrl} onCancel={pastedImage.clear} />}
        <form onSubmit={handleSendMessage} className="relative flex items-center bg-panel-raised/50 border border-white/10 rounded-2xl transition-all shadow-inner focus-within:border-primary-main/50 focus-within:bg-panel-raised/80">
          <div className="relative">
            <button type="button" onClick={() => setShowEmojiPicker(!showEmojiPicker)} className="p-3 text-white/30 hover:text-white transition-colors cursor-pointer">
              <Smile size={20} />
            </button>
            <AnimatePresence>
              {showEmojiPicker && (
                <div className="absolute bottom-full left-0 mb-2 z-50">
                  <EmojiPicker onEmojiSelect={(emoji) => {
                    setNewMessage(prev => prev + emoji);
                    setShowEmojiPicker(false);
                    handleTypingStart();
                  }} isOpen={showEmojiPicker} onClose={() => setShowEmojiPicker(false)} />
                </div>
              )}
            </AnimatePresence>
          </div>
          <div className="relative">
            <button type="button" onClick={() => { setShowGifPicker(p => !p); setShowEmojiPicker(false); }} title="GIF gönder" aria-label="GIF gönder"
              className={`p-2 transition-colors cursor-pointer ${showGifPicker ? 'text-primary-main' : 'text-white/30 hover:text-white'}`}>
              <span className="text-[10px] font-black leading-none tracking-wide border-[1.5px] border-current rounded-[5px] px-1 py-[3px]">GIF</span>
            </button>
            <GifPicker isOpen={showGifPicker} onClose={() => setShowGifPicker(false)}
              onSelect={g => { scrollToBottom(); signalrService.sendDirectMessage(targetUser.id, g.url, replyingToMessage?.id); setReplyingToMessage(null); }} />
          </div>
          <button type="button" onClick={() => fileInputRef.current?.click()} disabled={isUploading} className="p-3 text-white/30 hover:text-white transition-colors cursor-pointer disabled:opacity-50">
            <Paperclip size={20} />
          </button>
          <input type="file" ref={fileInputRef} className="hidden" onChange={handleFileInputChange} />

          <ComposerInput
            value={newMessage}
            onChange={(e) => {
              setNewMessage(e.target.value);
              handleTypingStart();
            }}
            onPaste={pastedImage.onPaste}
            onKeyDown={(e) => { if (e.key === 'Escape' && pastedImage.file) { pastedImage.clear(); return; } handleInputKeyDown(e); }}
            placeholder={isUploading ? 'Dosya yükleniyor...' : `@${targetUser.username} kişisine mesaj`}
            disabled={isUploading}
            className="w-full bg-transparent py-4 text-[15px] text-white placeholder:text-white/30 outline-none flex-1"
          />
          <button
            type="submit"
            disabled={!newMessage.trim() && !(pastedImage.file && !editingMessageId)}
            className="mr-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-primary-main text-white hover:bg-primary-hover disabled:opacity-50 disabled:hover:bg-primary-main transition-all cursor-pointer"
          >
            <Send size={18} />
          </button>
        </form>
        </>)}
      </div>
    </div>
  );
};

export default DMChatRoom;
