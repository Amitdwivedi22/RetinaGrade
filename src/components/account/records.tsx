"use client";

import Image from "next/image";
import Form from "next/form";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { isAnalysisActive, isAnalysisRetryEligible, analysisFailureMessage, analysisStatusDescription } from "@/lib/account/analysis-policy";
import { accountRequest, isSessionExpired, requestAnalysisReport } from "@/lib/account/client";
import { ACCOUNT_STATUSES, ACCOUNT_STATUS_LABELS, type AccountHistoryQuery, type AnalysisPage, type AnalysisRecord, type ImageRecord, type ModelInformation, type RecordPage } from "@/lib/account/types";
import { accountHistoryHref, analysisListUrl, parseAccountHistoryQuery } from "@/lib/account/query";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { useToast } from "@/components/ui/toast-provider";
import { formatFileSize } from "@/lib/upload/config";
import { useAccountResource } from "./use-account-resource";
import { RequestFeedback } from "./request-feedback";
import { PredictionAvailability } from "./model";

export function PrivateImage({ image }: { image: ImageRecord }) {
  const [failed, setFailed] = useState(false);
  return failed ? <div className="space-y-3 rounded-lg bg-background p-6"><p role="status" className="text-sm text-muted">Image unavailable. Check your connection and try again.</p><Button variant="secondary" onClick={() => setFailed(false)}>Retry image</Button></div> : <Image unoptimized src={`/api/images/${image.id}/file`} width={image.width} height={image.height} alt="Saved research image; retinal content has not been verified" onError={() => { setFailed(true); void accountRequest("/api/auth/me").catch(() => {}); }} className="max-h-96 w-full rounded-lg bg-background object-contain" />;
}

export function RecordSummary({ item }: { item: AnalysisRecord }) {
  return <><Badge>{isAnalysisActive(item.status) ? "Recorded: " : ""}{ACCOUNT_STATUS_LABELS[item.status] ?? "Unavailable"}</Badge>
    <p className="mt-1 text-sm text-muted">{item.status === "COMPLETED" && item.grade !== null ? `Recorded grade: ${item.grade}` : "No prediction is available."}</p>
    <p className="text-sm text-muted">{analysisStatusDescription(item.status)}</p>
    {item.status === "FAILED" && <p className="text-sm text-danger">{analysisFailureMessage(item.failureCode)}</p>}
    {isAnalysisActive(item.status) && <p className="text-xs text-muted">Queued or processing records cannot be deleted.</p>}</>;
}

export function RetryAnalysisControl({ status }: { status: string }) {
  const id = useId();
  if (!isAnalysisRetryEligible(status)) return null;
  return <div className="space-y-2"><Button disabled variant="secondary" aria-describedby={id}>Retry analysis</Button>
    <p id={id} className="text-xs leading-6 text-muted">Model not configured. Retrying is unavailable until a functioning model and queue are connected. No inference has been queued.</p></div>;
}

