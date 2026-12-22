// Sohbet dosya yükleme sınırı. Sunucudaki UploadController.MaxFileSize ile aynı tutulmalı.
export const MAX_UPLOAD_MB = 25;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const MAX_UPLOAD_LABEL = `${MAX_UPLOAD_MB}MB`;
