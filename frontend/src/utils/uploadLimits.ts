// Sohbet dosya yükleme sınırı. Sunucudaki UploadController.MaxFileSize ile aynı tutulmalı.
export const MAX_UPLOAD_MB = 25;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const MAX_UPLOAD_LABEL = `${MAX_UPLOAD_MB}MB`;

// Yükleme hatasında sunucunun Türkçe açıklamasını göster (ör. depolama sınırı aşıldı);
// ağ hatası ya da anlaşılmayan yanıtta genel mesaja düş.
export function uploadErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message.trim() : '';
  if (!msg || msg.length > 200 || msg.startsWith('{') || msg.startsWith('<') || /fetch|network/i.test(msg)) return 'Dosya yüklenemedi.';
  return msg;
}
