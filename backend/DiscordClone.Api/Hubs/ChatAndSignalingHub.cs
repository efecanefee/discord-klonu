using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using System.Collections.Concurrent;
using DiscordClone.Api.Data;
using DiscordClone.Api.Models;
using DiscordClone.Api.Services;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;
using System.Text.RegularExpressions;

namespace DiscordClone.Api.Hubs
{
    [Authorize] // Sadece JWT'si geçerli olanlar bağlanabilir
    public class ChatAndSignalingHub : Hub
    {
        private static readonly ConcurrentDictionary<string, int> _userConnectionCounts = new();
        private static readonly ConcurrentDictionary<string, string> _userConnections = new();
        private static readonly ConcurrentDictionary<string, ConcurrentDictionary<string, RoomUserDto>> _roomUsers = new();
        // Mute durumu: connectionId -> isMuted
        private static readonly ConcurrentDictionary<string, bool> _muteStatus = new();
        // Sağırlaştırma durumu: connectionId -> isDeafened
        private static readonly ConcurrentDictionary<string, bool> _deafenStatus = new();
        // Ses kanalları: voiceKey -> (connectionId -> VoiceUserDto). Metin kanalı presence'ından bağımsız.
        private static readonly ConcurrentDictionary<string, ConcurrentDictionary<string, VoiceUserDto>> _voiceUsers = new();
        // Soundboard spam koruması: connectionId -> son ses basma zamanı
        private static readonly ConcurrentDictionary<string, DateTime> _lastSoundAt = new();
        // Oda başına aktif YouTube oynatma durumu (geç katılanlar için)
        private static readonly ConcurrentDictionary<string, YoutubeRoomState> _youtubeStates = new();

        public class YoutubeQueueItem
        {
            public string VideoId { get; set; } = string.Empty;
            public string AddedBy { get; set; } = string.Empty;
        }

        public class YoutubeRoomState
        {
            public string VideoId { get; set; } = string.Empty;
            public bool IsPlaying { get; set; }
            public double PositionSeconds { get; set; }
            public long UpdatedAtUnixMs { get; set; }
            public string StartedBy { get; set; } = string.Empty;
            // "audio": herkes otomatik dinler; "video": watch party — davet gider,
            // kabul eden birlikte izler.
            public string Mode { get; set; } = "audio";
            // Sıradaki videolar (bellek-içi; mutasyonlar lock(this) ile)
            public List<YoutubeQueueItem> Queue { get; } = new();
            // NextYoutube idempotency: son geçiş zamanı (çift ENDED sinyaline karşı)
            public long LastAdvanceUnixMs { get; set; }
        }

        private readonly AppDbContext _db;
        private readonly IRoomAuthorizationService _roomAuth;
        private readonly IPushNotificationService _push;
        private readonly IWeeklyStatsService _weeklyStats;
        private readonly IRoomModerationCache _moderation;

        public ChatAndSignalingHub(AppDbContext db, IRoomAuthorizationService roomAuth, IPushNotificationService push, IWeeklyStatsService weeklyStats, IRoomModerationCache moderation)
        {
            _moderation = moderation;
            _db = db;
            _roomAuth = roomAuth;
            _push = push;
            _weeklyStats = weeklyStats;
        }

        private static readonly Regex MentionRegex = new(@"@([\p{L}\p{N}_.-]+)", RegexOptions.Compiled);

        private static string Preview(string text, int max = 140) =>
            text.Length <= max ? text : text[..(max - 1)] + "…";

        // Yavaş mod kontrolü. Kurucu ve moderatörler muaf. Yazamıyorsa göndereni
        // bilgilendirir ve false döner.
        private async Task<bool> PassSlowModeAsync(string messageKey, string? userId, RoomModeration mod)
        {
            if (mod.SlowModeSeconds <= 0 || mod.IsSystemRoom || string.IsNullOrEmpty(userId)) return true;
            if (await _roomAuth.CanManageAsync(mod.RoomId, userId)) return true;
            var wait = _moderation.TryConsumeSlowMode(userId, messageKey, mod.SlowModeSeconds);
            if (wait <= 0) return true;
            await Clients.Caller.SendAsync("MessageRejected", messageKey, "slowmode", wait);
            return false;
        }

        // Yasaklı kelimeleri • ile örter (uzunluk korunur)
        private static string ApplyWordFilter(string text, RoomModeration mod)
        {
            try { return RoomModerationCache.Mask(text, mod.BannedWords); }
            catch (RegexMatchTimeoutException) { return text; }
        }

        // İki kullanıcıdan biri diğerini engellediyse aralarında DM olmaz
        private Task<bool> IsBlockedEitherWayAsync(string a, string b) =>
            _db.UserBlocks.AnyAsync(x => (x.BlockerId == a && x.BlockedId == b) || (x.BlockerId == b && x.BlockedId == a));

        private Task<bool> IsMutedAsync(string userId, string targetKey)
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            return _db.UserMutes.AnyAsync(m => m.UserId == userId && m.TargetKey == targetKey && (m.UntilMs == null || m.UntilMs > now));
        }

        private async Task EnsureCanDirectMessageAsync(string senderId, string receiverId)
        {
            if (await IsBlockedEitherWayAsync(senderId, receiverId))
                throw new HubException("Bu kullanıcıyla mesajlaşamazsın.");
        }

        // Odaya yazma izni: bu bağlantı gerçekten bu odaya/kanala katılmış olmalı, topluluk
        // odasında yasaklı olmamalı, gizli odada hâlâ üye olmalı (atılan/yasaklanan biri
        // sayfayı kapatmasa bile yazamaz). İzin yoksa göndereni bilgilendirir.
        private async Task<bool> CanPostAsync(string roomKey, string? userId, RoomModeration mod)
        {
            var ok = !string.IsNullOrEmpty(userId)
                && _userConnections.TryGetValue(Context.ConnectionId, out var current) && current == roomKey;
            if (ok && !mod.IsSystemRoom)
            {
                ok = !await _db.RoomBans.AnyAsync(b => b.RoomId == mod.RoomId && b.UserId == userId)
                    && (!mod.IsPrivate || await _roomAuth.GetRoleAsync(mod.RoomId, userId!) != null);
            }
            if (!ok) await Clients.Caller.SendAsync("MessageRejected", roomKey, "forbidden", 0);
            return ok;
        }

