using DiscordClone.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace DiscordClone.Api.Services
{
    // Şifre değişince (sıfırlama) o andan önce verilmiş oturum anahtarları reddedilir.
    // Her istekte veritabanına gitmemek için değişiklik zamanı kısa süre önbellekte tutulur.
    public static class SessionRevocation
    {
        private static readonly TimeSpan Ttl = TimeSpan.FromMinutes(1);
        private static string Key(string userId) => "pwchg:" + userId;

        public static void Forget(IMemoryCache cache, string userId) => cache.Remove(Key(userId));

        public static async Task<bool> IsRevokedAsync(IMemoryCache cache, AppDbContext db, string userId, long issuedAtUnix)
        {
            if (!cache.TryGetValue(Key(userId), out DateTime? changedAt))
            {
                changedAt = await db.Users.AsNoTracking()
                    .Where(u => u.Id == userId)
                    .Select(u => u.PasswordChangedAt)
                    .FirstOrDefaultAsync();
                cache.Set(Key(userId), changedAt, Ttl);
            }
            if (changedAt == null) return false;
            var changedUnix = new DateTimeOffset(DateTime.SpecifyKind(changedAt.Value, DateTimeKind.Utc)).ToUnixTimeSeconds();
            return issuedAtUnix < changedUnix;
        }
    }
}
