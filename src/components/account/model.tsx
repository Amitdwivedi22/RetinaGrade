"use client";
import { useId } from "react";
import { PageHeader } from "@/components/page-content";
import { ResearchConfirmationNotice } from "@/components/analyses/analysis-labels";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { ModelInformation } from "@/lib/account/types";
import { useAccountResource } from "./use-account-resource";
import { RequestFeedback } from "./request-feedback";

export function PredictionAvailability({ model, loading, error, retry }: { model: ModelInformation | null; loading: boolean; error: unknown; retry: () => void }) {
  const id = useId();
  return <div className="space-y-4">
    {error ? <RequestFeedback error={error} retry={retry} /> : loading ? <p role="status" className="text-sm text-muted">Loading model status…</p> : <p className="text-sm font-medium">{model?.message ?? "Model status unavailable"}</p>}
    <dl className="grid gap-4 text-sm sm:grid-cols-2"><div><dt className="text-muted">Grade</dt><dd className="mt-1">Unavailable</dd></div><div><dt className="text-muted">Confidence</dt><dd className="mt-1">Unavailable</dd></div><div><dt className="text-muted">Class probabilities</dt><dd className="mt-1">Unavailable</dd></div><div><dt className="text-muted">Heatmap</dt><dd className="mt-1">Unavailable</dd></div></dl>
    <p id={id} className="text-sm leading-6 text-muted">Prediction and heatmap actions require a connected, validated model. No inference runs or is queued in this version.</p>
    <div className="flex flex-wrap gap-3"><Button disabled aria-describedby={id}>Run prediction</Button><Button disabled variant="secondary" aria-describedby={id}>View heatmap</Button></div>
  </div>;
}

export function AccountModelInformation() {
  const resource = useAccountResource<{ model: ModelInformation }>("/api/model");
  return <div className="space-y-8"><PageHeader title="Model Information" description="Connection status, research context, and model availability." /><ResearchConfirmationNotice />
    <Card><CardHeader title="Model availability" description="RetinaGrade is a retinal screening research prototype." action={<Badge>Unavailable</Badge>} /><div className="space-y-6 border-t border-border p-5 sm:p-6">
      <PredictionAvailability model={resource.data?.model ?? null} loading={resource.loading} error={resource.error} retry={resource.retry} />
      <dl className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">{[["Model version", "Not connected"], ["Inference service", "Unavailable"], ["Evaluation results", "Not available"], ["Explanation assets", "Not available"], ["Clinical validation", "Not represented"]].map(([label, value]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="mt-2 text-sm font-medium">{value}</dd></div>)}</dl>
    </div></Card>
    <div className="grid gap-6 xl:grid-cols-2"><Card className="space-y-3 p-5 sm:p-6"><h2 className="text-lg font-semibold">Private records are available</h2><p className="text-sm leading-7 text-muted">Your account can save private images and analysis records. New records await a model and contain no predictions.</p><ButtonLink href="/new-analysis" variant="secondary">Save an image</ButtonLink></Card><Card className="space-y-3 p-5 sm:p-6"><h2 className="text-lg font-semibold">Model documentation to come</h2><p className="text-sm leading-7 text-muted">Model versions, evaluation methods, data provenance and limitations must be documented when a model is connected. Verified explanation assets are required before showing heatmaps.</p><ButtonLink href="/history" variant="ghost">View account history</ButtonLink></Card></div>
  </div>;
}
