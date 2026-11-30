import { Suspense } from "react";
import { requireUser } from "@/server/auth/access";
import { AccountDetail } from "@/components/account/records";
import { PageHeader } from "@/components/page-content";
import { notFound } from "next/navigation";
import { createAnalysisService } from "@/server/services/analyses";
import { idSchema } from "@/server/validation/models";
async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  let record;
  try { record = await createAnalysisService().findById(user.id, id); }
  catch { console.error("analysis_page_unavailable"); throw new Error("Your analysis record is temporarily unavailable. Try again later."); }
  if (!record) notFound();
  return <div className="space-y-8"><PageHeader title="Analysis record" description="Saved account record. Model not connected." /><AccountDetail key={id} id={id} /></div>;
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { return <Suspense fallback={<p role="status">Checking your session…</p>}><Detail params={params} /></Suspense>; }
