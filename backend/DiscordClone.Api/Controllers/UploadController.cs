using DiscordClone.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace DiscordClone.Api.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class UploadController : ControllerBase
    {
        private readonly IFileStorageService _storage;
        private static readonly string[] AllowedExtensions = { ".jpg", ".jpeg", ".png", ".gif", ".webp", ".mp4", ".webm", ".pdf", ".zip", ".txt", ".mp3", ".ogg" };
        public const long MaxFileSize = 25 * 1024 * 1024; // 25MB

        public UploadController(IFileStorageService storage)
        {
            _storage = storage;
        }

        [HttpPost]
        // Form alanları ve multipart sınırları için dosya sınırının biraz üstü
        [RequestSizeLimit(MaxFileSize + 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = MaxFileSize + 1024 * 1024)]
        public async Task<IActionResult> Upload(IFormFile file)
        {
            if (file == null || file.Length == 0)
                return BadRequest("Dosya seçilmedi.");

            if (file.Length > MaxFileSize)
                return BadRequest("Dosya boyutu 25MB'ı geçemez.");

            var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
            if (!AllowedExtensions.Contains(ext))
                return BadRequest($"Bu dosya türü desteklenmiyor: {ext}");

            var uniqueName = $"{Guid.NewGuid():N}{ext}";
            try
            {
                var url = await _storage.SaveAsync(file, uniqueName, Request);
                return Ok(new { url, fileName = file.FileName });
            }
            catch (FileStorageException ex)
            {
                return StatusCode(ex.StatusCode, ex.Message);
            }
        }
    }
}