        public override async Task OnConnectedAsync()
        {
            var uid = Context.UserIdentifier ?? Context.ConnectionId;
            _userConnectionCounts.AddOrUpdate(uid, 1, (_, count) => count + 1);
            await Clients.All.SendAsync("ActiveUserCountUpdated", _userConnectionCounts.Count);
            
            var userId = Context.UserIdentifier;
            if (!string.IsNullOrEmpty(userId))
            {
                var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
                if (user != null)
                {
                    // Görünmez moddaysa online'a çevirme
                    if (user.CustomStatus == "offline") 
                    {
                        user.CustomStatus = "online";
                    }
                    user.LastSeen = DateTime.UtcNow;
                    await _db.SaveChangesAsync();
                    
                    // Herkese bu kullanıcının durumunu bildir (Görünmezse offline olarak bildir)
                    var broadcastStatus = user.CustomStatus == "invisible" ? "offline" : user.CustomStatus;
                    await Clients.All.SendAsync("UserStatusChanged", new
                    {
                        userId = user.Id,
                        status = broadcastStatus,
                        message = user.CustomStatusMessage,
                        lastSeen = user.ShowLastSeen ? user.LastSeen : (DateTime?)null
                    });
                }
            }
            
            await base.OnConnectedAsync();
        }

        public override async Task OnDisconnectedAsync(Exception? exception)
        {
            var uid = Context.UserIdentifier ?? Context.ConnectionId;
            if (_userConnectionCounts.TryGetValue(uid, out var currentCount))
            {
                if (currentCount <= 1)
                    _userConnectionCounts.TryRemove(uid, out _);
                else
                    _userConnectionCounts[uid] = currentCount - 1;
            }
            await Clients.All.SendAsync("ActiveUserCountUpdated", _userConnectionCounts.Count);

            var userId = Context.UserIdentifier;
            if (!string.IsNullOrEmpty(userId))
            {
                var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
                if (user != null)
                {
                    // Sadece kullanıcı görünmez modda değilse DB'yi offline olarak güncelle
                    // (Görünmez modun kalıcı olması için)
                    if (user.CustomStatus != "invisible")
                    {
                        user.CustomStatus = "offline";
                    }
                    user.LastSeen = DateTime.UtcNow;
                    await _db.SaveChangesAsync();
                    
                    await Clients.All.SendAsync("UserStatusChanged", new
                    {
                        userId = user.Id,
                        status = "offline",
                        message = user.CustomStatusMessage,
                        lastSeen = user.ShowLastSeen ? user.LastSeen : (DateTime?)null
                    });
                }
            }

            _muteStatus.TryRemove(Context.ConnectionId, out _);
            _deafenStatus.TryRemove(Context.ConnectionId, out _);
            _lastSoundAt.TryRemove(Context.ConnectionId, out _);

            if (_userConnections.TryRemove(Context.ConnectionId, out var roomId))
            {
                if (_roomUsers.TryGetValue(roomId, out var usersInRoom))
                {
                    if (usersInRoom.TryRemove(Context.ConnectionId, out var userDto))
                    {
                        await Clients.Group(roomId).SendAsync("UserLeft", userDto.Username, Context.ConnectionId);
                    }
                    // Oda boşaldıysa YouTube oturumunu da temizle
                    if (usersInRoom.IsEmpty)
                        _youtubeStates.TryRemove(roomId, out _);
                }
            }

            // Bağlantı koptuğunda bulunduğu tüm ses kanallarından çıkar
            foreach (var kv in _voiceUsers)
            {
                if (kv.Value.TryRemove(Context.ConnectionId, out var voiceUser))
                {
                    await RecordVoiceTimeAsync(voiceUser);
                    await Clients.Group(kv.Key).SendAsync("VoiceUserLeft", kv.Key, Context.ConnectionId);
                }
            }

            await base.OnDisconnectedAsync(exception);
        }

        public static int GetActiveUserCount() => _userConnectionCounts.Count;

        // Rol değişince bellekteki RoomUserDto'yu güncelle (yeni katılımlarda eski rol yayınlanmasın).
        public static void UpdateUserRoleInMemory(string roomName, string userId, string role)
        {
            if (_roomUsers.TryGetValue(roomName, out var users))
            {
                foreach (var kv in users)
                    if (kv.Value.UserId == userId) kv.Value.Role = role;
            }
        }

        public static object GetUsersInRoom(string roomId)
        {
            if (_roomUsers.TryGetValue(roomId, out var usersInRoom))
            {
                return usersInRoom.Values.DistinctBy(u => u.Username).Select(u => new { username = u.Username, avatarId = u.AvatarId }).ToList();
            }
            return new List<object>();
        }

        public class RoomUserDto
        {
            public string Username { get; set; } = string.Empty;
            public string AvatarId { get; set; } = "default";
            public string UserId { get; set; } = string.Empty;
            public string Role { get; set; } = string.Empty; // "owner" | "moderator" | "member" | "" (sistem odası)
        }

