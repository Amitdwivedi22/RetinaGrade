const locks = new WeakMap<HTMLElement, { count: number; previous: string }>();

export function lockBodyScroll(body: HTMLElement) {
  const lock = locks.get(body) ?? { count: 0, previous: body.style.overflow };
  lock.count++;
  locks.set(body, lock);
  body.style.overflow = "hidden";
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--lock.count === 0) { body.style.overflow = lock.previous; locks.delete(body); }
  };
}

export function beginModalSession(
  dialog: HTMLDialogElement,
  initialFocus: HTMLElement | null,
  returnFocus: () => HTMLElement | null,
) {
  const previous = dialog.ownerDocument.activeElement as HTMLElement | null;
  const unlock = lockBodyScroll(dialog.ownerDocument.body);
  try { dialog.showModal(); initialFocus?.focus(); } catch (error) { unlock(); throw error; }
  return () => {
    if (dialog.open) dialog.close();
    unlock();
    const preferred = returnFocus();
    const target = preferred?.isConnected && preferred.getClientRects().length ? preferred : previous;
    if (target?.isConnected && target.getClientRects().length) target.focus();
  };
}
