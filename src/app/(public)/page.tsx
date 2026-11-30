import type { Metadata } from "next";
import { RetinalIllustration } from "@/components/retinal-illustration";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon, type IconName } from "@/components/ui/icon";

export const metadata: Metadata = {
  title: { absolute: "RetinaGrade — Retinal screening research" },
  description: "Explore a retinal screening research prototype. AI-assisted severity grading and visual explanations are planned; image analysis is not connected yet.",
};

const steps: { number: string; title: string; description: string; icon: IconName }[] = [
  { number: "01", title: "Upload", description: "Provide a retinal image in a focused research workspace. Image upload is planned.", icon: "upload" },
  { number: "02", title: "Analyze", description: "Explore AI-assisted severity grading once a research model is connected.", icon: "scan" },
  { number: "03", title: "Review", description: "Review the planned severity grade alongside visual explanations and model limitations.", icon: "eye" },
];

const features: { title: string; description: string; icon: IconName; label: string }[] = [
  { title: "Severity, with context", description: "Planned AI-assisted severity grading will help organize retinal image research, with model context and limitations kept in view.", icon: "layers", label: "Planned capability" },
  { title: "More than a grade", description: "Planned visual explanations will highlight image regions associated with a model output, supporting closer review rather than clinical conclusions.", icon: "eye", label: "Planned capability" },
  { title: "Privacy, considered early", description: "Images can be previewed locally without being sent or saved. Data-handling controls and policies will need to be defined before backend upload or processing is connected.", icon: "shield", label: "Research principle" },
];

export default function LandingPage() {
  return (
    <div>
      <section aria-labelledby="hero-title" className="mx-auto grid max-w-7xl items-center gap-12 px-5 pb-16 pt-12 sm:px-8 sm:pb-20 sm:pt-16 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:pb-24 lg:pt-20">
        <div className="landing-enter">
          <Badge tone="teal"><span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />Research prototype</Badge>
          <h1 id="hero-title" className="mt-6 max-w-2xl text-[clamp(2.5rem,5vw,4.25rem)] font-semibold leading-[1.08] tracking-[-0.05em]">
            A clearer view of <span className="text-accent">retinal screening</span> research.
          </h1>
          <p className="mt-6 max-w-lg text-base leading-7 text-muted sm:text-lg sm:leading-8">From retinal images to a more informed review. RetinaGrade is exploring a focused workflow for AI-assisted severity grading and visual explanations.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href="/demo/dashboard">Explore the prototype<Icon name="arrow-right" /></ButtonLink>
            <ButtonLink href="#how-it-works" variant="secondary">See how it works</ButtonLink>
          </div>
          <p className="mt-5 max-w-md text-xs leading-6 text-muted">AI screening is not connected yet. This research prototype does not analyze images or provide clinical diagnoses.</p>
        </div>
        <RetinalIllustration />
      </section>

      <div className="border-y border-border bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-5 sm:px-8">
          <p className="flex items-center gap-2.5 text-sm font-medium"><Icon name="compass" className="text-accent" />Designed for thoughtful research</p>
          <p className="text-xs leading-6 text-muted">A visual prototype today. A connected research workflow, planned.</p>
        </div>
      </div>

      <section id="how-it-works" aria-labelledby="workflow-title" className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-24">
        <div className="mb-9 flex flex-col justify-between gap-4 sm:mb-12 md:flex-row md:items-end">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.18em] text-accent">THE PLANNED WORKFLOW</p>
            <h2 id="workflow-title" className="mt-3 text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Three steps. One clear perspective.</h2>
          </div>
          <p className="max-w-xs text-sm leading-6 text-muted">A simple path from a retinal image to a considered review. These tools are not yet available.</p>
        </div>
        <ol className="grid gap-5 md:grid-cols-3">
          {steps.map(({ number, title, description, icon }) => (
            <li key={number}>
              <Card className="landing-card h-full p-6 sm:p-8">
                <div className="flex items-center justify-between">
                  <div className="flex size-11 items-center justify-center rounded-xl bg-accent-soft text-accent"><Icon name={icon} /></div>
                  <span className="font-mono text-xs text-muted" aria-hidden="true">{number}</span>
                </div>
                <h3 className="mt-8 text-xl font-semibold tracking-tight">{title}</h3>
                <p className="mt-3 text-sm leading-7 text-muted">{description}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section id="features" aria-labelledby="features-title" className="border-y border-border bg-surface">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-24">
          <div className="max-w-xl">
            <p className="text-[10px] font-semibold tracking-[0.18em] text-accent">BUILT WITH PURPOSE</p>
            <h2 id="features-title" className="mt-3 text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Clarity at every stage.</h2>
            <p className="mt-4 text-sm leading-7 text-muted">The direction for RetinaGrade: understandable outputs, room for interpretation, and careful consideration of research data.</p>
          </div>
          <div className="mt-10 grid gap-10 md:grid-cols-3 md:gap-8 lg:gap-14">
            {features.map(({ title, description, icon, label }) => (
              <article key={title} className="border-t border-border pt-6">
                <Icon name={icon} className="size-6 text-accent" />
                <p className="mt-6 text-[10px] font-semibold uppercase tracking-widest text-accent">{label}</p>
                <h3 className="mt-2 text-xl font-semibold tracking-tight">{title}</h3>
                <p className="mt-3 text-sm leading-7 text-muted">{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="prototype-title" className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-24">
        <div className="grid items-center gap-8 rounded-2xl border border-accent/15 bg-accent-soft p-7 sm:p-10 lg:grid-cols-[1fr_auto] lg:p-12">
          <div className="max-w-xl">
            <p className="text-[10px] font-semibold tracking-[0.18em] text-accent">A STARTING POINT FOR EXPLORATION</p>
            <h2 id="prototype-title" className="mt-3 text-3xl font-semibold tracking-tight">Get to know the workspace.</h2>
            <p className="mt-4 text-sm leading-7 text-accent">Explore the interface and planned workflow without an account. Images can be previewed locally; nothing is sent, saved, or analyzed.</p>
          </div>
          <div><ButtonLink href="/demo/dashboard">Explore the prototype<Icon name="arrow-right" /></ButtonLink></div>
        </div>
      </section>
    </div>
  );
}
