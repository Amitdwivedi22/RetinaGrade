import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import { RetinalIllustration } from "@/components/retinal-illustration";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main-content" className="fixed left-4 top-4 z-50 -translate-y-24 rounded-lg bg-accent px-4 py-3 text-sm font-medium text-white focus:translate-y-0">Skip to content</a>
      <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-8">
        <Brand compact />
        <Link href="/" className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-muted underline-offset-4 transition-colors hover:text-accent hover:underline">Back to home</Link>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto grid w-full max-w-7xl flex-1 items-center gap-10 px-5 py-6 outline-none sm:px-8 sm:py-10 lg:grid-cols-2 lg:gap-12">
        <section className="mx-auto w-full max-w-md lg:col-start-2 lg:row-start-1">{children}</section>
        <aside aria-labelledby="auth-research-title" className="hidden h-full flex-col justify-center rounded-2xl border border-accent/15 bg-accent-soft px-8 py-10 lg:col-start-1 lg:row-start-1 lg:flex xl:px-12">
          <p className="text-[10px] font-semibold tracking-[0.18em] text-accent">A MORE CONSIDERED PERSPECTIVE</p>
          <h2 id="auth-research-title" className="mt-4 max-w-sm text-3xl font-semibold leading-tight tracking-tight text-accent">A focused space for retinal screening research.</h2>
          <p className="mt-4 max-w-sm text-sm leading-7 text-accent">Explore a planned workflow for severity grading and visual explanations, with research context kept in view.</p>
          <div className="mx-auto mt-8 w-full max-w-xs"><RetinalIllustration /></div>
          <p className="mt-6 text-xs leading-6 text-accent">Research prototype. AI screening is not connected. Accounts and the public demo are separate.</p>
        </aside>
      </main>
      <footer className="mx-auto flex w-full max-w-7xl flex-wrap justify-between gap-2 px-5 py-6 text-xs leading-5 text-muted sm:px-8">
        <p>RetinaGrade · Research prototype</p>
        <p>For research use only. Not for clinical diagnosis.</p>
      </footer>
    </div>
  );
}
