import { XIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MD, useMediaQuery } from "../hooks/useMediaQuery";
import { useT } from "../i18n";
import { IconButton } from "./IconButton";
import { isTvMode } from "../tv/tvMode";

const dialogs: HTMLElement[] = [];
function focusable(dialog: HTMLElement) {
  return [...dialog.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]')]
    .filter(element => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
}

/**
 * Layering (z-index) used across the app:
 * 10 sticky headers · 20 app chrome · 30 floating video · 40 sheet/drawer · 50 modal/menu · 60 toasts
 */
interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

export function Modal({ open, onClose, title, children }: Props) {
  const isMd = useMediaQuery(MD);
  const reduce = useReducedMotion();
  const t = useT();

  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!open || !panel) return;
    const previous = document.activeElement as HTMLElement | null;
    const tv = isTvMode();
    dialogs.push(panel);
    if (!tv) (panel.querySelector<HTMLElement>("[data-dialog-initial-focus]") ?? focusable(panel)[0] ?? panel).focus();
    const onKey = (event: KeyboardEvent) => {
      if (dialogs.at(-1) !== panel || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
      } else if (event.key === "Tab" && !tv) {
        const controls = focusable(panel);
        const first = controls[0] ?? panel;
        const last = controls.at(-1) ?? panel;
        const active = document.activeElement;
        if (!controls.includes(active as HTMLElement) || active === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      const top = dialogs.at(-1) === panel;
      dialogs.splice(dialogs.lastIndexOf(panel), 1);
      document.removeEventListener("keydown", onKey);
      if (!tv && top && previous?.isConnected && (!dialogs.length || dialogs.at(-1)?.contains(previous))) previous.focus();
    };
  }, [open]);

  const from = reduce ? { opacity: 0 } : isMd ? { opacity: 0, scale: 0.96, y: 8 } : { y: "100%" };

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
          <motion.div
            className="absolute inset-0 bg-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            ref={dialog}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            data-escape-closes
            initial={from}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={from}
            transition={{ type: "spring", stiffness: 420, damping: 38 }}
            className="island safe-bottom relative flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-b-none md:mx-4 md:max-w-md md:rounded-[20px]"
          >
            <div className="island-core min-h-0 flex-1 overscroll-contain overflow-y-auto p-4 md:p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
                <IconButton label={t.common.close} size="sm" onClick={onClose}>
                  <XIcon size={18} />
                </IconButton>
              </div>
              {children}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
