import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';

/**
 * Accessible dialog: closes on Escape / backdrop click, traps initial focus
 * and locks background scroll while open.
 */
export default function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  panelClassName = 'max-w-lg p-6',
  bodyClassName = '',
  headerExtra = null,
  fixedLayout = false,
  label,
}) {
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;

    const onKey = (event) => {
      if (event.key === 'Escape') onCloseRef.current?.();
    };
    document.addEventListener('keydown', onKey);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Only focus the dialog container on initial open if an element inside is not already focused
    if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
      panelRef.current.focus();
    }

    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="absolute inset-0 bg-ink-950/50 backdrop-blur-sm"
          />
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={label || title}
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={
              fixedLayout
                ? `relative flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-pop focus:outline-none ${panelClassName}`
                : `relative max-h-[calc(100vh-2rem)] w-full overflow-y-auto rounded-2xl bg-white shadow-pop focus:outline-none ${panelClassName}`
            }
          >
            {fixedLayout ? (
              <>
                <div className="relative shrink-0 border-b border-ink-100 bg-white px-6 py-4 pr-12">
                  {title && <h2 className="text-lg font-semibold text-ink-900">{title}</h2>}
                  {description && <p className="mt-0.5 text-sm text-ink-600">{description}</p>}
                  {headerExtra}
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close dialog"
                    className="absolute right-4 top-4 rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-50 hover:text-ink-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className={`min-h-0 flex-1 overflow-y-auto px-6 py-5 ${bodyClassName}`}>
                  {children}
                </div>

                {footer && (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-ink-100 bg-ink-50/50 px-6 py-4">
                    {footer}
                  </div>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dialog"
                  className="absolute right-4 top-4 rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-50 hover:text-ink-700"
                >
                  <X className="h-4 w-4" />
                </button>

                {title && <h2 className="pr-8 text-lg font-semibold text-ink-900">{title}</h2>}
                {description && <p className="mt-1 text-sm text-ink-600">{description}</p>}

                <div className={title || description ? 'mt-5' : ''}>{children}</div>

                {footer && <div className="mt-6 flex justify-end gap-3">{footer}</div>}
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