export function RecordsList({ kind, revision = 0, onUseImage, onChanged, disabled = false, query }: { kind: "images" | "analyses"; revision?: number; onUseImage?: (image: ImageRecord) => void; onChanged?: () => void; disabled?: boolean; query?: AccountHistoryQuery }) {
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [mutationError, setMutationError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<ImageRecord | AnalysisRecord | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef(false);
  const toast = useToast();
  const url = kind === "analyses" && query ? analysisListUrl(query) : `/api/${kind}?page=${page}&pageSize=10`;
  const resource = useAccountResource<RecordPage<ImageRecord | AnalysisRecord> & Partial<Pick<AnalysisPage, "totalRecords" | "pageCount">>>(url, revision + reload);
  const { data: result, loading } = resource;
  // Synchronize a server-clamped image page before rendering its navigation.
  if (kind === "images" && result && result.page !== page) setPage(result.page);
  const error = resource.error || mutationError;
  const queryPage = query?.page;
  const queryQ = query?.q;
  const queryStatus = query?.status;
  const querySort = query?.sort;
  useEffect(() => {
    if (!result) return;
    if (queryPage !== undefined && queryQ !== undefined && queryStatus !== undefined && result.page !== queryPage) router.replace(accountHistoryHref({ q: queryQ, status: queryStatus, sort: querySort ?? "newest", page: result.page }), { scroll: false });
  }, [result, queryPage, queryQ, queryStatus, querySort, router]);
  useEffect(() => { if (!busy && !loading && pendingFocus.current) { pendingFocus.current = false; refresh.current?.focus(); } }, [busy, loading]);
  function retry() { setMutationError(null); resource.retry(); }
  async function remove(item: ImageRecord | AnalysisRecord) {
    setBusy(true); setMutationError(null);
    try {
      const response = await accountRequest<{ deletionPending?: boolean } | null>(`/api/${kind}/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      toast.notify({ tone: "info", message: response?.deletionPending ? "Image record removed. Private file cleanup is pending." : kind === "images" ? "Image deleted." : "Analysis record deleted. Its source image is retained." });
      setReload((value) => value + 1); onChanged?.();
    } catch (error) { setMutationError(error); }
    finally { pendingFocus.current = true; setBusy(false); }
  }
  return <section className="min-w-0 space-y-4" aria-label={kind === "images" ? "Saved images" : "Analysis records"} aria-busy={busy || loading}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{kind === "images" ? "Saved images" : "Analysis records"}</h2><Button ref={refresh} variant="secondary" disabled={busy || loading} onClick={retry}>Refresh {kind}</Button></div>
    {error ? <RequestFeedback error={error} retry={retry} retryLabel="Refresh records" /> : null}
    {loading ? <p role="status" className="text-sm text-muted">Loading {kind}…</p> : !resource.error && !isSessionExpired(mutationError) && result && <>
      {!result.items.length && <Card className="space-y-3 p-6"><p className="text-sm text-muted">{kind === "images" ? "No saved images yet." : result.totalRecords ? "No matching analyses. Try a different search or status." : "No analysis records yet. Save an image to create your first record."}</p>{kind === "analyses" && <ButtonLink href={result.totalRecords ? "/history" : "/new-analysis"} variant="secondary">{result.totalRecords ? "Clear filters" : "New analysis"}</ButtonLink>}</Card>}
      <ul className="space-y-3">{result.items.map((item) => {
        const image = "image" in item ? item.image : item;
        return <li key={item.id}><Card className="min-w-0 space-y-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 flex-1"><p className="break-all font-medium">{"subjectRef" in item ? item.subjectRef || "Unreferenced analysis" : item.filename}</p><p className="mt-1 break-all text-xs leading-6 text-muted">{item.id} · {new Date(item.createdAt).toLocaleString()}</p></div><div className="flex flex-wrap gap-2">
            {"image" in item ? <ButtonLink href={`/analyses/${item.id}`} variant="secondary">View record</ButtonLink> : onUseImage && <Button variant="secondary" disabled={busy || loading} onClick={() => onUseImage(item)}>Use saved image</Button>}
            <Button variant="ghost" aria-label={`Delete ${kind === "images" ? "image" : "analysis"} ${item.id}`} disabled={disabled || busy || loading || ("image" in item ? isAnalysisActive(item.status) : image.analysisCount > 0)} onClick={(event) => { returnFocus.current = event.currentTarget; setRemoving(item); }}>Delete {kind === "images" ? "image" : "analysis"}</Button>
          </div></div>
          {"image" in item ? <><RecordSummary item={item} /><RetryAnalysisControl status={item.status} /></> : <p className="text-sm text-muted">{image.width} × {image.height} · {formatFileSize(image.byteSize)} · {image.analysisCount} analysis records{image.analysisCount > 0 ? ". Delete dependent analyses before deleting this image." : ""}</p>}
        </Card></li>;
      })}</ul>
      <nav aria-label={`${kind} pagination`} className="flex flex-wrap items-center gap-3">{query && result.page > 1 ? <ButtonLink variant="secondary" href={accountHistoryHref(query, result.page - 1)}>Previous</ButtonLink> : <Button variant="secondary" disabled={busy || result.page <= 1} onClick={() => setPage(result.page - 1)}>Previous</Button>}<p className="text-sm text-muted">Page {result.page} of {Math.max(1, Math.ceil(result.total / result.pageSize))} · {result.total} records</p>{query && result.page * result.pageSize < result.total ? <ButtonLink variant="secondary" href={accountHistoryHref(query, result.page + 1)}>Next</ButtonLink> : <Button variant="secondary" disabled={busy || result.page * result.pageSize >= result.total} onClick={() => setPage(result.page + 1)}>Next</Button>}</nav>
    </>}
    <ConfirmationDialog open={Boolean(removing) && !isSessionExpired(error)} title={kind === "images" ? "Delete private image?" : "Delete analysis record?"} description={kind === "images" ? "The image will become unavailable immediately and its private file will be removed. Images with dependent analyses cannot be deleted." : "This permanently removes the analysis record. Its source image will remain in saved images."} confirmLabel="Delete" returnFocusRef={returnFocus} onCancel={() => setRemoving(null)} onConfirm={() => { const item = removing; setRemoving(null); if (item) void remove(item); }} />
  </section>;
}

export function AccountHistory() {
  const [revision, setRevision] = useState(0);
  const params = useSearchParams();
  const query = parseAccountHistoryQuery(params);
  return <div className="space-y-8"><HistoryFilters query={query} /><RecordsList key={accountHistoryHref(query)} kind="analyses" query={query} onChanged={() => setRevision((value) => value + 1)} /><RecordsList kind="images" revision={revision} /></div>;
}

export function HistoryFilters({ query }: { query: AccountHistoryQuery }) {
  const selectStyle = "min-h-11 w-full min-w-0 rounded-lg border border-input-border bg-surface px-3 py-2.5 text-base sm:text-sm";
  return <Card className="space-y-3 p-5 sm:p-6"><Form key={accountHistoryHref(query)} action="/history" aria-label="Filter account analysis history" className="grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
    <Input id="account-history-search" name="q" type="search" label="Search analyses" defaultValue={query.q} maxLength={128} placeholder="Analysis ID or subject reference" autoComplete="off" />
    <div className="min-w-0 space-y-2"><label htmlFor="account-history-status" className="block text-sm font-medium">Status</label><select id="account-history-status" name="status" defaultValue={query.status} className={selectStyle}><option value="all">All statuses</option>{ACCOUNT_STATUSES.map((status) => <option key={status} value={status}>{ACCOUNT_STATUS_LABELS[status]}</option>)}</select></div>
    <div className="min-w-0 space-y-2"><label htmlFor="account-history-sort" className="block text-sm font-medium">Sort</label><select id="account-history-sort" name="sort" defaultValue={query.sort} className={selectStyle}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></div>
    <div className="min-w-0 space-y-2"><label htmlFor="account-history-grade" className="block text-sm font-medium">Grade</label><select id="account-history-grade" disabled aria-describedby="account-history-grade-hint" className={`${selectStyle} bg-background text-muted`}><option>Unavailable</option></select></div><Button type="submit">Apply filters</Button>
  </Form><div className="flex flex-wrap items-center justify-between gap-3"><p id="account-history-grade-hint" className="text-xs leading-6 text-muted">Grade filtering requires a connected model. No grades are available.</p><ButtonLink href="/history" variant="ghost">Clear filters</ButtonLink></div></Card>;
}

export function AccountDetail({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const resource = useAccountResource<{ analysis: AnalysisRecord }>(`/api/analyses/${encodeURIComponent(id)}`);
  const model = useAccountResource<{ model: ModelInformation }>("/api/model");
  const item = resource.data?.analysis;
  const [mutationError, setMutationError] = useState<unknown>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const error = resource.error || mutationError;
  function retry() { setMutationError(null); resource.retry(); }
  async function downloadReport() {
    setBusy(true); setMutationError(null);
    try {
      const objectUrl = URL.createObjectURL(await requestAnalysisReport(id));
      try { const link = document.createElement("a"); link.href = objectUrl; link.download = "analysis-summary.pdf"; link.click(); }
      finally { URL.revokeObjectURL(objectUrl); }
    } catch (error) { setMutationError(error); }
    finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true); setMutationError(null);
    try {
      await accountRequest(`/api/analyses/${encodeURIComponent(id)}`, { method: "DELETE" });
      toast.notify({ tone: "info", message: "Analysis record deleted. Its source image is retained." });
      router.push("/history");
    } catch (error) { setMutationError(error); setBusy(false); }
  }
  return <Card className="min-w-0 space-y-5 p-5 sm:p-6" aria-busy={busy || resource.loading}>{error ? <RequestFeedback error={error} retry={retry} retryLabel="Refresh record" /> : null}{resource.loading ? <p role="status">Loading analysis record…</p> : !resource.error && !isSessionExpired(mutationError) && item ? <><h2 className="break-words text-xl font-semibold">{item.subjectRef || "Analysis record"}</h2><p className="break-all text-xs text-muted">{item.id}</p><RecordSummary item={item} /><PrivateImage key={item.image.id} image={item.image} /><p className="text-sm text-muted">{item.image.width} × {item.image.height} pixels · Saved {new Date(item.createdAt).toLocaleString()}</p>
    <div className="border-t border-border pt-5"><PredictionAvailability model={model.data?.model ?? null} loading={model.loading} error={model.error} retry={model.retry} /></div>
    <Button variant="secondary" disabled={busy} onClick={downloadReport}>Download analysis summary</Button>
    <RetryAnalysisControl status={item.status} />
    <Button variant="ghost" disabled={busy || isAnalysisActive(item.status)} onClick={(event) => { returnFocus.current = event.currentTarget; setConfirm(true); }}>Delete analysis record</Button></> : null}
    <ButtonLink href="/history" variant="secondary">Back to history</ButtonLink>
    <ConfirmationDialog open={confirm && Boolean(item) && !isSessionExpired(error)} title="Delete analysis record?" description="This permanently removes the record. Its source image remains in saved images and can be deleted separately when no analyses reference it." confirmLabel="Delete analysis" returnFocusRef={returnFocus} onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); void remove(); }} />
  </Card>;
}
