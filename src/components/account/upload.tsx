"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { accountRequest, requestMessage, SESSION_EXPIRED_EVENT, SESSION_EXPIRED_MESSAGE } from "@/lib/account/client";
import type { AnalysisRecord, ImageRecord } from "@/lib/account/types";
import { createImageSelectionController, browserImagePlatform, EMPTY_IMAGE_SELECTION } from "@/lib/upload/image-selection";
import { IMAGE_ACCEPT, UPLOAD_CONFIG } from "@/lib/upload/config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useHydrated } from "../use-hydrated";
import { useToast } from "@/components/ui/toast-provider";
import { RecordsList } from "./records";

export function AccountUpload() {
  const router = useRouter();
  const hydrated = useHydrated();
  const toast = useToast();
  const [selection, setSelection] = useState(EMPTY_IMAGE_SELECTION);
  const [file, setFile] = useState<File | null>(null);
  const [saved, setSaved] = useState<ImageRecord | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const candidate = useRef<File | null>(null);
  const requestId = useRef<string | null>(null);
  const submitted = useRef<{ imageAssetId: string; subjectRef: string; clientRequestId: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const controller = useRef<ReturnType<typeof createImageSelectionController> | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const instance = createImageSelectionController(UPLOAD_CONFIG, browserImagePlatform, (state) => {
      setSelection(state);
      if (state.preview && !state.checking && !state.error) setFile(candidate.current);
    });
    controller.current = instance;
    function expire() {
      abort.current?.abort(); setExpired(true); setError(SESSION_EXPIRED_MESSAGE); setBusy(false);
      setSaved(null); submitted.current = null; requestId.current = null; setLocked(false);
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    return () => { instance.dispose(); abort.current?.abort(); window.removeEventListener(SESSION_EXPIRED_EVENT, expire); };
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (expired || saving.current || (!file && !saved)) return;
    saving.current = true; setBusy(true); setError("");
    const active = new AbortController(); abort.current = active;
    try {
      let image = saved;
      if (!image && file) {
        setNotice("Uploading and validating image…");
        const value = await accountRequest<{ image: ImageRecord }>("/api/images", { method: "POST", body: file, headers: { "Content-Type": file.type || (file.name.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg") }, signal: active.signal });
        image = value.image; setSaved(image); setRevision((value) => value + 1);
      }
      if (!image) return;
      setNotice("Saving analysis record…");
      requestId.current ??= crypto.randomUUID();
      submitted.current ??= { imageAssetId: image.id, subjectRef: reference, clientRequestId: requestId.current };
      setLocked(true);
      const value = await accountRequest<{ analysis: AnalysisRecord }>("/api/analyses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(submitted.current), signal: active.signal });
      if (!active.signal.aborted) { toast.notify({ tone: "info", message: "Image and analysis record saved. Awaiting model; no inference has run." }); router.push(`/analyses/${value.analysis.id}`); }
    } catch (error) { if (!active.signal.aborted) { setError(requestMessage(error)); setNotice("If the image was saved, retry creates the record without uploading again. Check saved images after an interrupted upload."); setRevision((value) => value + 1); } }
    finally { if (!active.signal.aborted) setBusy(false); saving.current = false; }
  }
  return <div className="space-y-8"><noscript><p className="text-sm text-muted">Enable JavaScript to upload images and create analysis records.</p></noscript><Card className="p-5 sm:p-6"><form ref={form} onSubmit={save} className="space-y-5" aria-busy={busy}>
    <p className="rounded-lg bg-accent-soft p-4 text-sm leading-6 text-accent">Save a private image and an analysis record. Model not connected. Saving does not run or queue inference.</p>
    <Input id="account-image" label="JPEG or PNG image" type="file" accept={IMAGE_ACCEPT} disabled={!hydrated || expired || busy || locked} hint="Up to 10 MiB, 8,192 pixels per side, and 25 million pixels. Stored as a metadata-stripped PNG. Format validation does not verify retinal content." onChange={(event) => {
      const files = Array.from(event.currentTarget.files ?? []); if (!files.length) return;
      candidate.current = files[0]; setFile(null); setSaved(null); setError(""); setNotice(""); requestId.current = null;
      void controller.current?.select(files);
    }} />
    {selection.error && <p role="alert" className="text-sm text-danger">{selection.error}</p>}
    {selection.preview && !saved && <Image unoptimized src={selection.preview.url} alt="Local image preview, not yet saved" width={selection.preview.width} height={selection.preview.height} className="max-h-80 w-full rounded-lg bg-background object-contain" />}
    {saved && <p className="break-all text-sm text-muted">Using saved image {saved.id}. No second upload is needed.</p>}
    <Input id="account-subject" label="Subject reference (optional)" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={80} autoComplete="off" disabled={expired || busy || locked} hint="Use a pseudonymous reference, not a name or identifying detail. The reference is saved with the record." />
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {expired && <p className="text-sm leading-6 text-muted"><a href="/login" className="text-accent underline">Sign in again</a>. Your draft remains in this tab until you navigate away. Select the file again after signing in.</p>}
    <p role="status" className="text-sm leading-6 text-muted">{selection.checking ? "Checking local preview…" : notice}</p>
    <Button type="submit" disabled={expired || busy || selection.checking || (!file && !saved)}>{busy ? "Saving…" : saved ? locked ? "Retry saving record" : "Create analysis record" : "Save image and create record"}</Button>
  </form></Card><RecordsList kind="images" revision={revision} disabled={expired || busy || locked} onUseImage={expired || busy || locked ? undefined : (image) => { controller.current?.remove(); setFile(null); setSaved(image); setError(""); setNotice("Saved image selected. Add a reference and create its record."); requestId.current = null; form.current?.querySelector<HTMLInputElement>("#account-subject")?.focus(); }} /></div>;
}
