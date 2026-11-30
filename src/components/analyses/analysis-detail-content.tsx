import Image from "next/image";
import { AnalysisStatusBadge, GradeLabel } from "@/components/analyses/analysis-labels";
import { ExplanationViewer } from "@/components/analyses/explanation-viewer";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { formatProbability, modelConfidence } from "@/lib/analyses/results";
import { GRADES, type AnalysisDetail } from "@/lib/analyses/types";

const stateTitles = { pending: "Sample pending state", failed: "Sample failed state", unavailable: "Detailed output unavailable" };
const timestampFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC", hour12: false });

function AssetPlaceholder({ explanation = false }: { explanation?: boolean }) {
  return <div className="flex min-h-64 flex-col items-center justify-center rounded-lg border border-dashed border-input-border bg-background p-6 text-center"><Icon name={explanation ? "layers" : "eye"} className="mb-4 size-6 text-muted" /><h3 className="text-sm font-medium">{explanation ? "No explanation asset available" : "Original image unavailable"}</h3><p className="mt-2 max-w-xs text-xs leading-6 text-muted">{explanation ? "No verified model explanation or Grad-CAM asset is supplied. No heatmap has been fabricated." : "This fictional record has no retinal image attached. Your locally selected image is not used in this sample."}</p></div>;
}

export function AnalysisDetailContent({ detail }: { detail: AnalysisDetail }) {
  const { record } = detail;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title={record.id} description="Fictional output for exploring the interface; no model has run." action={<Badge tone="teal">Demo result</Badge>} />
        <dl className="grid gap-6 border-t border-border p-5 sm:grid-cols-2 sm:p-6 xl:grid-cols-3">
          <div className="min-w-0"><dt className="text-xs text-muted">Subject reference</dt><dd className="mt-2 wrap-anywhere font-mono text-sm">{record.subjectRef}</dd></div>
          <div><dt className="text-xs text-muted">Sample timestamp (UTC)</dt><dd className="mt-2 text-sm"><time dateTime={detail.timestamp}>{timestampFormat.format(new Date(detail.timestamp))} UTC</time></dd></div>
          <div><dt className="text-xs text-muted">Example status</dt><dd className="mt-2"><AnalysisStatusBadge status={record.status} /></dd></div>
          <div className="min-w-0"><dt className="text-xs text-muted">Model version</dt><dd className="mt-2 wrap-anywhere text-sm">{detail.modelVersion ?? "Not connected"}</dd></div>
          <div className="min-w-0"><dt className="text-xs text-muted">Demo fixture version</dt><dd className="mt-2 wrap-anywhere font-mono text-sm">{detail.fixtureVersion}</dd></div>
          {detail.state === "unavailable" && record.grade !== null && <div><dt className="text-xs text-muted">Historical example grade</dt><dd className="mt-2"><GradeLabel grade={record.grade} /></dd></div>}
        </dl>
      </Card>

      {detail.state !== "completed" && <Card className="p-5 sm:p-6"><div className="flex items-center gap-3"><Icon name="info" className={detail.state === "failed" ? "text-danger" : "text-accent"} /><h2 className="font-semibold">{stateTitles[detail.state]}</h2></div><p className="mt-3 max-w-2xl text-sm leading-7 text-muted">{detail.message}</p></Card>}

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Original image" description="The image associated with this demo record." />
          <div className="border-t border-border p-5 sm:p-6">{detail.originalImage ? <Image src={detail.originalImage.src} alt={detail.originalImage.alt} width={detail.originalImage.width} height={detail.originalImage.height} unoptimized className="max-h-96 w-full rounded-lg object-contain" /> : <AssetPlaceholder />}</div>
        </Card>

        <Card>
          <CardHeader title="Grade and class probabilities" description="Five fictional classes, ordered Grade 0 through Grade 4." />
          <div className="border-t border-border p-5 sm:p-6">
            {detail.state === "completed" ? <>
              <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs text-muted">Demo grade</p><p className="mt-2 text-3xl font-semibold tracking-tight">Grade {record.grade}</p></div><Badge>Fictional probabilities</Badge></div>
              <dl className="space-y-4">{GRADES.map((grade) => <div key={grade}><div className="mb-2 flex justify-between text-sm"><dt className={grade === record.grade ? "font-semibold text-accent" : "text-muted"}>Grade {grade}</dt><dd className="tabular-nums">{formatProbability(detail.probabilities[grade])}</dd></div><div aria-hidden="true" className="h-2 rounded-full bg-accent-soft"><div className="h-full rounded-full bg-accent" style={{ width: formatProbability(detail.probabilities[grade]) }} /></div></div>)}</dl>
              <p className="mt-5 text-xs text-muted">Total probability: 100%</p>
              <div className="mt-6 border-t border-border pt-5"><h3 className="text-sm font-medium">Model confidence <span className="tabular-nums">{formatProbability(modelConfidence(detail.probabilities))}</span> <span className="text-xs font-normal text-muted">(demo)</span></h3><p className="mt-2 text-xs leading-6 text-muted">Confidence is the highest probability among the five classes. This demo value is fictional, not a measure of correctness or clinical certainty.</p></div>
            </> : <div className="flex min-h-64 flex-col justify-center"><h3 className="text-sm font-medium">Probabilities and confidence unavailable</h3><p className="mt-2 text-sm leading-7 text-muted">This {detail.state} layout has no completed probability output. No confidence value is inferred from its status.</p></div>}
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title="Explanation" description="An aligned explanation can be reviewed when a verified asset exists." />
          <div className="border-t border-border p-5 sm:p-6">{detail.state === "completed" && detail.originalImage && detail.explanation ? <div className="mx-auto max-w-2xl"><ExplanationViewer key={record.id} original={detail.originalImage} explanation={detail.explanation} /></div> : <AssetPlaceholder explanation />}</div>
        </Card>
      </div>
    </div>
  );
}
