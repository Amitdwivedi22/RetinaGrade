import { Suspense, type ReactNode } from "react";
import { Brand } from "@/components/brand";
import { CurrentPage, MobileNavigation, Navigation } from "@/components/navigation";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { LogoutButton } from "@/components/auth/logout-button";
import type { AccountUser } from "@/lib/auth/schema";

export function ApplicationShell({ children, demo = false, user }: { children: ReactNode; demo?: boolean; user?: AccountUser }) {
  const basePath = demo ? "/demo" : "";
  return (
    <div className="min-h-dvh">
      <a href="#main-content" className="fixed left-4 top-4 z-50 -translate-y-24 rounded-lg bg-accent px-4 py-3 text-sm font-medium text-white focus:translate-y-0">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col overflow-y-auto border-r border-border bg-surface px-5 lg:flex" aria-label="Workspace sidebar">
        <div className="flex h-22 items-center px-2"><Brand workspace workspaceHref={`${basePath}/dashboard`} /></div>
        <div className="mt-8 px-2 text-[10px] font-semibold tracking-[0.16em] text-muted">WORKSPACE</div>
        <div className="mt-4"><Suspense><Navigation basePath={basePath} /></Suspense></div>
        <div className="mt-auto pb-6 pt-12">
          <div className="rounded-xl border border-border bg-background p-4">
            <div className="flex items-center gap-2 text-sm font-medium"><Icon name="compass" className="size-4 text-accent" />Research workspace</div>
            <p className="mt-2 text-xs leading-5 text-muted">A focused space for retinal screening research.</p>
          </div>
          <div className="mt-5 flex items-center gap-2 px-2 text-[11px] text-muted"><span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />RetinaGrade · Research edition</div>
        </div>
      </aside>
      <div className="flex min-h-dvh flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex min-h-20 items-center justify-between gap-3 border-b border-border bg-surface px-4 sm:px-8 lg:px-10">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <Suspense><MobileNavigation basePath={basePath} /></Suspense>
            <div className="lg:hidden"><Brand workspace compact workspaceHref={`${basePath}/dashboard`} /></div>
            <div className="hidden items-center gap-3 lg:flex"><span className="text-sm text-muted">{demo ? "Demo" : "Workspace"}</span><Icon name="chevron-right" className="size-3.5 text-muted" /><Suspense><CurrentPage basePath={basePath} /></Suspense></div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            {demo ? <Badge tone="teal">Demo data</Badge> : <><span className="hidden max-w-40 text-xs text-muted md:block">Signed in as {user?.displayName}</span><LogoutButton /></>}
            <Badge className="hidden xl:inline-flex"><Icon name="compass" className="size-3.5" />Research only</Badge>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-400 flex-1 px-5 py-8 outline-none sm:px-8 sm:py-10 lg:px-10 lg:py-12">{children}</main>
        <footer className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border py-5 text-[11px] leading-5 text-muted sm:mx-8 lg:mx-10"><p>RetinaGrade <span aria-hidden="true">/</span> Retinal screening research</p><p>For research use only</p></footer>
      </div>
    </div>
  );
}
