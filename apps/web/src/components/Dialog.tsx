import { X } from 'lucide-react';
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  title: string;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  footer: ReactNode;
}

/**
 * A centred modal with a form (design: "Delete monitor?"). Same keyboard behaviour as the
 * Drawer: focus moves in, Tab stays inside, Escape closes, focus returns to the opener.
 */
export function Dialog({ title, onClose, onSubmit, children, footer }: DialogProps) {
  const titleId = useId();
  const panel = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
    return () => opener?.focus();
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  return (
    <>
      <div
        className="scrim"
        style={{ position: 'fixed', zIndex: 20 }}
        aria-hidden="true"
        onClick={onClose}
      />
      <form
        ref={panel}
        className="dialog"
        style={{
          position: 'fixed',
          zIndex: 21,
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: 'min(480px, calc(100vw - 32px))',
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onSubmit={onSubmit}
        noValidate
      >
        <div className="dhead">
          <h2 className="h2" id={titleId}>
            {title}
          </h2>
          <button className="ibtn" type="button" aria-label="Close" onClick={onClose}>
            <X className="ic" aria-hidden="true" />
          </button>
        </div>
        <div className="dbody">{children}</div>
        <div className="dfoot">{footer}</div>
      </form>
    </>
  );
}
