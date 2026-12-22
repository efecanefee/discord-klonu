using System.Security.Claims;
using System.Text.RegularExpressions;
using DiscordClone.Api.Data;
using DiscordClone.Api.Hubs;
using DiscordClone.Api.Models;
using DiscordClone.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace DiscordClone.Api.Controllers
{
    // Sunucuya özel emojiler ve moderasyon ayarları (yavaş mod, yasaklı kelimeler).
    // Yönetim kurucu ve moderatörlere açık; sistem odalarında (Ana Salon vb.) kullanılamaz.
    [ApiController]
    [Route("api/rooms/{roomId:int}")]
    [Authorize]
    public class RoomExtrasController : ControllerBase
    {
        public const int MaxEmojisPerRoom = 50;
        private const long MaxEmojiBytes = 256 * 1024;
        private static readonly string[] EmojiExtensions = { ".png", ".gif", ".webp", ".jpg", ".jpeg" };
        private static readonly Regex EmojiNameRegex = new("^[a-z0-9_]{2,32}$", RegexOptions.Compiled);

        private readonly AppDbContext _db;
        private readonly IRoomAuthorizationService _roomAuth;
        private readonly IRoomModerationCache _moderation;
        private readonly IFileStorageService _storage;
        private readonly IHubContext<ChatAndSignalingHub> _hub;

        public RoomExtrasController(AppDbContext db, IRoomAuthorizationService roomAuth, IRoomModerationCache moderation,
            IFileStorageService storage, IHubContext<ChatAndSignalingHub> hub)
        {
            _db = db;
            _roomAuth = roomAuth;
            _moderation = moderation;
            _storage = storage;
            _hub = hub;
        }

        private string? CurrentUserId => User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        // Gizli odaların emojileri ve ayarları yalnızca üyelere görünür
        private async Task<Room?> GetVisibleRoomAsync(int roomId)
        {
            var room = await _db.Rooms.AsNoTracking().FirstOrDefaultAsync(r => r.Id == roomId);
            if (room == null) return null;
            if (room.IsPrivate && (CurrentUserId == null || await _roomAuth.GetRoleAsync(roomId, CurrentUserId) == null))
                return null;
            return room;
        }

        private async Task<bool> CanManageAsync(Room room) =>
            room.CreatedBy != "system" && CurrentUserId != null && await _roomAuth.CanManageAsync(room.Id, CurrentUserId);

        // ============ EMOJİLER ============

        [HttpGet("emojis")]
        public async Task<IActionResult> GetEmojis(int roomId)
        {
            var room = await GetVisibleRoomAsync(roomId);
            if (room == null) return NotFound("Oda bulunamadı.");

            var emojis = await _db.RoomEmojis.AsNoTracking()
                .Where(e => e.RoomId == roomId)
                .OrderBy(e => e.Name)
                .Select(e => new { e.Id, e.Name, e.Url })
                .ToListAsync();
            return Ok(emojis);
        }

        [HttpPost("emojis")]
        [RequestSizeLimit(1024 * 1024)]
        public async Task<IActionResult> AddEmoji(int roomId, [FromForm] string name, IFormFile file)
        {
            var room = await GetVisibleRoomAsync(roomId);
            if (room == null) return NotFound("Oda bulunamadı.");
            if (!await CanManageAsync(room)) return Forbid();

            name = (name ?? string.Empty).Trim().Trim(':').ToLowerInvariant();
            if (!EmojiNameRegex.IsMatch(name))
                return BadRequest("Emoji adı 2-32 karakter olmalı; yalnızca küçük harf (a-z), rakam ve _ kullanılabilir.");
            if (file == null || file.Length == 0) return BadRequest("Resim seçilmedi.");
            if (file.Length > MaxEmojiBytes) return BadRequest("Emoji resmi 256KB'ı geçemez.");
            var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
            if (!EmojiExtensions.Contains(ext)) return BadRequest("Yalnızca PNG, GIF, WEBP veya JPG yükleyebilirsin.");

            if (await _db.RoomEmojis.CountAsync(e => e.RoomId == roomId) >= MaxEmojisPerRoom)
                return BadRequest($"Bir sunucuda en fazla {MaxEmojisPerRoom} emoji olabilir.");
            if (await _db.RoomEmojis.AnyAsync(e => e.RoomId == roomId && e.Name == name))
                return Conflict($":{name}: adında bir emoji zaten var.");

            string url;
            try { url = await _storage.SaveAsync(file, $"emoji-{roomId}-{Guid.NewGuid():N}{ext}", Request); }
            catch (FileStorageException ex) { return StatusCode(ex.StatusCode, ex.Message); }
            var emoji = new RoomEmoji { RoomId = roomId, Name = name, Url = url, CreatedByUserId = CurrentUserId };
            _db.RoomEmojis.Add(emoji);
            try { await _db.SaveChangesAsync(); }
            catch (DbUpdateException) { return Conflict($":{name}: adında bir emoji zaten var."); }

            await _hub.Clients.All.SendAsync("RoomEmojisUpdated", roomId);
            return Ok(new { emoji.Id, emoji.Name, emoji.Url });
        }

        [HttpDelete("emojis/{emojiId:long}")]
        public async Task<IActionResult> DeleteEmoji(int roomId, long emojiId)
        {
            var room = await GetVisibleRoomAsync(roomId);
            if (room == null) return NotFound("Oda bulunamadı.");
            if (!await CanManageAsync(room)) return Forbid();

            var emoji = await _db.RoomEmojis.FirstOrDefaultAsync(e => e.Id == emojiId && e.RoomId == roomId);
            if (emoji == null) return NotFound();
            _db.RoomEmojis.Remove(emoji);
            await _db.SaveChangesAsync();

            await _hub.Clients.All.SendAsync("RoomEmojisUpdated", roomId);
            return NoContent();
        }

        // ============ MODERASYON ============

        // Yavaş mod herkese görünür (giriş kutusunda gösterilir); kelime listesi yalnızca yöneticilere.
        [HttpGet("moderation")]
        public async Task<IActionResult> GetModeration(int roomId)
        {
            var room = await GetVisibleRoomAsync(roomId);
            if (room == null) return NotFound("Oda bulunamadı.");
            var canManage = await CanManageAsync(room);
            return Ok(new
            {
                slowModeSeconds = room.SlowModeSeconds,
                bannedWords = canManage ? RoomModerationCache.ParseWords(room.BannedWords) : null,
                canManage,
            });
        }

        public class ModerationDto
        {
            public int SlowModeSeconds { get; set; }
            public List<string>? BannedWords { get; set; }
        }

        [HttpPut("moderation")]
        public async Task<IActionResult> UpdateModeration(int roomId, [FromBody] ModerationDto dto)
        {
            var room = await _db.Rooms.FirstOrDefaultAsync(r => r.Id == roomId);
            if (room == null) return NotFound("Oda bulunamadı.");
            if (!await CanManageAsync(room)) return Forbid();

            if (!RoomModerationCache.AllowedSlowModes.Contains(dto.SlowModeSeconds))
                return BadRequest("Geçersiz yavaş mod süresi.");
            var words = RoomModerationCache.NormalizeWords(dto.BannedWords ?? new List<string>());

            room.SlowModeSeconds = dto.SlowModeSeconds;
            room.BannedWords = string.Join("\n", words);
            await _db.SaveChangesAsync();
            _moderation.Invalidate(roomId);

            await _hub.Clients.All.SendAsync("RoomModerationUpdated", roomId, room.SlowModeSeconds);
            return Ok(new { slowModeSeconds = room.SlowModeSeconds, bannedWords = words, canManage = true });
        }
    }
}
