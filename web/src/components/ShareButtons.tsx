import { useEffect, useRef, useState } from 'react';
import { copyText, openWhatsApp } from '../lib/share';
import { useBi } from './ui';

/**
 * WhatsApp and Copy for an order or a load (2026-12-21). WhatsApp opens the chat of `phone` with
 * the text ready (WhatsApp's chooser when there is no phone); Copy puts the text on the clipboard.
 * `text` is worked out on the tap, so the buttons cost nothing until used.
 */
export function ShareButtons({ text, phone, to, testId }: { text: () => string; phone?: string; to?: string; testId?: string }) {
  const bi = useBi();
  const [copied, setCopied] = useState<'yes' | 'no' | ''>('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const has = !!(phone ?? '').replace(/\D/g, '');
  const copy = async () => {
    const ok = await copyText(text());
    setCopied(ok ? 'yes' : 'no');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(''), 2500);
  };
  return (
    <span className="share-btns" data-testid={testId}>
      <button
        type="button"
        className="btn small"
        data-share="whatsapp"
        title={has ? bi('Send on WhatsApp to ' + (to || phone), (to || phone) + ' ಅವರಿಗೆ ವಾಟ್ಸಾಪ್‌ನಲ್ಲಿ ಕಳುಹಿಸಿ') : bi('Share on WhatsApp (no phone saved)', 'ವಾಟ್ಸಾಪ್‌ನಲ್ಲಿ ಹಂಚಿ (ಫೋನ್ ಉಳಿಸಿಲ್ಲ)')}
        onClick={() => openWhatsApp(phone, text())}
      >
        💬 {bi('WhatsApp', 'ವಾಟ್ಸಾಪ್')}
      </button>
      <button type="button" className="btn small" data-share="copy" onClick={() => void copy()} aria-live="polite">
        {copied === 'yes' ? '✓ ' + bi('Copied', 'ನಕಲಾಯಿತು') : copied === 'no' ? bi('Could not copy', 'ನಕಲಿಸಲು ಆಗಲಿಲ್ಲ') : '📋 ' + bi('Copy', 'ನಕಲಿಸಿ')}
      </button>
    </span>
  );
}
