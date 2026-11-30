"use client";

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { createToastStore, type Toast } from "@/lib/ui/toasts";

const ToastContext = createContext<ReturnType<typeof createToastStore> | null>(null);

export function ToastViewport({ items, dismiss }: { items: readonly Toast[]; dismiss: (id: number) => void }) {
  return (
    <ol aria-label="Notifications" className="pointer-events-none fixed bottom-4 right-4 z-40 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm space-y-3 overflow-y-auto overscroll-contain">
      {items.map((toast) => (
        <li key={toast.id} className={`toast-enter pointer-events-auto flex items-start gap-2 rounded-xl border bg-surface p-3 shadow-lg ${toast.tone === "error" ? "border-danger/40" : "border-border"}`}>
          <p id={`toast-message-${toast.id}`} role={toast.tone === "error" ? "alert" : "status"} aria-atomic="true" className="min-w-0 flex-1 wrap-anywhere px-1 py-2 text-sm leading-6">{toast.message}</p>
          <Button variant="ghost" size="icon" aria-label="Dismiss notification" aria-describedby={`toast-message-${toast.id}`} onClick={(event) => {
            const button = event.currentTarget;
            if (button.ownerDocument.activeElement === button) {
              const item = button.closest("li");
              const target = item?.nextElementSibling?.querySelector<HTMLButtonElement>("button")
                ?? item?.previousElementSibling?.querySelector<HTMLButtonElement>("button")
                ?? button.ownerDocument.getElementById("main-content");
              target?.focus({ preventScroll: true });
            }
            dismiss(toast.id);
          }}><Icon name="close" /></Button>
        </li>
      ))}
    </ol>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createToastStore);
  const items = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  return <ToastContext.Provider value={store}>{children}<ToastViewport items={items} dismiss={store.dismiss} /></ToastContext.Provider>;
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("ToastProvider is required.");
  return context;
}
