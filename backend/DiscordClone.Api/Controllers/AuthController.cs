using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using DiscordClone.Api.Data;
using DiscordClone.Api.Models;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using DiscordClone.Api.Services;
using DiscordClone.Api.Hubs;
using Microsoft.AspNetCore.SignalR;

namespace DiscordClone.Api.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    public class AuthController : ControllerBase
    {
        private readonly AppDbContext _db;
        private readonly IConfiguration _configuration;
        private readonly IEmailService _emailService;
        private readonly Microsoft.Extensions.Caching.Memory.IMemoryCache _cache;
        private readonly IHubContext<ChatAndSignalingHub> _hub;

        public AuthController(AppDbContext db, IConfiguration configuration, IEmailService emailService, Microsoft.Extensions.Caching.Memory.IMemoryCache cache,
            IHubContext<ChatAndSignalingHub> hub)
        {
            _db = db;
            _configuration = configuration;
            _emailService = emailService;
            _cache = cache;
            _hub = hub;
        }

        [HttpPost("register")]
        [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("account")]
        public async Task<IActionResult> Register([FromBody] RegisterDto request)
        {
            try
            {
                // Kayıtta da profildeki kurallar geçerli (eskiden yalnızca profil düzenlemede vardı)
                request.Username = (request.Username ?? string.Empty).Trim().Normalize(System.Text.NormalizationForm.FormC);
                request.Email = (request.Email ?? string.Empty).Trim();
                if (request.Username.Length < UsernameRules.MinLength || !UsernameRules.IsValid(request.Username))
                    return BadRequest($"Kullanıcı adı {UsernameRules.MinLength}-{UsernameRules.MaxLength} karakter olmalı; yalnızca harf, rakam, nokta, tire ve alt çizgi içerebilir.");
                if (UsernameRules.IsReserved(request.Username))
                    return BadRequest("Bu kullanıcı adı kullanılamaz.");
                if (!EmailRules.IsValid(request.Email))
                    return BadRequest("Geçerli bir e-posta adresi gir.");
                var passwordError = PasswordRules.Check(request.Password);
                if (passwordError != null) return BadRequest(passwordError);

                if (await _db.Users.AnyAsync(u => u.Email == request.Email))
                    return BadRequest("Bu e-posta adresi zaten kullanılıyor.");

                if (await _db.Users.AnyAsync(u => u.Username == request.Username))
                    return BadRequest("Bu kullanıcı adı zaten alınmış.");

                var token = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
                var user = new User
                {
                    Username = request.Username,
                    Email = request.Email,
                    PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
                    IsVerified = true, // TODO: Domain alındığında bunu 'false' yapın.
                    VerificationToken = BCrypt.Net.BCrypt.HashPassword(token),
                    VerificationExpires = DateTime.UtcNow.AddHours(24)
                };

                _db.Users.Add(user);
                await _db.SaveChangesAsync();

                // Mail gönderimi altyapısı hazır, çalışmaya devam eder (Opsiyonel olarak bu satırı da yorum satırı yapabilirsiniz)
                // TODO: Domain alındığında bu satırın yorum işaretini kaldırın.
                // await _emailService.SendVerificationEmailAsync(user.Email, token, user.Id);

                return Ok(new { message = "Kayıt başarılı. Giriş yapabilirsiniz." });
            }
            catch (Exception ex)
            {
                // Ayrıntı yalnızca sunucu kaydına yazılır; dışarıya iç hata bilgisi verilmez
                Console.WriteLine($"[Auth] Kayıt hatası: {ex}");
                return StatusCode(500, "Sunucu hatası, biraz sonra tekrar dene.");
            }
        }

        [HttpPost("login")]
        [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("login")]
        public async Task<IActionResult> Login([FromBody] LoginDto request)
        {
            try
            {
                var user = await _db.Users.SingleOrDefaultAsync(u => u.Email == request.Email);

                if (user == null || !BCrypt.Net.BCrypt.Verify(request.Password, user.PasswordHash))
                    return Unauthorized("Geçersiz e-posta veya şifre.");

                // TODO: Domain alındığında aşağıdaki iki satırın başındaki yorum işaretlerini (//) kaldırın.
                // if (!user.IsVerified)
                //     return Unauthorized("E-posta adresiniz henüz doğrulanmamış. Lütfen e-postanızı kontrol edin.");

                var jwt = AuthTokens.Create(user, _configuration["Jwt:Key"]!); // Program.cs baslangicta dogrular

                return Ok(new { 
                    token = jwt, 
                    userId = user.Id,
                    username = user.Username,
                    avatarId = user.AvatarId ?? "default",
                    firstName = user.FirstName ?? "",
                    lastName = user.LastName ?? "",
                    // SignalR baglantisi kurulunca hub DB'yi zaten online yapiyor;
                    // bayat "offline" degerini istemciye tasima.
                    customStatus = user.CustomStatus == "offline" ? "online" : user.CustomStatus,
                    customStatusMessage = user.CustomStatusMessage,
                    showLastSeen = user.ShowLastSeen,
                    bannerColor = user.BannerColor,
                    accentColor = user.AccentColor,
                    bannerUrl = user.BannerUrl,
                    bio = user.Bio
                });
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[Auth] Giriş hatası: {ex}");
                return StatusCode(500, "Sunucu hatası, biraz sonra tekrar dene.");
            }
        }

        public class GoogleLoginDto { public string IdToken { get; set; } = string.Empty; }

        /// <summary>
        /// Google ile giriş — ALTYAPI İSKELETİ (henüz aktif değil).
        /// Aktifleştirme planı:
        ///  1) Google Cloud Console'da OAuth Client ID oluştur (web application).
        ///  2) Frontend, Google Identity Services ile ID token alıp buraya POST'lar.
        ///  3) Burada token Google'a doğrulatılır (Google.Apis.Auth paketi:
        ///     GoogleJsonWebSignature.ValidateAsync — audience = Client ID).
        ///  4) E-postayla mevcut kullanıcı bulunur ya da yeni kullanıcı oluşturulur
        ///     (IsVerified = true, rastgele parola), ardından normal login akışındaki
        ///     JWT üretimiyle aynı yanıt döner.
        /// </summary>
        [HttpPost("google")]
        public IActionResult GoogleLogin([FromBody] GoogleLoginDto request)
        {
            // Yol haritası yukarıda — Client ID hazır olana dek bilinçli olarak kapalı.
            return StatusCode(501, new { error = "Google ile giriş henüz aktif değil." });
        }

        [HttpGet("verify-email")]
        [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("account")]
        public async Task<IActionResult> VerifyEmail([FromQuery] string userId, [FromQuery] string token)
        {
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (user == null || user.VerificationToken == null || !BCrypt.Net.BCrypt.Verify(token, user.VerificationToken))
                return BadRequest("Geçersiz doğrulama linki.");

            if (user.VerificationExpires < DateTime.UtcNow)
                return BadRequest("Doğrulama linkinin süresi dolmuş.");

            user.IsVerified = true;
            user.VerificationToken = null;
            user.VerificationExpires = null;
            await _db.SaveChangesAsync();

            return Ok(new { message = "E-posta başarıyla doğrulandı. Artık giriş yapabilirsiniz." });
        }

        [HttpPost("forgot-password")]
        [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("account")]
        public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordDto request)
        {
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Email == request.Email);
            if (user != null)
            {
                var token = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
                user.ResetPasswordToken = BCrypt.Net.BCrypt.HashPassword(token);
                user.ResetPasswordExpires = DateTime.UtcNow.AddMinutes(15);
                await _db.SaveChangesAsync();

                await _emailService.SendPasswordResetEmailAsync(user.Email, token, user.Id);
            }
            return Ok(new { message = "Eğer e-posta sistemimizde kayıtlıysa, şifre sıfırlama bağlantısı gönderildi." });
        }

        [HttpPost("reset-password")]
        [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("account")]
        public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordDto request)
        {
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == request.UserId);
            if (user == null || user.ResetPasswordToken == null || !BCrypt.Net.BCrypt.Verify(request.Token, user.ResetPasswordToken))
                return BadRequest("Geçersiz veya süresi dolmuş sıfırlama linki.");

            if (user.ResetPasswordExpires < DateTime.UtcNow)
                return BadRequest("Şifre sıfırlama linkinin süresi dolmuş.");

            var passwordError = PasswordRules.Check(request.NewPassword);
            if (passwordError != null) return BadRequest(passwordError);

            user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
            user.ResetPasswordToken = null;
            user.ResetPasswordExpires = null;
            // Şifre değişti: önceden açılmış tüm oturumlar (çalınmış olanlar dahil) kapanır
            user.PasswordChangedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync();
            await RevokeSessionsNotifyAsync(user);

            return Ok(new { message = "Şifreniz başarıyla güncellendi. Yeni şifrenizle giriş yapabilirsiniz." });
        }
        // ===== Ayarlar > Hesap =====

        [Authorize]
        [HttpGet("account")]
        public async Task<IActionResult> GetAccount()
        {
            var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (userId == null) return Unauthorized();
            var account = await _db.Users.AsNoTracking()
                .Where(u => u.Id == userId)
                .Select(u => new { u.Email, u.Username, u.CreatedAt })
                .FirstOrDefaultAsync();
            return account == null ? NotFound() : Ok(account);
        }

        public class ChangePasswordDto
        {
            public string CurrentPassword { get; set; } = string.Empty;
            public string NewPassword { get; set; } = string.Empty;
        }

        // Giriş yapmışken şifre değiştirme. Diğer cihazlardaki oturumlar kapanır
        // (SessionRevocation), bu cihaz yeni token ile devam eder.
        [Authorize]
        [HttpPost("change-password")]
        [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("account")]
        public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordDto request)
        {
            var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (userId == null) return Unauthorized();
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (user == null) return NotFound();

            if (!BCrypt.Net.BCrypt.Verify(request.CurrentPassword ?? "", user.PasswordHash))
                return BadRequest("Mevcut şifre yanlış.");
            var passwordError = PasswordRules.Check(request.NewPassword);
            if (passwordError != null) return BadRequest(passwordError);
            if (request.NewPassword == request.CurrentPassword)
                return BadRequest("Yeni şifre eskisiyle aynı olamaz.");

            user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
            user.PasswordChangedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync();
            await RevokeSessionsNotifyAsync(user);

            return Ok(new { token = AuthTokens.Create(user, _configuration["Jwt:Key"]!) });
        }

        // Diğer tüm cihazlardaki oturumları kapatır. Şifre değişimiyle aynı
        // iptal yolunu kullanır (password_changed_at = şimdi); bu cihaza yeni token verilir.
        [Authorize]
        [HttpPost("logout-others")]
        public async Task<IActionResult> LogoutOthers()
        {
            var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (userId == null) return Unauthorized();
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (user == null) return NotFound();

            user.PasswordChangedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync();
            await RevokeSessionsNotifyAsync(user);

            return Ok(new { token = AuthTokens.Create(user, _configuration["Jwt:Key"]!) });
        }

        // Önbelleği tazele ve açık bağlantılara haber ver: tokenı bu andan eski
        // olan istemci kendini kapatır. İşlemi yapan cihaz yeni tokenı HTTP
        // yanıtıyla aldığı için açık kalır.
        private async Task RevokeSessionsNotifyAsync(User user)
        {
            SessionRevocation.Forget(_cache, user.Id);
            var revokedAt = new DateTimeOffset(DateTime.SpecifyKind(user.PasswordChangedAt!.Value, DateTimeKind.Utc)).ToUnixTimeSeconds();
            try { await _hub.Clients.User(user.Id).SendAsync("SessionsRevoked", revokedAt); } catch { }
        }

        [Authorize]
        [HttpPut("profile")]
        public async Task<IActionResult> UpdateProfile([FromBody] UpdateProfileDto request)
        {
            var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (userId == null) return Unauthorized("Kullanıcı kimliği bulunamadı.");

            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (user == null) return NotFound("Kullanıcı bulunamadı.");

            // Türkçe harfler (İ, Ş, Ğ ...) bazı klavyelerden ayrışık gelebilir; tek biçime indir
            request.Username = (request.Username ?? string.Empty).Normalize(System.Text.NormalizationForm.FormC);

            // Yeni kullanıcı adı: Unicode harf (Türkçe dahil), rakam, nokta, tire, alt çizgi.
            // Yalnızca değiştiğinde kontrol edilir ki eski biçimdeki adlar profili kilitlemesin.
            if (user.Username != request.Username && !UsernameRules.IsValid(request.Username))
            {
                return BadRequest("Kullanıcı adı sadece harf, rakam, nokta, tire ve alt çizgi içerebilir.");
            }
            if (user.Username != request.Username && UsernameRules.IsReserved(request.Username))
            {
                return BadRequest("Bu kullanıcı adı kullanılamaz.");
            }

            // Check if username is taken by another user
            if (user.Username != request.Username && await _db.Users.AnyAsync(u => u.Username == request.Username))
            {
                return BadRequest("Bu kullanıcı adı zaten alınmış.");
            }

            // AvatarId ya hazir avatar id'si ya da "url:" onekli yuklenmis fotograf adresi olabilir.
            var avatarId = request.AvatarId ?? "default";
            if (avatarId.Length > 500 || (avatarId.StartsWith("url:") && !avatarId.StartsWith("url:http")))
            {
                return BadRequest("Geçersiz avatar.");
            }

            // Profil kişiselleştirme: null gelirse dokunma (eski istemciler), boş gelirse sıfırla
            if (request.BannerColor != null)
            {
                if (request.BannerColor != "" && !ProfileColors.IsValid(request.BannerColor)) return BadRequest("Geçersiz banner rengi.");
                user.BannerColor = request.BannerColor == "" ? null : request.BannerColor;
            }
            if (request.AccentColor != null)
            {
                if (request.AccentColor != "" && !ProfileColors.IsValid(request.AccentColor)) return BadRequest("Geçersiz vurgu rengi.");
                user.AccentColor = request.AccentColor == "" ? null : request.AccentColor;
            }
            if (request.BannerUrl != null)
            {
                var url = request.BannerUrl.Trim();
                // Yalnızca yüklenen dosyanın http(s) adresi; CSS'e değil <img src>'ye basılır
                if (url != "" && (url.Length > 500 || !(url.StartsWith("https://") || url.StartsWith("http://"))))
                    return BadRequest("Geçersiz banner resmi.");
                user.BannerUrl = url == "" ? null : url;
            }
            if (request.Bio != null)
            {
                var bio = request.Bio.Trim();
                if (bio.Length > ProfileColors.MaxBioLength) return BadRequest($"Hakkımda en fazla {ProfileColors.MaxBioLength} karakter olabilir.");
                user.Bio = bio == "" ? null : bio;
            }

            user.Username = request.Username;
            user.FirstName = request.FirstName;
            user.LastName = request.LastName;
            user.AvatarId = avatarId;

            try
            {
                await _db.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[Auth] Profil kaydedilemedi: {ex}");
                return BadRequest("Profil kaydedilemedi, biraz sonra tekrar dene.");
            }

            // Yeni JWT üret (Username değiştiği için claimlerin güncellenmesi gerekir)
            var jwt = AuthTokens.Create(user, _configuration["Jwt:Key"]!);

            return Ok(new { 
                message = "Profil güncellendi.",
                token = jwt,
                username = user.Username,
                firstName = user.FirstName,
                lastName = user.LastName,
                avatarId = user.AvatarId,
                bannerColor = user.BannerColor,
                accentColor = user.AccentColor,
                bannerUrl = user.BannerUrl,
                bio = user.Bio
            });
        }
    }

    public class ForgotPasswordDto
    {
        public string Email { get; set; } = string.Empty;
    }

    public class ResetPasswordDto
    {
        public string UserId { get; set; } = string.Empty;
        public string Token { get; set; } = string.Empty;
        public string NewPassword { get; set; } = string.Empty;
    }

    public class UpdateProfileDto
    {
        public string Username { get; set; } = string.Empty;
        public string FirstName { get; set; } = string.Empty;
        public string LastName { get; set; } = string.Empty;
        public string AvatarId { get; set; } = "default";
        public string? BannerColor { get; set; }
        public string? AccentColor { get; set; }
        public string? Bio { get; set; }
        public string? BannerUrl { get; set; }
    }

    public static class UsernameRules
    {
        public const int MaxLength = 32;
        public const int MinLength = 3;

        // "system" adlı bir hesabın odaları sistem odası sayılırdı (rol ve yasaklar çalışmazdı)
        private static readonly HashSet<string> Reserved = new(StringComparer.OrdinalIgnoreCase)
        {
            "system", "admin", "administrator", "moderator", "unknown", "everyone", "here"
        };

        public static bool IsReserved(string username) => Reserved.Contains(username);

        public static bool IsValid(string username) =>
            username.Length is > 0 and <= MaxLength &&
            username.All(c => char.IsLetterOrDigit(c) || c is '_' or '.' or '-');
    }

    public static class PasswordRules
    {
        public const int MinLength = 8;
        // bcrypt yalnızca ilk 72 baytı kullanır
        public const int MaxLength = 72;

        public static string? Check(string? password)
        {
            if (string.IsNullOrEmpty(password) || password.Length < MinLength)
                return $"Şifre en az {MinLength} karakter olmalı.";
            if (System.Text.Encoding.UTF8.GetByteCount(password) > MaxLength)
                return "Şifre çok uzun.";
            return null;
        }
    }

    public static class EmailRules
    {
        public static bool IsValid(string email)
        {
            if (email.Length is 0 or > 254 || email.Contains(' ')) return false;
            try { return new System.Net.Mail.MailAddress(email).Address == email; }
            catch { return false; }
        }
    }

    public static class ProfileColors
    {
        public const int MaxBioLength = 190;

        // Yalnızca "#RRGGBB" — CSS'e olduğu gibi basıldığı için başka biçim kabul edilmez
        public static bool IsValid(string color) =>
            color.Length == 7 && color[0] == '#' && color.Skip(1).All(Uri.IsHexDigit);
    }
}
