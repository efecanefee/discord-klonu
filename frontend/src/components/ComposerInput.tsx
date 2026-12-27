import React, { forwardRef, useCallback, useLayoutEffect, useRef } from 'react';
import { useSettings } from '../contexts/SettingsContext';

type ComposerInputProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'rows'> & {
  value: string;
  /** En fazla kaç satıra kadar büyüsün (sonra kayar) */
  maxRows?: number;
};

/**
 * Mesaj yazma kutusu. Tek satır başlar, yazdıkça büyür.
 * Ayarlar > Sohbet > "Enter ile gönder":
 *  açık  → Enter gönderir, Shift+Enter alt satır
 *  kapalı → Enter alt satır, Ctrl/Cmd+Enter gönderir
 * Önce dışarıdan gelen onKeyDown çalışır; o Enter'ı kullandıysa (ör. @bahsetme
 * listesinden seçim) gönderilmez.
 */
const ComposerInput = forwardRef<HTMLTextAreaElement, ComposerInputProps>(
  ({ onKeyDown, value, maxRows = 6, className, style, ...rest }, ref) => {
    const { settings } = useSettings();
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

    const setRefs = useCallback((el: HTMLTextAreaElement | null) => {
      innerRef.current = el;
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
    }, [ref]);

    // Yüksekliği içeriğe göre ayarla
    useLayoutEffect(() => {
      const el = innerRef.current;
      if (!el) return;
      el.style.height = 'auto';
      const line = parseFloat(getComputedStyle(el).lineHeight) || 22;
      const pad = el.offsetHeight - el.clientHeight + parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).paddingBottom);
      const max = line * maxRows + pad;
      el.style.height = `${Math.min(el.scrollHeight + (el.offsetHeight - el.clientHeight), max)}px`;
      el.style.overflowY = el.scrollHeight + (el.offsetHeight - el.clientHeight) > max ? 'auto' : 'hidden';
    }, [value, maxRows]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      onKeyDown?.(e);
      if (e.defaultPrevented || e.key !== 'Enter' || e.nativeEvent.isComposing) return;
      const send = settings.enterToSend ? !e.shiftKey : (e.ctrlKey || e.metaKey);
      if (send) {
        e.preventDefault();
        e.currentTarget.form?.requestSubmit();
      }
    };

    return (
      <textarea
        ref={setRefs}
        rows={1}
        value={value}
        onKeyDown={handleKeyDown}
        className={`resize-none leading-snug ${className ?? ''}`}
        style={{ overflowY: 'hidden', ...style }}
        {...rest}
      />
    );
  }
);
ComposerInput.displayName = 'ComposerInput';

export default ComposerInput;
