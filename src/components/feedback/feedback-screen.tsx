import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import { ResearchConfirmationNotice } from "@/components/analyses/analysis-labels";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";

export function FeedbackContent({ title, description, code = "RETINAGRADE", actions, alert = false }: {
  title: string; description: string; code?: string; actions?: ReactNode; alert?: boolean;
}) {
  return (
    <Card className="min-w-0 space-y-6 p-6 sm:p-8">
      <div role={alert ? "alert" : undefined} className="min-w-0">
        <Icon name="compass" className="mb-5 size-7 text-accent" />
        <p className="text-[10px] font-semibold tracking-[0.18em] text-accent">{code}</p>
        <h1 className="mt-3 break-words text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 max-w-xl break-words text-sm leading-7 text-muted">{description}</p>
      </div>
      <div className="flex flex-wrap gap-3">{actions ?? <><ButtonLink href="/dashboard">Back to dashboard</ButtonLink><ButtonLink href="/" variant="secondary">Back to home</ButtonLink></>}</div>
      <ResearchConfirmationNotice />
    </Card>
  );
}

export function FeedbackFrame({ children, nativeNavigation = false }: { children: ReactNode; nativeNavigation?: boolean }) {
  return <div className="flex min-h-dvh flex-col"><a href="#main-content" className="fixed left-4 top-4 z-50 -translate-y-24 rounded-lg bg-accent px-4 py-3 text-sm font-medium text-white focus:translate-y-0">Skip to content</a><header className="mx-auto w-full max-w-7xl px-5 py-6 sm:px-8"><Brand nativeNavigation={nativeNavigation} /></header><main id="main-content" tabIndex={-1} className="page-enter mx-auto w-full max-w-2xl flex-1 px-5 py-10 outline-none sm:px-8 sm:py-16">{children}</main><footer className="px-5 py-6 text-center text-xs text-muted">RetinaGrade · Research prototype</footer></div>;
}