        public async Task JoinRoom(string roomId, string requestedUsername)
        {
            // Kullanıcı adını JWT token'ından al
            var username = Context.User?.Identity?.Name ?? requestedUsername;
            var avatarId = Context.User?.FindFirst("AvatarId")?.Value ?? "default";
            var userId = Context.UserIdentifier ?? string.Empty;

            // Kalıcı (topluluk) oda ise: ban kontrolü + üyelik + rol
            // Sistem odaları (Ana Salon, Müzik Odası → created_by='system') rol sistemi dışında.
            string role = string.Empty;
            // Oda adı ya da kanal anahtarı (ch:5 gibi) ait olduğu odaya çözülür; böylece
            // ek kanallar da odanın yasak ve gizlilik kurallarına tabidir.
            var room = await ResolveRoomByMessageKeyAsync(roomId);
            var isSystemRoom = room == null || room.CreatedBy == "system";
            if (room != null && !isSystemRoom)
            {
                if (string.IsNullOrEmpty(userId))
                {
                    await Clients.Caller.SendAsync("JoinRejected", "forbidden");
                    return;
                }
                var banned = await _db.RoomBans.AnyAsync(b => b.RoomId == room.Id && b.UserId == userId);
                if (banned)
                {
                    await Clients.Caller.SendAsync("JoinRejected", "banned");
                    return;
                }

                var member = await _db.RoomMembers.FirstOrDefaultAsync(m => m.RoomId == room.Id && m.UserId == userId);
                if (member == null)
                {
                    // Gizli odaya yalnızca oda koduyla (arama → üyelik) girilir; adını bilmek yetmez
                    if (room.IsPrivate)
                    {
                        await Clients.Caller.SendAsync("JoinRejected", "private");
                        return;
                    }
                    member = new RoomMember { RoomId = room.Id, UserId = userId, Role = RoomRoles.Member };
                    _db.RoomMembers.Add(member);
                    await _db.SaveChangesAsync();
                }
                role = member.Role;
            }

            var usersInRoom = _roomUsers.GetOrAdd(roomId, _ => new ConcurrentDictionary<string, RoomUserDto>());

            // Çift giriş engelleme: Aynı username zaten odadaysa eski bağlantıyı düşür
            var existingConnection = usersInRoom.FirstOrDefault(x => x.Value.Username == username).Key;
            if (existingConnection != null && existingConnection != Context.ConnectionId)
            {
                await Clients.Client(existingConnection).SendAsync("ForceDisconnect", "Hesabınıza başka bir cihaz veya sekmeden giriş yapıldı.");
                await Groups.RemoveFromGroupAsync(existingConnection, roomId);
                usersInRoom.TryRemove(existingConnection, out _);
                _userConnections.TryRemove(existingConnection, out _);
                // Yeniden baglanan kullanicinin eski baglantisi: digerleri ona ait
                // WebRTC baglantisini kapatsin, yoksa listede hayalet kalir.
                await Clients.OthersInGroup(roomId).SendAsync("UserLeft", username, existingConnection);
            }

            await Groups.AddToGroupAsync(Context.ConnectionId, roomId);
            _userConnections[Context.ConnectionId] = roomId;

            usersInRoom[Context.ConnectionId] = new RoomUserDto { Username = username, AvatarId = avatarId, UserId = userId, Role = role };

            var dictionary = usersInRoom.ToDictionary(k => k.Key, v => v.Value);

            // Mute durumlarını da gönder
            var muteStates = usersInRoom.Keys.ToDictionary(
                connId => connId,
                connId => _muteStatus.TryGetValue(connId, out var m) && m
            );

            // Odadaki herkese güncel kullanıcı listesini gönder
            await Clients.Group(roomId).SendAsync("RoomUsers", dictionary);
            
            await Clients.OthersInGroup(roomId).SendAsync("UserJoined", username, Context.ConnectionId);
            await Clients.Caller.SendAsync("RoomUsers", dictionary);

            // Mute durumlarını caller'a gönder
            await Clients.Caller.SendAsync("RoomMuteStates", muteStates);

            // Sağırlaştırma durumları (ayrı olay: eski istemciler etkilenmesin)
            var deafenStates = usersInRoom.Keys.ToDictionary(
                connId => connId,
                connId => _deafenStatus.TryGetValue(connId, out var d) && d
            );
            await Clients.Caller.SendAsync("RoomDeafenStates", deafenStates);

            // Son 50 mesajı gönder (en yeni 50)
            var oneWeekAgo = DateTimeOffset.UtcNow.AddDays(-7).ToUnixTimeMilliseconds();
            var history = await _db.Messages
                .Where(m => m.RoomId == roomId && m.Timestamp >= oneWeekAgo && !m.IsDeleted)
                .OrderByDescending(m => m.Timestamp)
                .Take(50)
                .Select(m => new { m.Id, m.Username, m.AvatarId, m.Text, m.Timestamp, m.IsEdited, m.FileUrl, m.FileName, m.ReplyToId, m.IsPinned })
                .ToListAsync();

            history.Reverse(); // In memory reverse to chronological order

            // Mesajların tepkileri — tek sorgu (N+1 yok), mesaj başına gruplanmış set
            var historyIds = history.Select(h => h.Id).ToList();
            var reactionRows = await _db.MessageReactions
                .Where(r => historyIds.Contains(r.MessageId))
                .ToListAsync();
            var reactionsByMessage = reactionRows
                .GroupBy(r => r.MessageId)
                .ToDictionary(
                    g => g.Key,
                    g => g.GroupBy(r => r.Emoji)
                          .Select(e => new { emoji = e.Key, count = e.Count(), usernames = e.Select(x => x.Username).ToList() })
                          .ToList());

            var historyWithReactions = history.Select(m => new
            {
                m.Id, m.Username, m.AvatarId, m.Text, m.Timestamp, m.IsEdited, m.FileUrl, m.FileName, m.ReplyToId, m.IsPinned,
                Reactions = reactionsByMessage.TryGetValue(m.Id, out var rx) ? (object)rx : null
            }).ToList();

            await Clients.Caller.SendAsync("RoomHistory", historyWithReactions);

            // Odada süren YouTube oynatması varsa geç katılana güncel durumu gönder
            if (_youtubeStates.TryGetValue(roomId, out var yt))
            {
                var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var effectivePos = yt.PositionSeconds + (yt.IsPlaying ? (nowMs - yt.UpdatedAtUnixMs) / 1000.0 : 0);
                await Clients.Caller.SendAsync("YoutubeState", yt.VideoId, yt.IsPlaying, effectivePos, yt.StartedBy, yt.Mode);
                List<YoutubeQueueItem> queueSnapshot;
                lock (yt) { queueSnapshot = yt.Queue.ToList(); }
                if (queueSnapshot.Count > 0)
                    await Clients.Caller.SendAsync("YoutubeQueueUpdated", queueSnapshot);
            }
        }

        public async Task LeaveRoom(string roomId, string requestedUsername)
        {
            var username = Context.User?.Identity?.Name ?? requestedUsername;
            
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, roomId);

            if (_userConnections.TryRemove(Context.ConnectionId, out _))
            {
                if (_roomUsers.TryGetValue(roomId, out var usersInRoom))
                {
                    usersInRoom.TryRemove(Context.ConnectionId, out _);
                    // Oda boşaldıysa YouTube oturumunu da temizle
                    if (usersInRoom.IsEmpty)
                        _youtubeStates.TryRemove(roomId, out _);
                }
            }

            _muteStatus.TryRemove(Context.ConnectionId, out _);
            _deafenStatus.TryRemove(Context.ConnectionId, out _);

