namespace DiscordClone.Api.Models
{
    public class User
    {
        public string Id { get; set; } = Guid.NewGuid().ToString();
        public string Username { get; set; } = string.Empty;
        public string FirstName { get; set; } = string.Empty;
        public string LastName { get; set; } = string.Empty;
        public string AvatarId { get; set; } = "default";
        public string Email { get; set; } = string.Empty;
        public string PasswordHash { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

        // Auth & Security Fields
        public bool IsVerified { get; set; } = true;
        public string? VerificationToken { get; set; }
        public DateTime? VerificationExpires { get; set; }
        public string? ResetPasswordToken { get; set; }
        public DateTime? ResetPasswordExpires { get; set; }

        // DM & Online Status Fields
        public DateTime LastSeen { get; set; } = DateTime.UtcNow;
        public string CustomStatus { get; set; } = "online"; // "online", "idle", "dnd", "invisible"
        public string? CustomStatusMessage { get; set; }
        public bool ShowLastSeen { get; set; } = true;

        // Profil kişiselleştirme ("#RRGGBB" veya null = varsayılan)
        public string? BannerColor { get; set; }
        public string? AccentColor { get; set; }
        public string? Bio { get; set; }
        // Banner resmi/GIF (yüklenen dosyanın adresi); varsa renk yerine gösterilir
        public string? BannerUrl { get; set; }

        // Şifre değişince bu andan önce verilmiş oturum anahtarları geçersiz sayılır
        public DateTime? PasswordChangedAt { get; set; }

        // Navigation property
        public ICollection<ChatMessage> Messages { get; set; } = new List<ChatMessage>();
    }
}
