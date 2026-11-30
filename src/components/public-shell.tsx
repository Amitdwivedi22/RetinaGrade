import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import { ButtonLink } from "@/components/ui/button";

const footerLink = "inline-flex min-h-11 items-center rounded-md text-sm text-muted transition-colors hover:text-accent";

export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main-content" className="fixed left-4 top-4 z-50 -translate-y-24 rounded-lg bg-accent px-4 py-3 text-sm font-medium text-white focus:translate-y-0">Skip to content</a>
      <header className="border-b border-border bg-background">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-x-3 gap-y-3 px-5 pb-3 pt-5 min-[375px]:grid-cols-[1fr_auto] sm:px-8 lg:grid-cols-[1fr_auto_1fr] lg:gap-x-10 lg:py-5">
          <Brand compact />
          <nav aria-label="Account navigation" className="justify-self-start min-[375px]:justify-self-end lg:col-start-3 lg:row-start-1">
            <div className="flex items-center gap-3 sm:gap-5">
              <Link href="/login" aria-describedby="account-availability" className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-foreground transition-colors hover:text-accent">Sign in</Link>
              <ButtonLink href="/register" size="sm" className="min-h-11" aria-describedby="account-availability">Create account</ButtonLink>
            </div>
          </nav>
          <div className="col-span-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 min-[375px]:col-span-2 lg:col-span-1 lg:col-start-2 lg:row-start-1">
            <nav aria-label="Public navigation" className="flex items-center gap-5 sm:gap-8">
              <Link href="/#how-it-works" className={footerLink}>How it works</Link>
              <Link href="/#features" className={footerLink}>Features</Link>
            </nav>
            <p id="account-availability" className="text-[10px] text-muted lg:sr-only">Sign in for your account workspace</p>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">{children}</main>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto max-w-7xl px-5 pb-6 pt-12 sm:px-8 sm:pt-16">
          <div className="grid gap-10 pb-10 sm:grid-cols-[1.5fr_1fr_1fr] sm:gap-8">
            <div>
              <Brand />
              <p className="mt-4 max-w-xs text-sm leading-6 text-muted">A thoughtful approach to retinal screening research.</p>
              <p className="mt-4 text-xs font-medium text-accent">Research prototype · AI integration planned</p>
            </div>
            <nav aria-label="Explore RetinaGrade">
              <h2 className="mb-2 text-xs font-semibold tracking-wide">EXPLORE</h2>
              <ul>
                <li><Link href="/#how-it-works" className={footerLink}>How it works</Link></li>
                <li><Link href="/#features" className={footerLink}>Planned features</Link></li>
                <li><Link href="/demo/model-information" className={footerLink}>Model information</Link></li>
              </ul>
            </nav>
            <nav aria-label="Workspace and accounts">
              <h2 className="mb-2 text-xs font-semibold tracking-wide">WORKSPACE</h2>
              <ul>
                <li><Link href="/demo/dashboard" className={footerLink}>Explore the prototype</Link></li>
                <li><Link href="/login" className={footerLink}>Sign in</Link></li>
                <li><Link href="/register" className={footerLink}>Create account</Link></li>
                <li><span className="text-xs leading-5 text-muted">Sign in for your account workspace</span></li>
              </ul>
            </nav>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 border-t border-border pt-6 text-xs leading-5 text-muted">
            <p>RetinaGrade · Retinal screening research</p>
            <p className="max-w-md">For research use only. Not intended for clinical diagnosis or treatment decisions.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
