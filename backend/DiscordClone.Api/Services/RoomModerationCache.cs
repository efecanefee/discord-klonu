using System.Collections.Concurrent;
using System.Globalization;
using System.Text.RegularExpressions;
using DiscordClone.Api.Data;
using DiscordClone.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace DiscordClone.Api.Services
{
    // Mesaj anahtarına (oda adı ya da kanal message_key) bağlı oda moderasyon ayarları.
    public sealed record RoomModeration(int RoomId, bool IsSystemRoom, int SlowModeSeconds, IReadOnlyList<string> BannedWords, bool IsPrivate = false)
    {
        public static readonly RoomModeration None = new(0, true, 0, Array.Empty<string>());
    }

    // Her mesajda veritabanına gitmemek için kısa süreli önbellek. Ayar değişince
    // Invalidate(roomId) o odaya ait tüm anahtarları düşürür.
    public interface IRoomModerationCache
    {
        Task<RoomModeration> GetAsync(AppDbContext db, string messageKey);
        void Invalidate(int roomId);
        // Yavaş mod: kullanıcı bu anahtara şimdi yazabilir mi? Yazamıyorsa kalan saniye.
        int TryConsumeSlowMode(string userId, string messageKey, int slowModeSeconds);
    }

    public class RoomModerationCache : IRoomModerationCache
    {
        private static readonly TimeSpan Ttl = TimeSpan.FromSeconds(30);
        private readonly ConcurrentDictionary<string, (RoomModeration Value, DateTime At)> _byKey = new();
        private readonly ConcurrentDictionary<string, DateTime> _lastMessageAt = new();

        public const char MaskChar = '•';
        public const int MaxBannedWords = 100;
        public const int MaxBannedWordLength = 32;
        public static readonly int[] AllowedSlowModes = { 0, 5, 10, 30, 60, 300, 900, 3600 };

        public async Task<RoomModeration> GetAsync(AppDbContext db, string messageKey)
        {
            if (_byKey.TryGetValue(messageKey, out var hit) && DateTime.UtcNow - hit.At < Ttl)
                return hit.Value;

            var room = await db.Rooms.AsNoTracking().FirstOrDefaultAsync(r => r.Name == messageKey);
            if (room == null)
            {
                var channel = await db.Channels.AsNoTracking().FirstOrDefaultAsync(c => c.MessageKey == messageKey);
                if (channel != null)
                    room = await db.Rooms.AsNoTracking().FirstOrDefaultAsync(r => r.Id == channel.RoomId);
            }

            var value = room == null
                ? RoomModeration.None
                : new RoomModeration(room.Id, room.CreatedBy == "system", room.SlowModeSeconds, ParseWords(room.BannedWords), room.IsPrivate);
            _byKey[messageKey] = (value, DateTime.UtcNow);
            return value;
        }

        public void Invalidate(int roomId)
        {
            foreach (var kv in _byKey.Where(kv => kv.Value.Value.RoomId == roomId).ToList())
                _byKey.TryRemove(kv.Key, out _);
        }

        public int TryConsumeSlowMode(string userId, string messageKey, int slowModeSeconds)
        {
            if (slowModeSeconds <= 0) return 0;
            var key = $"{userId}|{messageKey}";
            var now = DateTime.UtcNow;
            if (_lastMessageAt.TryGetValue(key, out var last))
            {
                var wait = slowModeSeconds - (now - last).TotalSeconds;
                if (wait > 0) return (int)Math.Ceiling(wait);
            }
            _lastMessageAt[key] = now;

            // Eski kayıtları ara sıra temizle (en uzun yavaş mod 1 saat)
            if (_lastMessageAt.Count > 5000)
                foreach (var kv in _lastMessageAt.Where(kv => now - kv.Value > TimeSpan.FromHours(1)).ToList())
                    _lastMessageAt.TryRemove(kv.Key, out _);
            return 0;
        }

        // Satır ya da virgülle ayrılmış listeyi temizler: küçük harf, tekrarsız, sınırlı.
        public static List<string> ParseWords(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return new List<string>();
            return NormalizeWords(raw.Split(new[] { '\n', ',' }, StringSplitOptions.RemoveEmptyEntries));
        }

        public static List<string> NormalizeWords(IEnumerable<string> words) =>
            words.Select(w => w.Trim().ToLower(Tr))
                 .Where(w => w.Length > 0 && w.Length <= MaxBannedWordLength)
                 .Distinct()
                 .Take(MaxBannedWords)
                 .ToList();

        // Sunucuda ICU yoksa (invariant mod) Türkçe kültür bulunamayabilir; o zaman genel kurallar
        private static readonly CultureInfo Tr = LoadTurkish();
        private static CultureInfo LoadTurkish()
        {
            try { return CultureInfo.GetCultureInfo("tr-TR"); }
            catch (CultureNotFoundException) { return CultureInfo.InvariantCulture; }
        }

        // Yasaklı kelimeleri • ile örter (yıldız markdown'da italik/kalın sayılıp yutuluyordu). Kelimenin tamamı eşleşmeli
        // ("as" yasaklıysa "masa" etkilenmez); büyük/küçük harf ve Türkçe İ/ı fark etmez.
        public static string Mask(string text, IReadOnlyList<string> words)
        {
            if (words.Count == 0 || string.IsNullOrEmpty(text)) return text;
            var lower = text.ToLower(Tr);
            // Türkçe küçük harf dönüşümü uzunluğu değiştirmez; değiştirirse güvenli tarafta kal
            var useLower = lower.Length == text.Length;
            var haystack = useLower ? lower : text;
            var pattern = @"(?<![\p{L}\p{N}_])(?:" + string.Join("|", words.OrderByDescending(w => w.Length).Select(Regex.Escape)) + @")(?![\p{L}\p{N}_])";
            var options = useLower ? RegexOptions.None : RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
            var matches = Regex.Matches(haystack, pattern, options, TimeSpan.FromMilliseconds(100));
            if (matches.Count == 0) return text;
            var chars = text.ToCharArray();
            foreach (Match m in matches)
                for (var i = m.Index; i < m.Index + m.Length; i++)
                    if (!char.IsWhiteSpace(chars[i])) chars[i] = MaskChar;
            return new string(chars);
        }
    }
}
