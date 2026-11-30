"use client";

import { useEffect, useId, useRef, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { beginModalSession } from "@/lib/ui/modal-session";

export type ConfirmationDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
};

export function ConfirmationDialog({ open, title, description, confirmLabel, onConfirm, onCancel, returnFocusRef }: ConfirmationDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open || !dialog.current) return;
    return beginModalSession(dialog.current, cancel.current, () => returnFocusRef?.current ?? null);
  }, [open, returnFocusRef]);

  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
      onCancel={(event) => { event.preventDefault(); dialog.current?.close(); onCancel(); }}
      className="confirmation-dialog fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-border bg-surface p-6 text-foreground shadow-xl">
      <h2 id={`${id}-title`} className="break-words text-xl font-semibold tracking-tight">{title}</h2>
      <p id={`${id}-description`} className="mt-3 break-words text-sm leading-7 text-muted">{description}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button ref={cancel} variant="secondary" onClick={() => { dialog.current?.close(); onCancel(); }}>Cancel</Button>
        <Button onClick={() => { dialog.current?.close(); onConfirm(); }}>{confirmLabel}</Button>
      </div>
    </dialog>
  );
}
