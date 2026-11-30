"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { lockBodyScroll } from "@/lib/ui/modal-session";

const navigation: { href: string; label: string; icon: IconName }[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/new-analysis", label: "New Analysis", icon: "plus" },
  { href: "/history", label: "History", icon: "history" },
  { href: "/model-information", label: "Model Information", icon: "layers" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

export function Navigation({
  onNavigate, label = "Main navigation", basePath = "",
}: { onNavigate?: () => void; label?: string; basePath?: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label}>
      <ul className="space-y-1.5">
        {navigation.map(({ href, label, icon }) => {
          const target = `${basePath}${href}`;
          const active = pathname === target || (href === "/history" && pathname.startsWith(`${basePath}/analyses/`));
          return (
            <li key={href}>
              <Link href={target} onClick={onNavigate} aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors duration-150 ${active ? "border-accent/10 bg-accent-soft font-medium text-accent" : "border-transparent text-muted hover:bg-background hover:text-foreground"}`}>
                <Icon name={icon} />{label}
                {active && <span className="ml-auto size-1.5 rounded-full bg-accent" aria-hidden="true" />}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function CurrentPage({ basePath = "" }: { basePath?: string }) {
  const pathname = usePathname();
  return <span className="text-sm font-medium">{pathname.startsWith(`${basePath}/analyses/`) ? "Analysis details" : navigation.find(({ href }) => `${basePath}${href}` === pathname)?.label ?? "Workspace"}</span>;
}

export function MobileNavigation({ basePath = "" }: { basePath?: string }) {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  function close() { dialog.current?.close(); }

  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (desktop.matches) dialog.current?.close(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  useEffect(() => {
    if (!open) return;
    return lockBodyScroll(document.body);
  }, [open]);

  return (
    <div className="lg:hidden">
      <Button ref={trigger} variant="ghost" size="icon" aria-label="Open navigation" aria-haspopup="dialog"
        aria-controls="mobile-navigation" aria-expanded={open}
        onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
        <Icon name="menu" />
      </Button>
      <dialog ref={dialog} id="mobile-navigation" aria-labelledby="mobile-navigation-title"
        className="mobile-navigation fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-80 max-w-[calc(100%-2rem)] overflow-y-auto overscroll-contain border-r border-border bg-surface p-6 text-foreground shadow-xl"
        onClose={() => { setOpen(false); if (trigger.current?.getClientRects().length) trigger.current.focus(); }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
        }}>
        <div className="mb-8 flex items-center justify-between">
          <h2 id="mobile-navigation-title" className="text-lg font-semibold tracking-tight">RetinaGrade</h2>
          <Button variant="ghost" size="icon" aria-label="Close navigation" onClick={close}><Icon name="close" /></Button>
        </div>
        <p className="mb-4 text-[10px] font-semibold tracking-[0.16em] text-muted">WORKSPACE</p>
        <Navigation onNavigate={close} label="Mobile navigation" basePath={basePath} />
        <p className="mt-8 border-t border-border pt-5 text-xs leading-5 text-muted">Retinal screening research workspace</p>
      </dialog>
    </div>
  );
}
