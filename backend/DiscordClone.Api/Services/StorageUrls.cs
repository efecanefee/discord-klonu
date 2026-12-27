namespace DiscordClone.Api.Services
{
    // Sohbete ve soundboard'a yalnızca kendi depolamamıza (Supabase Storage ya da yerel
    // geliştirmede /uploads) yüklenmiş dosyaların adresleri girebilir. Böylece kimse
    // başkalarının tarayıcısına rastgele bir internet adresi açtıramaz.
    public static class StorageUrls
    {
        private static readonly string? SupabaseUrl = Environment.GetEnvironmentVariable("SUPABASE_URL")?.TrimEnd('/');

        public static bool IsOurs(string? url)
        {
            if (string.IsNullOrWhiteSpace(url) || url.Length > 1000) return false;
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return false;
            if (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp) return false;

            if (!string.IsNullOrEmpty(SupabaseUrl))
                return url.StartsWith(SupabaseUrl + "/storage/v1/object/public/", StringComparison.OrdinalIgnoreCase)
                    && uri.Scheme == Uri.UriSchemeHttps;

            // Supabase ayarlı değilse (yerel geliştirme) dosyalar sunucunun /uploads klasöründedir
            return uri.AbsolutePath.StartsWith("/uploads/", StringComparison.Ordinal);
        }

        public static string CleanFileName(string? name)
        {
            var n = Path.GetFileName((name ?? "").Trim());
            if (n.Length == 0) n = "dosya";
            return n.Length > 200 ? n[..200] : n;
        }
    }
}
