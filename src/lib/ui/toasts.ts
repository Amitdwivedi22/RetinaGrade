export type Toast = { readonly id: number; readonly tone: "info" | "error"; readonly message: string };
export type ToastInput = Omit<Toast, "id">;

export function createToastStore() {
  const empty: readonly Toast[] = [];
  let items = empty;
  let nextId = 1;
  const listeners = new Set<() => void>();
  const publish = () => listeners.forEach((listener) => listener());
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => items,
    getServerSnapshot: () => empty,
    notify(input: ToastInput) {
      const existing = items.find((toast) => toast.tone === input.tone && toast.message === input.message);
      if (existing) return existing.id;
      const toast: Toast = { ...input, id: nextId++ };
      items = [...items, toast].slice(-3);
      publish();
      return toast.id;
    },
    dismiss(id: number) {
      if (!items.some((toast) => toast.id === id)) return;
      items = items.filter((toast) => toast.id !== id);
      publish();
    },
  };
}
