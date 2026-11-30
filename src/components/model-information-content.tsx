import { ResearchConfirmationNotice } from "@/components/analyses/analysis-labels";
import { PageHeader } from "@/components/page-content";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { SAMPLE_RESULT_HREF } from "@/lib/analyses/results";


export function ModelInformationContent({ demo = false }: { demo?: boolean }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Model Information" description="Connection status, research context, and model availability." />
      <ResearchConfirmationNotice />
      <Card>
        <CardHeader title="Model not connected" description="RetinaGrade is a retinal screening research prototype." action={<Badge>Unavailable</Badge>} />
        <div className="space-y-6 border-t border-border p-5 sm:p-6">
          <p className="max-w-2xl text-sm leading-7 text-muted">No model is running, and locally selected images are not uploaded, saved, or analyzed. Grades, probabilities, and statuses in sample results are fictional interface examples.</p>
          <dl className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
            {[["Model version", "Not connected"], ["Inference service", "Unavailable"], ["Evaluation results", "Not available"], ["Explanation assets", "Not available"], ["Clinical validation", "Not represented"], ["Demo fixture version", "demo-result-v1"]].map(([label, value]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="mt-2 break-words text-sm font-medium">{value}</dd></div>)}
          </dl>
        </div>
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-5 sm:p-6"><Icon name="layers" className="text-accent" /><h2 className="mt-4 text-lg font-semibold">Reading demo results</h2><p className="mt-3 text-sm leading-7 text-muted">The five numbered grades are illustrative, without a clinical interpretation. Demo confidence is the largest fictional class probability, not accuracy or a statement of clinical certainty.</p><ButtonLink href={SAMPLE_RESULT_HREF} variant="secondary" className="mt-5">View sample result<Icon name="arrow-right" /></ButtonLink></Card>
        <Card className="p-5 sm:p-6"><Icon name="info" className="text-accent" /><h2 className="mt-4 text-lg font-semibold">Documentation to come</h2><p className="mt-3 text-sm leading-7 text-muted">Model versions, evaluation methods, data provenance, and limitations will be documented when a model is connected. Verified explanation assets will be needed before displaying model explanations.</p><ButtonLink href={demo ? "/demo/new-analysis" : "/new-analysis"} variant="ghost" className="mt-5">Explore local image preview<Icon name="arrow-right" /></ButtonLink></Card>
      </div>
    </div>
  );
}
