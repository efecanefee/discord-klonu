namespace DiscordClone.Api.Models
{
    public class Room
    {
        public int Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public string Type { get; set; } = "text"; // "text" veya "voice"
        public string? Description { get; set; }
        public string CreatedBy { get; set; } = string.Empty;
        // Sahiplik userId üzerinden tutulur (username değiştirilebilir → sahiplik kaybı riski).
        public string? CreatedByUserId { get; set; }
        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
        public bool IsPrivate { get; set; } = false;
        public string? RoomCode { get; set; }
        // Yavaş mod: aynı kanala iki mesaj arasında beklenecek saniye (0 = kapalı)
        public int SlowModeSeconds { get; set; } = 0;
        // Yasaklı kelimeler, satır başına bir tane
        public string BannedWords { get; set; } = string.Empty;
    }

    // Sunucuya özel emoji. Mesajda :ad: yazınca resim olarak görünür.
    public class RoomEmoji
    {
        public long Id { get; set; }
        public int RoomId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string Url { get; set; } = string.Empty;
        public string? CreatedByUserId { get; set; }
        public long CreatedAt { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }

    public class CreateRoomDto
    {
        public string Name { get; set; } = string.Empty;
        public string Type { get; set; } = "text";
        public string? Description { get; set; }
        public bool IsPrivate { get; set; } = false;
    }
}
