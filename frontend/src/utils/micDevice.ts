import { useSyncExternalStore } from 'react';

// Mikrofon cihazi secimi ve "mikrofondan ses geliyor mu" takibi.
//
// Ayarlarda kayitli mikrofon artik yoksa (kulaklik takili degil, Bluetooth
// eslesmesi degisti, tarayici cihaz kimligini yeniledi) `deviceId: exact`
// istegi hata verir. Eskiden bu durumda mikrofon hic acilmiyordu ya da oda
// sessiz bir cihazla devam ediyordu; kisi kendini acik gorup kimseye sesini
// ulastiramiyordu. Burada varsayilan mikrofona dusulur ve kullanici uyarilir.

export interface MicAudioOptions {
    noiseSuppression: boolean;
}

export interface MicNotice {
    kind: 'fallback' | 'silent';
    id: number;
}

/** Hata, istenen cihazin bulunamadigi/acilamadigi anlamina mi geliyor? */
function isDeviceMissing(e: unknown): boolean {
    const name = (e as { name?: string } | null)?.name;
    return name === 'OverconstrainedError' || name === 'NotFoundError' || name === 'NotReadableError' || name === 'AbortError';
}

function audioConstraints(deviceId: string | undefined, opts: MicAudioOptions): MediaTrackConstraints {
    const ns = opts.noiseSuppression;
    return {
        ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
        noiseSuppression: { ideal: ns },
        echoCancellation: { ideal: ns },
        autoGainControl: { ideal: ns },
    };
}

/**
 * Secili mikrofonu ac; acilamazsa varsayilan mikrofonu dene.
 * Izin reddi (NotAllowedError) gibi cihazla ilgisi olmayan hatalar aynen firlatilir.
 */
export async function openMicWithFallback(deviceId: string | undefined, opts: MicAudioOptions): Promise<MediaStream> {
    try {
        return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(deviceId, opts), video: false });
    } catch (e) {
        if (!deviceId || deviceId === 'default' || !isDeviceMissing(e)) throw e;
        console.warn('[Mikrofon] Secili mikrofon acilamadi, varsayilana geciliyor:', e);
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(undefined, opts), video: false });
        notify('fallback');
        return stream;
    }
}

// ── Uyari ve aktif mikrofon deposu ─────────────────────────────────────────
// Sesli oturumlar acik ham mikrofon stream'ini buraya bildirir; uygulama
// genelindeki uyari bileseni (MicWarning) buradan okur.

let notice: MicNotice | null = null;
let activeMic: MediaStream | null = null;
let noticeSeq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

function subscribe(l: () => void) {
    listeners.add(l);
    return () => { listeners.delete(l); };
}

export function notify(kind: MicNotice['kind']) {
    notice = { kind, id: ++noticeSeq };
    emit();
}

export function dismissMicNotice() {
    notice = null;
    emit();
}

/** Odaya girerken / mikrofon degisince ham stream ile, cikarken null ile cagrilir. */
export function setActiveMic(stream: MediaStream | null) {
    if (activeMic === stream) return;
    activeMic = stream;
    if (!stream && notice?.kind === 'silent') notice = null;
    emit();
}

export function useMicNotice() {
    return useSyncExternalStore(subscribe, () => notice);
}

export function useActiveMic() {
    return useSyncExternalStore(subscribe, () => activeMic);
}
