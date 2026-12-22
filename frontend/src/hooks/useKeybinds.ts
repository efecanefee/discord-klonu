import { useEffect, useRef } from 'react';
import { getDesktopApp } from '../utils/desktop';

interface UseKeybindsOptions {
    /** Bas-konuş etkin mi (settings.pushToTalk) */
    pttEnabled: boolean;
    /** Bas-konuş tuşu (KeyboardEvent.code) */
    pttKey: string;
    /** Mikrofon aç/kapat kısayolu (KeyboardEvent.code) — pushToTalk'tan bağımsız çalışır */
    muteToggleKey?: string;
    onPTTDown: () => void;
    onPTTUp: () => void;
    onMuteToggle?: () => void;
}

// Bir yazı alanına odaklanılmışsa kısayolları yoksay
const isTypingTarget = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
};

/**
 * Global klavye kısayolları: bas-konuş (basılı tut) + mikrofon aç/kapat (tek basış).
 * NOT: Tarayıcıda sekme odakta değilken tuşlar yakalanamaz (web sınırı).
 * Masaüstü uygulamasında aynı tuşlar oyundayken de çalışır: uygulama penceresi
 * odakta değilken basılan tuşları sistem genelinde dinleyip buraya iletir.
 */
export function useKeybinds({ pttEnabled, pttKey, muteToggleKey, onPTTDown, onPTTUp, onMuteToggle }: UseKeybindsOptions) {
    // Callback'leri ref'te tut — listener'ı yeniden bağlamadan her zaman en güncelini çağır
    const cbRef = useRef({ onPTTDown, onPTTUp, onMuteToggle });
    cbRef.current = { onPTTDown, onPTTUp, onMuteToggle };

    // PTT tuşunun basılı olup olmadığını takip et (keydown tekrarını engelle)
    const pttHeld = useRef(false);
    // Masaüstü uygulamasının sistem geneli tuş dinleyicisi çalışıyor mu
    const globalHookActive = useRef(false);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (isTypingTarget(e.target)) return;

            // Mikrofon aç/kapat (tek basış)
            if (muteToggleKey && e.code === muteToggleKey && !e.repeat) {
                e.preventDefault();
                cbRef.current.onMuteToggle?.();
                return;
            }

            // Bas-konuş (basılı tut)
            if (pttEnabled && e.code === pttKey) {
                // Tekrar eden keydown'lar da odaktaki butonu tetiklemesin
                e.preventDefault();
                if (!pttHeld.current) {
                    pttHeld.current = true;
                    cbRef.current.onPTTDown();
                }
            }
        };

        const handleKeyUp = (e: KeyboardEvent) => {
            if (pttEnabled && e.code === pttKey) {
                // Odaktaki buton (az önce tıklanan mikrofon butonu gibi) Space/Enter
                // bırakılınca tıklanmış sayılıyordu: bas-konuş her bırakışta mikrofonu
                // susturup açıyordu. Yazı alanı dışında varsayılan davranışı engelle.
                if (!isTypingTarget(e.target)) e.preventDefault();
                if (pttHeld.current) {
                    pttHeld.current = false;
                    cbRef.current.onPTTUp();
                }
            }
        };

        // Sekme odağı kaybolursa PTT'yi bırak (tuş yukarı event'i kaçarsa mikrofon açık kalmasın).
        // Masaüstünde genel dinleyici çalışıyorsa bırakmayı o bildirir: tuş basılıyken
        // oyuna geçilse de konuşma kesilmesin.
        const handleBlur = () => {
            if (globalHookActive.current) return;
            if (pttHeld.current) {
                pttHeld.current = false;
                cbRef.current.onPTTUp();
            }
        };

        // Masaüstü uygulaması: pencere odakta değilken basılan tuşlar
        const desktop = getDesktopApp();
        let unsubscribe: (() => void) | undefined;
        if (desktop) {
            desktop.setShortcuts({ ptt: pttEnabled ? pttKey : '', mute: muteToggleKey || '' })
                .then((active) => { globalHookActive.current = !!active; })
                .catch(() => { globalHookActive.current = false; });
            unsubscribe = desktop.onShortcut((type) => {
                if (type === 'mute-toggle') {
                    cbRef.current.onMuteToggle?.();
                } else if (type === 'ptt-down') {
                    if (pttEnabled && !pttHeld.current) {
                        pttHeld.current = true;
                        cbRef.current.onPTTDown();
                    }
                } else if (type === 'ptt-up') {
                    if (pttHeld.current) {
                        pttHeld.current = false;
                        cbRef.current.onPTTUp();
                    }
                }
            });
        }

        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        window.addEventListener('blur', handleBlur);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
            window.removeEventListener('blur', handleBlur);
            unsubscribe?.();
            // Odadan çıkınca oyundayken mikrofon tuşu dinlenmesin
            desktop?.setShortcuts({}).catch(() => { /* uygulama kapanıyor */ });
            globalHookActive.current = false;
        };
    }, [pttEnabled, pttKey, muteToggleKey]);
}
