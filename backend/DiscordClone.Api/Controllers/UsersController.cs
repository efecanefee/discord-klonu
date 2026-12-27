using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
using DiscordClone.Api.Data;
using DiscordClone.Api.Models;
using DiscordClone.Api.Hubs;
using System.Security.Claims;

namespace DiscordClone.Api.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class UsersController : ControllerBase
    {
        private readonly AppDbContext _db;
        private readonly IHubContext<ChatAndSignalingHub> _hubContext;

        public UsersController(AppDbContext db, IHubContext<ChatAndSignalingHub> hubContext)
        {
            _db = db;
            _hubContext = hubContext;
        }

        [HttpGet]
        public async Task<IActionResult> GetUsers()
        {
            var currentUserUsername = User.Identity?.Name;

            var users = await _db.Users
                .Where(u => u.IsVerified)
                .OrderByDescending(u => u.CustomStatus == "online")
                .ThenByDescending(u => u.LastSeen)
                .Select(u => new
                {
                    u.Id,
                    u.Username,
                    u.FirstName,
                    u.LastName,
                    u.AvatarId,
                    // Görünmez modda olan herkese çevrimdışı görünür
                    CustomStatus = u.CustomStatus == "invisible" ? "offline" : u.CustomStatus,
                    u.CustomStatusMessage,
                    LastSeen = u.ShowLastSeen ? u.LastSeen : (DateTime?)null
                })
                .ToListAsync();

            return Ok(users);
        }

        // Profil kartı için herkese açık profil bilgisi
        [HttpGet("{id}/profile")]
        public async Task<IActionResult> GetProfile(string id)
        {
            var profile = await _db.Users
                .AsNoTracking()
                .Where(u => u.Id == id && u.IsVerified)
                .Select(u => new
                {
                    u.Id,
                    u.Username,
                    u.FirstName,
                    u.LastName,
                    u.AvatarId,
                    CustomStatus = u.CustomStatus == "invisible" ? "offline" : u.CustomStatus,
                    u.CustomStatusMessage,
                    u.BannerColor,
                    u.AccentColor,
                    u.Bio,
                    u.BannerUrl,
                    u.CreatedAt
                })
                .FirstOrDefaultAsync();

            return profile == null ? NotFound() : Ok(profile);
        }

        // Profil kartı: iki kullanıcının birlikte üye olduğu sunucular
        [HttpGet("{id}/mutual-rooms")]
        public async Task<IActionResult> GetMutualRooms(string id)
        {
            var me = User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (me == null) return Unauthorized();
            if (me == id) return Ok(Array.Empty<object>());

            var rooms = await (
                from mine in _db.RoomMembers
                join theirs in _db.RoomMembers on mine.RoomId equals theirs.RoomId
                join r in _db.Rooms on mine.RoomId equals r.Id
                where mine.UserId == me && theirs.UserId == id
                orderby r.Name
                select new { r.Id, r.Name, r.Type })
                .AsNoTracking()
                .Take(20)
                .ToListAsync();

            return Ok(rooms);
        }

        [HttpGet("online")]
        public async Task<IActionResult> GetOnlineUsers()
        {
            var onlineUsers = await _db.Users
                .Where(u => u.IsVerified && u.CustomStatus == "online")
                .OrderBy(u => u.Username)
                .Select(u => u.Username)
                .ToListAsync();

            return Ok(onlineUsers);
        }

        [HttpPut("status")]
        public async Task<IActionResult> UpdateStatus([FromBody] UpdateStatusDto dto)
        {
            var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (userId == null) return Unauthorized();

            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (user == null) return NotFound();

            if (dto.CustomStatus is not ("online" or "idle" or "dnd" or "invisible"))
                return BadRequest("Geçersiz durum.");
            if (dto.CustomStatusMessage?.Length > 128)
                return BadRequest("Durum mesajı en fazla 128 karakter olabilir.");

            user.CustomStatus = dto.CustomStatus;
            user.CustomStatusMessage = dto.CustomStatusMessage;
            user.LastSeen = DateTime.UtcNow;

            await _db.SaveChangesAsync();

            // Broadcast status to everyone
            // Görünmez mod herkese çevrimdışı olarak yayınlanır
            await _hubContext.Clients.All.SendAsync("UserStatusChanged", new
            {
                userId = user.Id,
                status = user.CustomStatus == "invisible" ? "offline" : user.CustomStatus,
                message = user.CustomStatusMessage,
                lastSeen = user.ShowLastSeen ? user.LastSeen : (DateTime?)null
            });

            return Ok();
        }

        [HttpPut("privacy")]
        public async Task<IActionResult> UpdatePrivacy([FromBody] UpdatePrivacyDto dto)
        {
            var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (userId == null) return Unauthorized();

            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (user == null) return NotFound();

            user.ShowLastSeen = dto.ShowLastSeen;
            await _db.SaveChangesAsync();

            // Broadcast so UI updates last seen visibility
            await _hubContext.Clients.All.SendAsync("UserStatusChanged", new
            {
                userId = user.Id,
                status = user.CustomStatus == "invisible" ? "offline" : user.CustomStatus,
                message = user.CustomStatusMessage,
                lastSeen = user.ShowLastSeen ? user.LastSeen : (DateTime?)null
            });

            return Ok();
        }
    }
}
