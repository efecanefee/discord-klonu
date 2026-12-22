using System.Net.Http.Headers;

namespace DiscordClone.Api.Services
{
    // Yüklenen dosyayı Supabase Storage'a (yapılandırılmışsa) ya da yerel diske yazar,
    // herkese açık URL'ini döner. Sohbet dosyaları ve sunucu emojileri aynı yolu kullanır.
    // Kalıcı depolama (Supabase) dosyayı kabul etmediğinde fırlatılır. Eskiden bu durumda
    // dosya sessizce Render'ın geçici diskine yazılıyordu: gönderen "yüklendi" görüyor ama
    // bağlantı kırık açılıyor ve dosya yeniden başlatmada siliniyordu.
    public class FileStorageException : Exception
    {
        public int StatusCode { get; }
        public FileStorageException(string message, int statusCode) : base(message) { StatusCode = statusCode; }
    }

    public interface IFileStorageService
    {
        Task<string> SaveAsync(IFormFile file, string uniqueName, HttpRequest request);
    }

    public class FileStorageService : IFileStorageService
    {
        private readonly IWebHostEnvironment _env;
        private readonly IHttpClientFactory _httpClientFactory;

        private static readonly string? SupabaseUrl = Environment.GetEnvironmentVariable("SUPABASE_URL")?.TrimEnd('/');
        private static readonly string? SupabaseKey = Environment.GetEnvironmentVariable("SUPABASE_SERVICE_ROLE_KEY");
        private static readonly string SupabaseBucket = Environment.GetEnvironmentVariable("SUPABASE_BUCKET") ?? "chat-uploads";

        public FileStorageService(IWebHostEnvironment env, IHttpClientFactory httpClientFactory)
        {
            _env = env;
            _httpClientFactory = httpClientFactory;
        }

        public async Task<string> SaveAsync(IFormFile file, string uniqueName, HttpRequest request)
        {
            // Supabase yapılandırılmışsa oraya (kalıcı) yükle; başarısızsa hata ver
            if (!string.IsNullOrEmpty(SupabaseUrl) && !string.IsNullOrEmpty(SupabaseKey))
                return await UploadToSupabase(file, uniqueName);

            // Local disk (yalnızca Supabase ayarlanmamışsa, ör. yerel geliştirme)
            var uploadsDir = Path.Combine(_env.ContentRootPath, "wwwroot", "uploads");
            Directory.CreateDirectory(uploadsDir);
            var filePath = Path.Combine(uploadsDir, uniqueName);

            using (var stream = new FileStream(filePath, FileMode.Create))
            {
                await file.CopyToAsync(stream);
            }

            return $"{request.Scheme}://{request.Host}/uploads/{uniqueName}";
        }

        // Supabase Storage REST API'sine service_role anahtarıyla yükler, public URL döner
        private async Task<string> UploadToSupabase(IFormFile file, string uniqueName)
        {
            try
            {
                var client = _httpClientFactory.CreateClient();
                var uploadUrl = $"{SupabaseUrl}/storage/v1/object/{SupabaseBucket}/{uniqueName}";

                using var content = new StreamContent(file.OpenReadStream());
                content.Headers.ContentType = new MediaTypeHeaderValue(
                    string.IsNullOrEmpty(file.ContentType) ? "application/octet-stream" : file.ContentType);

                using var request = new HttpRequestMessage(HttpMethod.Post, uploadUrl) { Content = content };
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", SupabaseKey);
                request.Headers.TryAddWithoutValidation("apikey", SupabaseKey);
                request.Headers.TryAddWithoutValidation("x-upsert", "true");
                request.Headers.CacheControl = new CacheControlHeaderValue { MaxAge = TimeSpan.FromSeconds(3600) };

                var response = await client.SendAsync(request);
                if (!response.IsSuccessStatusCode)
                {
                    var err = await response.Content.ReadAsStringAsync();
                    Console.WriteLine($"[Upload] Supabase yükleme başarısız ({(int)response.StatusCode}): {err}");
                    var tooLarge = (int)response.StatusCode == 413
                        || err.Contains("maximum allowed size", StringComparison.OrdinalIgnoreCase)
                        || err.Contains("too large", StringComparison.OrdinalIgnoreCase);
                    throw tooLarge
                        ? new FileStorageException("Dosya depolama sınırını aşıyor, daha küçük bir dosya dene.", 413)
                        : new FileStorageException("Dosya depolamaya yüklenemedi, biraz sonra tekrar dene.", 502);
                }

                // Public bucket için genel erişim URL'i
                return $"{SupabaseUrl}/storage/v1/object/public/{SupabaseBucket}/{uniqueName}";
            }
            catch (FileStorageException) { throw; }
            catch (Exception ex)
            {
                Console.WriteLine($"[Upload] Supabase yükleme hatası: {ex.Message}");
                throw new FileStorageException("Dosya depolamaya yüklenemedi, biraz sonra tekrar dene.", 502);
            }
        }
    }
}
