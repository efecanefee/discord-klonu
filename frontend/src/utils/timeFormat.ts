// Saat biçimi (Ayarlar > Sohbet > Saat biçimi). SettingsProvider değeri
// buraya yazar; mesaj listeleri her çizimde güncel tercihi okur.
let use24h = true;

export function setClock24h(value: boolean) {
    use24h = value;
}

const opts = (): Intl.DateTimeFormatOptions => ({ hour: '2-digit', minute: '2-digit', hour12: !use24h });

/** "14:05" ya da "ÖS 02:05" */
export function formatClock(ts: number | string | Date): string {
    return new Date(ts).toLocaleTimeString('tr-TR', opts());
}

/** "27 Ara 14:05" */
export function formatDayClock(ts: number | string | Date): string {
    return new Date(ts).toLocaleString('tr-TR', { day: '2-digit', month: 'short', ...opts() });
}
