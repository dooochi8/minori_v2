import { useEffect, useRef } from "react";

export function useModalDialog<Initial extends HTMLElement = HTMLButtonElement>() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const initialFocusRef = useRef<Initial>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    initialFocusRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);
  return { dialogRef, initialFocusRef };
}
