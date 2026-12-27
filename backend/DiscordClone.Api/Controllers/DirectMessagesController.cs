using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using DiscordClone.Api.Data;

namespace DiscordClone.Api.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class DirectMessagesController : ControllerBase
    {
        private readonly AppDbContext _db;

        public DirectMessagesController(AppDbContext db)
        {
            _db = db;
        }

        /// <summary>
        /// İki kullanıcı arasındaki mesaj geçmişini getirir
        /// </summary>
        [HttpGet("{otherUserId}")]
        public async Task<IActionResult> GetDirectMessages(string otherUserId)
        {
            var currentUsername = User.Identity?.Name;
            if (string.IsNullOrEmpty(currentUsername)) return Unauthorized();

            var currentUser = await _db.Users.FirstOrDefaultAsync(u => u.Username == currentUsername);
            if (currentUser == null) return Unauthorized();

            var currentUserId = currentUser.Id;

            var twoWeeksAgo = DateTime.UtcNow.AddDays(-14);

            var messages = await _db.DirectMessages
                .Where(m => 
                    ((m.SenderId == currentUserId && m.ReceiverId == otherUserId) ||
                    (m.SenderId == otherUserId && m.ReceiverId == currentUserId)) &&
                    m.CreatedAt >= twoWeeksAgo && !m.IsDeleted)
                .OrderByDescending(m => m.CreatedAt)
                .Take(200) // Son 200 mesaj (en yeni 200)
                .ToListAsync();

            messages.Reverse(); // Kronolojik sıraya çevir

            return Ok(messages);
        }

        /// <summary>
        /// İki kişi arasındaki mesajlarda arama: metin, gönderen (me/them), tarih aralığı
        /// (unix ms) ve ek türü (file/image/link). En yeni 50 sonuç döner.
        /// </summary>
        [HttpGet("{otherUserId}/search")]
        public async Task<IActionResult> SearchDirectMessages(string otherUserId,
            [FromQuery] string? q, [FromQuery] string? from, [FromQuery] long? after, [FromQuery] long? before, [FromQuery] string? has)
        {
            var currentUsername = User.Identity?.Name;
            if (string.IsNullOrEmpty(currentUsername)) return Unauthorized();
            var currentUser = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Username == currentUsername);
            if (currentUser == null) return Unauthorized();
            var me = currentUser.Id;

            var term = (q ?? "").Trim();
            if (term.Length > 100) term = term[..100];
            has = (has ?? "").Trim().ToLowerInvariant();
            from = (from ?? "").Trim().ToLowerInvariant();
            if (term.Length == 0 && from.Length == 0 && has.Length == 0 && after == null && before == null)
                return Ok(Array.Empty<object>());

            var query = _db.DirectMessages.AsNoTracking().Where(m =>
                ((m.SenderId == me && m.ReceiverId == otherUserId) || (m.SenderId == otherUserId && m.ReceiverId == me))
                && !m.IsDeleted);
            if (term.Length > 0)
            {
                var pattern = "%" + term.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
                query = query.Where(m => EF.Functions.ILike(m.Content, pattern) || (m.FileName != null && EF.Functions.ILike(m.FileName, pattern)));
            }
            if (from == "me") query = query.Where(m => m.SenderId == me);
            else if (from == "them") query = query.Where(m => m.SenderId == otherUserId);
            if (after != null)
            {
                var a = DateTimeOffset.FromUnixTimeMilliseconds(after.Value).UtcDateTime;
                query = query.Where(m => m.CreatedAt >= a);
            }
            if (before != null)
            {
                var b = DateTimeOffset.FromUnixTimeMilliseconds(before.Value).UtcDateTime;
                query = query.Where(m => m.CreatedAt < b);
            }
            query = has switch
            {
                "file" => query.Where(m => m.FileUrl != null),
                "image" => query.Where(m => m.FileUrl != null && m.FileName != null &&
                    (EF.Functions.ILike(m.FileName, "%.png") || EF.Functions.ILike(m.FileName, "%.jpg") || EF.Functions.ILike(m.FileName, "%.jpeg")
                     || EF.Functions.ILike(m.FileName, "%.gif") || EF.Functions.ILike(m.FileName, "%.webp"))),
                "link" => query.Where(m => EF.Functions.ILike(m.Content, "%http://%") || EF.Functions.ILike(m.Content, "%https://%")),
                _ => query,
            };

            var results = await query
                .OrderByDescending(m => m.CreatedAt)
                .Take(50)
                .Select(m => new { m.Id, m.SenderId, m.Content, m.CreatedAt, m.FileUrl, m.FileName })
                .ToListAsync();
            return Ok(results);
        }

        /// <summary>
        /// Kullanıcının son konuştuğu kişileri getirir
        /// </summary>
        [HttpGet("recent")]
        public async Task<IActionResult> GetRecentDMs()
        {
            var currentUsername = User.Identity?.Name;
            if (string.IsNullOrEmpty(currentUsername)) return Unauthorized();

            var currentUser = await _db.Users.FirstOrDefaultAsync(u => u.Username == currentUsername);
            if (currentUser == null) return Unauthorized();

            var currentUserId = currentUser.Id;

            // En son mesajlaşılan kullanıcıları bul (Gönderen veya alan)
            var recentUserIds = await _db.DirectMessages
                .Where(m => m.SenderId == currentUserId || m.ReceiverId == currentUserId)
                .OrderByDescending(m => m.CreatedAt)
                .Select(m => m.SenderId == currentUserId ? m.ReceiverId : m.SenderId)
                .Distinct()
                .Take(20)
                .ToListAsync();

            var recentUsers = await _db.Users
                .Where(u => recentUserIds.Contains(u.Id))
                .Select(u => new
                {
                    u.Id,
                    u.Username,
                    u.FirstName,
                    u.LastName,
                    u.AvatarId,
                    CustomStatus = u.CustomStatus == "invisible" ? "offline" : u.CustomStatus,
                    LastSeen = u.ShowLastSeen ? u.LastSeen : (DateTime?)null
                })
                .ToListAsync();

            // Sıralamayı korumak için LINQ ile bellekte sırala
            var sortedUsers = recentUserIds
                .Select(id => recentUsers.FirstOrDefault(u => u.Id == id))
                .Where(u => u != null)
                .ToList();

            return Ok(sortedUsers);
        }

        /// <summary>
        /// Kişi başına okunmamış DM sayıları (login sonrası rozetleri doldurmak için)
        /// </summary>
        [HttpGet("unread-counts")]
        public async Task<IActionResult> GetUnreadCounts()
        {
            var currentUsername = User.Identity?.Name;
            if (string.IsNullOrEmpty(currentUsername)) return Unauthorized();

            var currentUser = await _db.Users.FirstOrDefaultAsync(u => u.Username == currentUsername);
            if (currentUser == null) return Unauthorized();

            var counts = await _db.DirectMessages
                .Where(m => m.ReceiverId == currentUser.Id && !m.IsRead && !m.IsDeleted)
                .GroupBy(m => m.SenderId)
                .Select(g => new { otherUserId = g.Key, count = g.Count() })
                .ToListAsync();

            return Ok(counts);
        }

        /// <summary>
        /// Bir kişiden gelen okunmamış DM'leri okundu işaretle (REST — hub'daki
        /// MarkMessagesAsRead ile aynı iş; bağlantı olmayan akışlar için)
        /// </summary>
        [HttpPost("mark-read/{otherUserId}")]
        public async Task<IActionResult> MarkRead(string otherUserId)
        {
            var currentUsername = User.Identity?.Name;
            if (string.IsNullOrEmpty(currentUsername)) return Unauthorized();

            var currentUser = await _db.Users.FirstOrDefaultAsync(u => u.Username == currentUsername);
            if (currentUser == null) return Unauthorized();

            var unread = await _db.DirectMessages
                .Where(m => m.SenderId == otherUserId && m.ReceiverId == currentUser.Id && !m.IsRead)
                .ToListAsync();
            if (unread.Count > 0)
            {
                foreach (var m in unread) m.IsRead = true;
                await _db.SaveChangesAsync();
            }
            return NoContent();
        }
    }
}
