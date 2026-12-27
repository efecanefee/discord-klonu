using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using DiscordClone.Api.Models;
using Microsoft.IdentityModel.Tokens;

namespace DiscordClone.Api.Services
{
    /// <summary>
    /// JWT üretimi tek yerde (giriş, profil güncelleme, şifre değişimi, diğer
    /// cihazlardan çıkış). Oturum iptali SessionRevocation'da: "iat" değeri
    /// users.password_changed_at'ten eski olan tokenlar reddedilir.
    /// </summary>
    public static class AuthTokens
    {
        public static string Create(User user, string jwtKey)
        {
            var handler = new JwtSecurityTokenHandler();
            var descriptor = new SecurityTokenDescriptor
            {
                Subject = new ClaimsIdentity(new[]
                {
                    new Claim(ClaimTypes.NameIdentifier, user.Id),
                    new Claim(ClaimTypes.Name, user.Username),
                    new Claim("AvatarId", user.AvatarId ?? "default"),
                    new Claim("FirstName", user.FirstName ?? ""),
                    new Claim("LastName", user.LastName ?? "")
                }),
                Expires = DateTime.UtcNow.AddDays(7),
                SigningCredentials = new SigningCredentials(
                    new SymmetricSecurityKey(Encoding.ASCII.GetBytes(jwtKey)),
                    SecurityAlgorithms.HmacSha256Signature)
            };
            return handler.WriteToken(handler.CreateToken(descriptor));
        }
    }
}