            await Clients.Group(roomId).SendAsync("UserLeft", username, Context.ConnectionId);
        }

        public async Task SendMessage(string roomId, string requestedUsername, string message, long? replyToId = null)
        {
            var userId = Context.UserIdentifier; // JWT Token'dan (NameIdentifier)
            var username = Context.User?.Identity?.Name ?? requestedUsername;
            var avatarId = Context.User?.FindFirst("AvatarId")?.Value ?? "default";
            
            var mod = await _moderation.GetAsync(_db, roomId);
            if (!await CanPostAsync(roomId, userId, mod)) return;
            if (!await PassSlowModeAsync(roomId, userId, mod)) return;
            message = ApplyWordFilter(message ?? string.Empty, mod);

            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            // Önce yayınla
            await Clients.Group(roomId).SendAsync("ReceiveMessage", username, avatarId, message, 0L, timestamp, replyToId);

            // DB'ye kaydet
            var msg = new ChatMessage
            {
                RoomId = roomId,
                UserId = userId,
                Username = username,
                AvatarId = avatarId,
                Text = message,
                Timestamp = timestamp,
                ReplyToId = replyToId
            };
            _db.Messages.Add(msg);
            await _db.SaveChangesAsync();

            // Gerçek DB ID'sini bildir
            if (msg.Id > 0)
                await Clients.Group(roomId).SendAsync("MessageIdAssigned", timestamp, msg.Id);

            await CountMessageAsync(userId);

            await PushMentionsAsync(roomId, userId, username, message);
        }

        // @bahsedilen kullanıcılara push bildirimi. Gizli odalarda yalnızca üyelere gider.
        private async Task PushMentionsAsync(string roomKey, string? senderId, string senderName, string message)
        {
            if (!_push.IsEnabled || !message.Contains('@')) return;
            var names = MentionRegex.Matches(message).Select(m => m.Groups[1].Value.ToLower()).Distinct().Take(20).ToList();
            if (names.Count == 0) return;

            var mentioned = await _db.Users
                .Where(u => names.Contains(u.Username.ToLower()) && u.Id != senderId)
                .Where(u => senderId == null || !_db.UserBlocks.Any(b => b.BlockerId == u.Id && b.BlockedId == senderId))
                .Select(u => u.Id)
                .ToListAsync();
            if (mentioned.Count == 0) return;

            var room = await ResolveRoomByMessageKeyAsync(roomKey);
            if (room != null && room.IsPrivate)
            {
                mentioned = await _db.RoomMembers
                    .Where(m => m.RoomId == room.Id && mentioned.Contains(m.UserId))
                    .Select(m => m.UserId)
                    .ToListAsync();
            }

            var roomName = room?.Name ?? roomKey;
            _push.SendToUsers(mentioned, new PushPayload(
                $"{senderName} senden bahsetti · {roomName}",
                Preview(message),
                Tag: $"mention-{roomKey}",
                Url: "/"));
        }

        // Dosya/resim mesajı gönder
        public async Task SendFileMessage(string roomId, string requestedUsername, string fileUrl, string fileName)
        {
            var userId = Context.UserIdentifier;
            var username = Context.User?.Identity?.Name ?? requestedUsername;

            if (!StorageUrls.IsOurs(fileUrl)) return;
            fileName = StorageUrls.CleanFileName(fileName);
            var mod = await _moderation.GetAsync(_db, roomId);
            if (!await CanPostAsync(roomId, userId, mod)) return;
            if (!await PassSlowModeAsync(roomId, userId, mod)) return;

            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            // Önce yayınla
            await Clients.Group(roomId).SendAsync("ReceiveFileMessage", username, fileUrl, fileName, 0L, timestamp);

            // DB'ye kaydet
            var msg = new ChatMessage
            {
                RoomId = roomId,
                UserId = userId,
                Username = username,
                Text = $"[Dosya: {fileName}]",
                FileUrl = fileUrl,
                FileName = fileName,
                Timestamp = timestamp
            };
            _db.Messages.Add(msg);
            await _db.SaveChangesAsync();

            if (msg.Id > 0)
                await Clients.Group(roomId).SendAsync("MessageIdAssigned", timestamp, msg.Id);

            await CountMessageAsync(userId);
        }

        // ============ SOUNDBOARD ============
        // Odadaki herkese bir ses efekti çaldırır (her istemci URL'i lokal oynatır).
        public async Task PlaySound(string roomId, string soundUrl, string soundName)
        {
            // Sadece gerçekten odada olan bağlantılar ses basabilir
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;

            // Spam koruması: bağlantı başına 2 saniye
            if (_lastSoundAt.TryGetValue(Context.ConnectionId, out var last)
                && (DateTime.UtcNow - last).TotalSeconds < 2)
                return;
            // Yalnızca soundboard'a yüklenmiş sesler çalınabilir; rastgele bir internet
            // adresi herkesin tarayıcısına çaldırılamaz (IP sızması, aşırı yüksek ses).
            if (string.IsNullOrEmpty(soundUrl) || soundUrl.Length > 500
                || !await _db.UserSounds.AnyAsync(s => s.Url == soundUrl && !s.IsDeleted))
                return;
            soundName = (soundName ?? "").Length > 80 ? soundName![..80] : soundName ?? "";

            _lastSoundAt[Context.ConnectionId] = DateTime.UtcNow;

            var username = Context.User?.Identity?.Name ?? "";
            await Clients.Group(roomId).SendAsync("SoundPlayed", username, soundUrl, soundName);

            // "En çok çalınanlar" için sayaç; başarısız olsa da ses çalmaya devam eder
            try
            {
                await _db.UserSounds.Where(s => s.Url == soundUrl)
                    .ExecuteUpdateAsync(u => u.SetProperty(s => s.PlayCount, s => s.PlayCount + 1));
            }
            catch { }
        }

        // ============ YOUTUBE SENKRON OYNATMA ============
        public async Task StartYoutube(string roomId, string videoId, string mode = "audio")
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;
            if (string.IsNullOrWhiteSpace(videoId) || videoId.Length > 20) return;
            if (mode != "audio" && mode != "video") mode = "audio";

            var username = Context.User?.Identity?.Name ?? "";
            _youtubeStates[roomId] = new YoutubeRoomState
            {
                VideoId = videoId,
                IsPlaying = true,
                PositionSeconds = 0,
                UpdatedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                StartedBy = username,
                Mode = mode
            };
            await Clients.Group(roomId).SendAsync("YoutubeStarted", videoId, username, mode);
        }

        public async Task SyncYoutube(string roomId, string action, double position)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;
            if (!_youtubeStates.TryGetValue(roomId, out var yt)) return;
            if (action != "play" && action != "pause" && action != "seek") return;

            yt.IsPlaying = action != "pause";
            yt.PositionSeconds = position;
            yt.UpdatedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            await Clients.OthersInGroup(roomId).SendAsync("YoutubeSync", action, position);
        }

        public async Task StopYoutube(string roomId)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;
            _youtubeStates.TryRemove(roomId, out _); // kuyruk da state ile birlikte gider
            await Clients.Group(roomId).SendAsync("YoutubeStopped");
        }

        // Kuyruğa video ekle — çalan yoksa direkt başlat
        public async Task EnqueueYoutube(string roomId, string videoId)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;
            if (string.IsNullOrWhiteSpace(videoId) || videoId.Length > 20) return;

            if (!_youtubeStates.TryGetValue(roomId, out var yt))
            {
                // Çalan bir şey yok — kuyruk yerine hemen başlat (izleme partisi akışı)
                await StartYoutube(roomId, videoId, "video");
                return;
            }

            var username = Context.User?.Identity?.Name ?? "";
            List<YoutubeQueueItem> snapshot;
            lock (yt)
            {
                if (yt.Queue.Count >= 25) return; // makul üst sınır
                yt.Queue.Add(new YoutubeQueueItem { VideoId = videoId, AddedBy = username });
                snapshot = yt.Queue.ToList();
            }
            await Clients.Group(roomId).SendAsync("YoutubeQueueUpdated", snapshot);
        }

        // Kuyruktan bir öğeyi çıkar (index ile)
        public async Task RemoveFromYoutubeQueue(string roomId, int index)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;
            if (!_youtubeStates.TryGetValue(roomId, out var yt)) return;

            List<YoutubeQueueItem> snapshot;
            lock (yt)
            {
                if (index < 0 || index >= yt.Queue.Count) return;
                yt.Queue.RemoveAt(index);
                snapshot = yt.Queue.ToList();
            }
            await Clients.Group(roomId).SendAsync("YoutubeQueueUpdated", snapshot);
        }

        // Video bitti (tüm client'lar gönderir) — guard sayesinde yalnızca ilki ilerletir
        public async Task NextYoutube(string roomId, string endedVideoId)
        {
            await AdvanceYoutubeQueue(roomId, endedVideoId);
        }

        // Manuel geçiş (skip butonu) — guard'sız ilerlet
        public async Task SkipYoutube(string roomId)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;
            await AdvanceYoutubeQueue(roomId, null);
        }

        private async Task AdvanceYoutubeQueue(string roomId, string? expectedEndedVideoId)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return;
            if (!_youtubeStates.TryGetValue(roomId, out var yt)) return;

            YoutubeQueueItem? next = null;
            List<YoutubeQueueItem>? snapshot = null;
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            lock (yt)
            {
                // ENDED yarışı: yanlış videoyu bildiren ya da 2sn içinde tekrarlanan
                // sinyaller yoksayılır (SkipYoutube expected=null ile guard'ı atlar)
                if (expectedEndedVideoId != null)
                {
                    if (expectedEndedVideoId != yt.VideoId) return;
                    if (now - yt.LastAdvanceUnixMs < 2000) return;
                }

                if (yt.Queue.Count > 0)
                {
                    next = yt.Queue[0];
                    yt.Queue.RemoveAt(0);
                    yt.VideoId = next.VideoId;
                    yt.IsPlaying = true;
                    yt.PositionSeconds = 0;
                    yt.UpdatedAtUnixMs = now;
                    yt.LastAdvanceUnixMs = now;
                    yt.StartedBy = next.AddedBy;
                    snapshot = yt.Queue.ToList();
                }
            }

            if (next != null && snapshot != null)
            {
                await Clients.Group(roomId).SendAsync("YoutubeStarted", next.VideoId, next.AddedBy, yt.Mode);
                await Clients.Group(roomId).SendAsync("YoutubeQueueUpdated", snapshot);
            }
            else
            {
                // Kuyruk boş — oturumu kapat
                _youtubeStates.TryRemove(roomId, out _);
                await Clients.Group(roomId).SendAsync("YoutubeStopped");
            }
        }

        // Düzenlenen mesaj üst sınırı — boş ya da aşırı uzun metinle düzenleme yapılamaz
        private const int MaxEditLength = 4000;

        // Mesaj düzenleme
        public async Task EditMessage(long messageId, string newText)
        {
            var userId = Context.UserIdentifier;
            if (string.IsNullOrEmpty(userId)) return;

            newText = (newText ?? string.Empty).Trim();
            if (newText.Length == 0 || newText.Length > MaxEditLength) return;

            // Sahiplik kullanıcı kimliğiyle: ad değişebildiği için eski adı alan biri
            // başkasının mesajını düzenleyemesin
            var msg = await _db.Messages.FirstOrDefaultAsync(m => m.Id == messageId && m.UserId == userId && !m.IsDeleted);
            if (msg == null) return;
            newText = ApplyWordFilter(newText, await _moderation.GetAsync(_db, msg.RoomId));
            if (msg.Text == newText) return;

            msg.Text = newText;
            msg.IsEdited = true;
            await _db.SaveChangesAsync();

            await Clients.Group(msg.RoomId).SendAsync("MessageEdited", messageId, newText);
        }

        public async Task DeleteMessage(long messageId)
        {
            var msg = await _db.Messages.FindAsync(messageId);
            if (msg == null) return;

            var userId = Context.UserIdentifier;

            // Kendi mesajı → serbest. Değilse: odada owner/moderator ise silebilir.
            var isOwnMessage = !string.IsNullOrEmpty(userId) && msg.UserId == userId;
            if (!isOwnMessage)
            {
                var room = await _db.Rooms.FirstOrDefaultAsync(r => r.Name == msg.RoomId);
                if (room == null || string.IsNullOrEmpty(userId) || !await _roomAuth.CanManageAsync(room.Id, userId))
                    return;
            }

            msg.IsDeleted = true;
            await _db.SaveChangesAsync();

            if (_userConnections.TryGetValue(Context.ConnectionId, out var roomId))
            {
                await Clients.Group(roomId).SendAsync("MessageDeleted", messageId);
            }
        }

        // Mute durumu bildir
        public async Task NotifyMuteStatus(string roomId, bool isMuted)
        {
            var username = Context.User?.Identity?.Name ?? "";
            _muteStatus[Context.ConnectionId] = isMuted;

            await Clients.Group(roomId).SendAsync("UserMuteChanged", username, Context.ConnectionId, isMuted);
        }

        // Sağırlaştırma durumu bildir
        public async Task NotifyDeafenStatus(string roomId, bool isDeafened)
        {
            var username = Context.User?.Identity?.Name ?? "";
            _deafenStatus[Context.ConnectionId] = isDeafened;

            await Clients.Group(roomId).SendAsync("UserDeafenChanged", username, Context.ConnectionId, isDeafened);
        }

        public async Task SendSignal(string signalData, string roomId)
        {
            await Clients.GroupExcept(roomId, Context.ConnectionId)
                .SendAsync("ReceiveSignal", Context.ConnectionId, signalData);
        }

        public async Task SendSignalToUser(string signalData, string targetConnectionId)
        {
            await Clients.Client(targetConnectionId)
                .SendAsync("ReceiveSignal", Context.ConnectionId, signalData);
        }

        // ==========================================
        // SES KANALLARI (Özellik 8 — Faz 2b/voice)
        // Metin presence'ından bağımsız; sinyalleşme SendSignalToUser/ReceiveSignal ile.
        // ==========================================
        public class VoiceUserDto
        {
            public string ConnectionId { get; set; } = string.Empty;
            public string Username { get; set; } = string.Empty;
            public string AvatarId { get; set; } = "default";
            public string UserId { get; set; } = string.Empty;

            // Haftalık ses süresi: henüz kaydedilmemiş sürenin başlangıcı (istemciye gönderilmez)
            [System.Text.Json.Serialization.JsonIgnore]
            public DateTime CountedFrom { get; set; } = DateTime.UtcNow;

            // Sayılmamış süreyi alır ve sayacı şimdiye çeker; periyodik kayıt ile çıkış aynı anı iki kez saymaz.
            public (DateTime From, DateTime To) TakeUncounted()
            {
                lock (this)
                {
                    var now = DateTime.UtcNow;
                    var from = CountedFrom;
                    CountedFrom = now;
                    return (from, now);
                }
            }
        }

        // Ses kanalındaki herkesin o ana kadarki süresini toplar (VoiceTimeFlushService kullanır)
        public static List<(string UserId, DateTime From, DateTime To)> TakeActiveVoiceTime()
        {
            var result = new List<(string, DateTime, DateTime)>();
            foreach (var channel in _voiceUsers.Values)
                foreach (var u in channel.Values)
                {
                    if (string.IsNullOrEmpty(u.UserId)) continue;
                    var (from, to) = u.TakeUncounted();
                    result.Add((u.UserId, from, to));
                }
            return result;
        }

        // Haftalık rozet sayaçları: yazılamazsa sohbet akışı etkilenmesin
        private async Task CountMessageAsync(string? userId)
        {
            try { await _weeklyStats.CountMessageAsync(userId); } catch { }
        }

        private async Task CountReactionAsync(string? userId, int delta)
        {
            try { await _weeklyStats.CountReactionAsync(userId, delta); } catch { }
        }

        private async Task RecordVoiceTimeAsync(VoiceUserDto user)
        {
            if (string.IsNullOrEmpty(user.UserId)) return;
            var (from, to) = user.TakeUncounted();
            try { await _weeklyStats.AddVoiceTimeAsync(user.UserId, from, to); }
            catch { /* istatistik yazılamazsa ses akışı etkilenmesin */ }
        }

        public async Task JoinVoice(string voiceKey)
        {
            var username = Context.User?.Identity?.Name ?? "";
            var avatarId = Context.User?.FindFirst("AvatarId")?.Value ?? "default";
            var userId = Context.UserIdentifier ?? string.Empty;

            var users = _voiceUsers.GetOrAdd(voiceKey, _ => new ConcurrentDictionary<string, VoiceUserDto>());

            // Aynı kullanıcının eski bağlantısını bu ses kanalından düşür
            foreach (var kvp in users.Where(x => x.Value.UserId == userId && x.Key != Context.ConnectionId).ToList())
            {
                if (users.TryRemove(kvp.Key, out var stale))
                {
                    await RecordVoiceTimeAsync(stale);
                    await Clients.Group(voiceKey).SendAsync("VoiceUserLeft", voiceKey, kvp.Key);
                }
            }

            await Groups.AddToGroupAsync(Context.ConnectionId, voiceKey);
            var me = new VoiceUserDto { ConnectionId = Context.ConnectionId, Username = username, AvatarId = avatarId, UserId = userId };
            if (users.TryGetValue(Context.ConnectionId, out var previous))
                await RecordVoiceTimeAsync(previous); // aynı bağlantı yeniden katıldı: eski sayaç kaybolmasın
            users[Context.ConnectionId] = me;

            // Caller'a mevcut katılımcı listesini gönder (kendisi hariç) → onlara offer açar
            var others = users.Values.Where(u => u.ConnectionId != Context.ConnectionId).ToList();
            await Clients.Caller.SendAsync("VoiceParticipants", voiceKey, others);

            // Diğerlerine yeni katılımcıyı bildir
            await Clients.OthersInGroup(voiceKey).SendAsync("VoiceUserJoined", voiceKey, me);
        }

        public async Task LeaveVoice(string voiceKey)
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, voiceKey);
            if (_voiceUsers.TryGetValue(voiceKey, out var users) && users.TryRemove(Context.ConnectionId, out var me))
                await RecordVoiceTimeAsync(me);
            await Clients.Group(voiceKey).SendAsync("VoiceUserLeft", voiceKey, Context.ConnectionId);
        }

        // ==========================================
        // ÖZEL MESAJLAR (DIRECT MESSAGES) - FAZ 1
        // ==========================================
        public async Task SendDirectMessage(string receiverId, string content, long? replyToId = null)
        {
            var senderId = Context.UserIdentifier;
            if (string.IsNullOrEmpty(senderId) || string.IsNullOrWhiteSpace(content)) return;
            await EnsureCanDirectMessageAsync(senderId, receiverId);

            var sender = await _db.Users.FindAsync(senderId);

            var directMessage = new DirectMessage
            {
                SenderId = senderId,
                ReceiverId = receiverId,
                Content = content,
                CreatedAt = DateTime.UtcNow,
                IsRead = false,
                ReplyToId = replyToId
            };

            _db.DirectMessages.Add(directMessage);
            await _db.SaveChangesAsync();
            await CountMessageAsync(senderId);

            var dmData = new {
                id = directMessage.Id,
                senderId = senderId,
                receiverId = receiverId,
                content = content,
                createdAt = directMessage.CreatedAt,
                isRead = directMessage.IsRead,
                isEdited = directMessage.IsEdited,
                replyToId = directMessage.ReplyToId,
                senderUsername = sender?.Username,
                senderAvatarId = sender?.AvatarId,
                senderCustomStatus = sender?.CustomStatus == "invisible" ? "offline" : sender?.CustomStatus
            };

        // Alıcıya ve gönderene mesajı gönder (Eğer online iseler)
            await Clients.Users(new[] { senderId, receiverId }).SendAsync("ReceiveDirectMessage", dmData);

            if (!await IsMutedAsync(receiverId, $"dm:{senderId}"))
                _push.SendToUsers(new[] { receiverId }, new PushPayload(
                    sender?.Username ?? "Yeni mesaj", Preview(content), Tag: $"dm-{senderId}", Url: "/"));
        }

        // Özel mesajda dosya/görsel gönder
        public async Task SendDirectFileMessage(string receiverId, string fileUrl, string fileName)
        {
            var senderId = Context.UserIdentifier;
            if (string.IsNullOrEmpty(senderId) || !StorageUrls.IsOurs(fileUrl)) return;
            fileName = StorageUrls.CleanFileName(fileName);
            await EnsureCanDirectMessageAsync(senderId, receiverId);

            var sender = await _db.Users.FindAsync(senderId);

            var directMessage = new DirectMessage
            {
                SenderId = senderId,
                ReceiverId = receiverId,
                Content = $"[Dosya: {fileName}]",
                CreatedAt = DateTime.UtcNow,
                IsRead = false,
                FileUrl = fileUrl,
                FileName = fileName
            };

            _db.DirectMessages.Add(directMessage);
            await _db.SaveChangesAsync();
            await CountMessageAsync(senderId);

            var dmData = new {
                id = directMessage.Id,
                senderId,
                receiverId,
                content = directMessage.Content,
                createdAt = directMessage.CreatedAt,
                isRead = directMessage.IsRead,
                isEdited = directMessage.IsEdited,
                replyToId = directMessage.ReplyToId,
                fileUrl = directMessage.FileUrl,
                fileName = directMessage.FileName,
                senderUsername = sender?.Username,
                senderAvatarId = sender?.AvatarId,
                senderCustomStatus = sender?.CustomStatus == "invisible" ? "offline" : sender?.CustomStatus
            };

            await Clients.Users(new[] { senderId, receiverId }).SendAsync("ReceiveDirectMessage", dmData);

            if (!await IsMutedAsync(receiverId, $"dm:{senderId}"))
                _push.SendToUsers(new[] { receiverId }, new PushPayload(
                    sender?.Username ?? "Yeni mesaj", $"📎 {fileName}", Tag: $"dm-{senderId}", Url: "/"));
        }

        public async Task EditDirectMessage(long messageId, string newContent)
        {
            var userId = Context.UserIdentifier;
            if (string.IsNullOrEmpty(userId)) return;

            newContent = (newContent ?? string.Empty).Trim();
            if (newContent.Length == 0 || newContent.Length > MaxEditLength) return;

            var msg = await _db.DirectMessages.FindAsync(messageId);
            if (msg == null || msg.SenderId != userId || msg.IsDeleted || msg.Content == newContent) return;

            msg.Content = newContent;
            msg.IsEdited = true;
            await _db.SaveChangesAsync();

            await Clients.Users(new[] { msg.SenderId, msg.ReceiverId }).SendAsync("DirectMessageEdited", messageId, newContent);
        }

        public async Task DeleteDirectMessage(long messageId)
        {
            var userId = Context.UserIdentifier;
            if (string.IsNullOrEmpty(userId)) return;

            var msg = await _db.DirectMessages.FindAsync(messageId);
            if (msg == null || msg.SenderId != userId || msg.IsDeleted) return;

            msg.IsDeleted = true;
            await _db.SaveChangesAsync();

            await Clients.Users(new[] { msg.SenderId, msg.ReceiverId }).SendAsync("DirectMessageDeleted", messageId);
        }

        public async Task SendUserTyping(string receiverId)
        {
            var senderId = Context.UserIdentifier;
            if (string.IsNullOrEmpty(senderId)) return;

            // Alıcıya "senderId yazıyor..." sinyali gönder
            await Clients.User(receiverId).SendAsync("UserTyping", senderId);
        }

        // Mesaja emoji tepkisi ekle/kaldır (toggle) — gruba mesajın güncel tam seti yayınlanır
        public async Task ToggleReaction(string roomId, long messageId, string emoji)
        {
            var userId = Context.UserIdentifier;
            var username = Context.User?.Identity?.Name;
            if (string.IsNullOrEmpty(userId) || string.IsNullOrEmpty(username)) return;
            if (string.IsNullOrWhiteSpace(emoji) || emoji.Length > 16) return;

            // Tepki yalnızca katılınan odadaki ve o odaya ait bir mesaja verilebilir
            if (!await CanPostAsync(roomId, userId, await _moderation.GetAsync(_db, roomId))) return;
            if (!await _db.Messages.AnyAsync(m => m.Id == messageId && m.RoomId == roomId && !m.IsDeleted)) return;

            var existing = await _db.MessageReactions
                .FirstOrDefaultAsync(r => r.MessageId == messageId && r.UserId == userId && r.Emoji == emoji);
            if (existing != null)
            {
                _db.MessageReactions.Remove(existing);
                await _db.SaveChangesAsync();
                // Aynı hafta içinde geri alınan tepki sayılmaz (aç-kapa ile rozet kasılmasın)
                if (WeekClock.WeekStartUtc(DateTimeOffset.FromUnixTimeMilliseconds(existing.CreatedAt).UtcDateTime) == WeekClock.CurrentWeekStartUtc())
                    await CountReactionAsync(userId, -1);
            }
            else
            {
                _db.MessageReactions.Add(new MessageReaction
                {
                    MessageId = messageId,
                    UserId = userId,
                    Username = username,
                    Emoji = emoji
                });
                // Unique index yarışında (çift tık) sessizce yut — set zaten doğru
                try
                {
                    await _db.SaveChangesAsync();
                    await CountReactionAsync(userId, 1);
                }
                catch (DbUpdateException) { }
            }

            // Mesajın güncel tam reaction seti (idempotent — client state basit kalır)
            var rows = await _db.MessageReactions
                .Where(r => r.MessageId == messageId)
                .ToListAsync();
            var set = rows
                .GroupBy(r => r.Emoji)
                .Select(g => new { emoji = g.Key, count = g.Count(), usernames = g.Select(x => x.Username).ToList() })
                .ToList();

            await Clients.Group(roomId).SendAsync("ReactionUpdated", messageId, set);
        }

        // İstemcinin gecikme ölçümü için boş gidiş-dönüş
        public Task Ping() => Task.CompletedTask;

        // Mesaj anahtarı (oda adı ya da kanal message_key) → ait olduğu oda; bulunamazsa null.
        private async Task<Room?> ResolveRoomByMessageKeyAsync(string messageKey)
        {
            var room = await _db.Rooms.FirstOrDefaultAsync(r => r.Name == messageKey);
            if (room != null) return room;
            var channel = await _db.Channels.AsNoTracking().FirstOrDefaultAsync(c => c.MessageKey == messageKey);
            return channel == null ? null : await _db.Rooms.FirstOrDefaultAsync(r => r.Id == channel.RoomId);
        }

        // Mesajı sabitle / sabitlemeyi kaldır. Sistem odalarında herkes, topluluk
        // odalarında kurucu ve moderatörler yapabilir. Başarılıysa true döner.
        public async Task<bool> TogglePin(long messageId)
        {
            var userId = Context.UserIdentifier;
            var username = Context.User?.Identity?.Name;
            if (string.IsNullOrEmpty(userId) || string.IsNullOrEmpty(username)) return false;

            var msg = await _db.Messages.FirstOrDefaultAsync(m => m.Id == messageId && !m.IsDeleted);
            if (msg == null) return false;

            var room = await ResolveRoomByMessageKeyAsync(msg.RoomId);
            var isSystemRoom = room == null || room.CreatedBy == "system";
            if (!isSystemRoom && !await _roomAuth.CanManageAsync(room!.Id, userId)) return false;

            if (!msg.IsPinned)
            {
                var pinnedCount = await _db.Messages.CountAsync(m => m.RoomId == msg.RoomId && m.IsPinned && !m.IsDeleted);
                if (pinnedCount >= MaxPinnedPerRoom) return false;
            }

            msg.IsPinned = !msg.IsPinned;
            msg.PinnedBy = msg.IsPinned ? username : null;
            msg.PinnedAt = msg.IsPinned ? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() : null;
            await _db.SaveChangesAsync();

            await Clients.Group(msg.RoomId).SendAsync("MessagePinChanged", messageId, msg.IsPinned, msg.PinnedBy);
            return true;
        }

        private const int MaxPinnedPerRoom = 50;

        // Odanın sabitlenmiş mesajları (yeniden eskiye). Sadece o odaya katılmış bağlantı okuyabilir.
        public async Task<List<PinnedMessageDto>> GetPinnedMessages(string roomId)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return new List<PinnedMessageDto>();

            return await _db.Messages
                .Where(m => m.RoomId == roomId && m.IsPinned && !m.IsDeleted)
                .OrderByDescending(m => m.PinnedAt)
                .Take(MaxPinnedPerRoom)
                .Select(m => new PinnedMessageDto
                {
                    Id = m.Id,
                    Username = m.Username,
                    AvatarId = m.AvatarId,
                    Text = m.Text,
                    Timestamp = m.Timestamp,
                    FileUrl = m.FileUrl,
                    FileName = m.FileName,
                    PinnedBy = m.PinnedBy,
                    PinnedAt = m.PinnedAt
                })
                .ToListAsync();
        }

        // Mesaj arama: metin, kişi, tarih aralığı ve ek türüne göre. İlk sohbet geçmişi yalnızca
        // son 50 mesajı getirdiği için arama veritabanında (7 günlük saklama süresinin tamamında)
        // yapılır. Sabitlenmişler gibi yalnızca o odaya katılmış bağlantı arayabilir.
        public async Task<List<SearchMessageDto>> SearchMessages(string roomId, MessageSearchRequest req)
        {
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var currentRoom) || currentRoom != roomId)
                return new List<SearchMessageDto>();
            req ??= new MessageSearchRequest();

            var term = (req.Query ?? "").Trim();
            if (term.Length > 100) term = term[..100];
            var from = (req.From ?? "").Trim();
            if (from.Length > 50) from = from[..50];
            var has = (req.Has ?? "").Trim().ToLowerInvariant();
            if (term.Length == 0 && from.Length == 0 && has.Length == 0 && req.After == null && req.Before == null)
                return new List<SearchMessageDto>();

            var q = _db.Messages.AsNoTracking().Where(m => m.RoomId == roomId && !m.IsDeleted);
            if (term.Length > 0)
            {
                var pattern = "%" + EscapeLike(term) + "%";
                q = q.Where(m => EF.Functions.ILike(m.Text, pattern) || (m.FileName != null && EF.Functions.ILike(m.FileName, pattern)));
            }
            if (from.Length > 0)
            {
                var fromPattern = EscapeLike(from);
                q = q.Where(m => EF.Functions.ILike(m.Username, fromPattern));
            }
            if (req.After != null) q = q.Where(m => m.Timestamp >= req.After);
            if (req.Before != null) q = q.Where(m => m.Timestamp < req.Before);
            q = has switch
            {
                "file" => q.Where(m => m.FileUrl != null),
                "image" => q.Where(m => m.FileUrl != null && m.FileName != null &&
                    (EF.Functions.ILike(m.FileName, "%.png") || EF.Functions.ILike(m.FileName, "%.jpg") || EF.Functions.ILike(m.FileName, "%.jpeg")
                     || EF.Functions.ILike(m.FileName, "%.gif") || EF.Functions.ILike(m.FileName, "%.webp"))),
                "link" => q.Where(m => EF.Functions.ILike(m.Text, "%http://%") || EF.Functions.ILike(m.Text, "%https://%")),
                _ => q,
            };

            return await q
                .OrderByDescending(m => m.Timestamp)
                .Take(MaxSearchResults)
                .Select(m => new SearchMessageDto
                {
                    Id = m.Id,
                    Username = m.Username,
                    AvatarId = m.AvatarId,
                    Text = m.Text,
                    Timestamp = m.Timestamp,
                    FileUrl = m.FileUrl,
                    FileName = m.FileName,
                })
                .ToListAsync();
        }

        private const int MaxSearchResults = 50;

        private static string EscapeLike(string s) =>
            s.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");

        public class MessageSearchRequest
        {
            public string? Query { get; set; }
            public string? From { get; set; }
            public long? After { get; set; }
            public long? Before { get; set; }
            // "file" | "image" | "link" | boş
            public string? Has { get; set; }
        }

        public class SearchMessageDto
        {
            public long Id { get; set; }
            public string Username { get; set; } = string.Empty;
            public string AvatarId { get; set; } = "default";
            public string Text { get; set; } = string.Empty;
            public long Timestamp { get; set; }
            public string? FileUrl { get; set; }
            public string? FileName { get; set; }
        }

        public class PinnedMessageDto
        {
            public long Id { get; set; }
            public string Username { get; set; } = string.Empty;
            public string AvatarId { get; set; } = "default";
            public string Text { get; set; } = string.Empty;
            public long Timestamp { get; set; }
            public string? FileUrl { get; set; }
            public string? FileName { get; set; }
            public string? PinnedBy { get; set; }
            public long? PinnedAt { get; set; }
        }

        // Oda içi "yazıyor..." — gruptaki diğerlerine kullanıcı adıyla yayınlanır
        public async Task SendRoomTyping(string roomId)
        {
            var username = Context.User?.Identity?.Name;
            if (string.IsNullOrEmpty(username)) return;
            if (!_userConnections.TryGetValue(Context.ConnectionId, out var current) || current != roomId) return;
            await Clients.OthersInGroup(roomId).SendAsync("RoomUserTyping", username);
        }

        public async Task MarkMessagesAsRead(string senderId)
        {
            var currentUserId = Context.UserIdentifier;
            if (string.IsNullOrEmpty(currentUserId)) return;

            var unreadMessages = await _db.DirectMessages
                .Where(m => m.SenderId == senderId && m.ReceiverId == currentUserId && !m.IsRead)
                .ToListAsync();

            if (unreadMessages.Any())
            {
                foreach (var msg in unreadMessages)
                {
                    msg.IsRead = true;
                }
                await _db.SaveChangesAsync();

                // Gönderene "mesajların okundu" bilgisini ilet
                await Clients.User(senderId).SendAsync("MessagesRead", currentUserId);
            }
        }
    }
}


