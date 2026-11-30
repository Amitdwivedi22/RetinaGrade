"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { useToast } from "@/components/ui/toast-provider";
import { SAMPLE_RESULT_HREF } from "@/lib/analyses/results";
import { IMAGE_ACCEPT, UPLOAD_CONFIG, formatFileSize } from "@/lib/upload/config";
import { browserImagePlatform, createImageSelectionController, EMPTY_IMAGE_SELECTION } from "@/lib/upload/image-selection";

export function ImageUpload() {
  const [state, setState] = useState(EMPTY_IMAGE_SELECTION);
  const [dragging, setDragging] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const toast = useToast();
  const dragDepth = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const dialogReturnFocus = useRef<HTMLElement | null>(null);
  const controller = useRef<ReturnType<typeof createImageSelectionController> | null>(null);

  useEffect(() => {
    const instance = createImageSelectionController(UPLOAD_CONFIG, browserImagePlatform, setState);
    controller.current = instance;
    return () => { instance.dispose(); controller.current = null; };
  }, []);

  function isFileDrag(event: DragEvent) {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  return (
    <><div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
        <noscript><p className="text-sm leading-6 text-muted">Enable JavaScript to preview images locally. Sample results remain available below.</p></noscript>
        <Card>
          <CardHeader title="Select an image" description="Choose a retinal image for a local preview." action={<Badge tone="teal">Local preview only</Badge>} />
          <div className="space-y-5 border-t border-border p-5 sm:p-6">
            <p id="local-preview-notice" className="rounded-lg border border-accent/15 bg-accent-soft p-4 text-sm leading-6 text-accent">Local preview only. Your image has not been uploaded, saved, or analyzed.</p>
            <div aria-labelledby="drop-zone-title" aria-describedby="image-requirements local-preview-notice"
              className={`flex min-h-60 flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${dragging ? "border-accent bg-accent-soft" : "border-input-border bg-background"}`}
              onDragEnter={(event) => { if (isFileDrag(event)) { event.preventDefault(); dragDepth.current++; setDragging(true); } }}
              onDragOver={(event) => { if (isFileDrag(event)) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }}
              onDragLeave={(event) => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
              onDrop={(event) => {
                event.preventDefault(); dragDepth.current = 0; setDragging(false);
                void controller.current?.select(Array.from(event.dataTransfer.files));
              }}>
              <Icon name="upload" className="mb-4 size-7 text-accent" />
              <h2 id="drop-zone-title" className="text-base font-semibold">{dragging ? "Drop your image here" : "Drag and drop an image"}</h2>
              <p id="image-requirements" className="mb-5 mt-2 text-xs leading-6 text-muted">One JPEG or PNG · Up to {formatFileSize(UPLOAD_CONFIG.maxSizeBytes)}</p>
              <Button ref={chooseButton} variant="secondary" onClick={() => picker.current?.click()} aria-controls="image-file">Choose image</Button>
              <label htmlFor="image-file" className="sr-only">Choose a JPEG or PNG image</label>
              <input ref={picker} id="image-file" type="file" accept={IMAGE_ACCEPT} className="sr-only" tabIndex={-1}
                aria-describedby="image-requirements image-validation-error local-preview-notice" aria-invalid={Boolean(state.error)}
                onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; void controller.current?.select(files); }} />
            </div>
            <div id="image-validation-error" role="alert" aria-atomic="true">{state.error && <p className="text-sm leading-6 text-danger">{state.error}</p>}</div>
            <p role="status" aria-live="polite" aria-atomic="true" className="text-xs leading-6 text-muted">{state.notice}</p>
            <Input id="subject-reference" label="Subject reference (optional)" maxLength={80} autoComplete="off" placeholder="e.g. RESEARCH-001"
              hint="Use a pseudonymous reference, not a name or identifying detail. It stays on this page and is not attached to the sample result." />
          </div>
        </Card>

        {state.preview && <Card>
          <CardHeader title="Image preview" description="Visible only in this browser tab." action={<div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => picker.current?.click()}>Replace</Button><Button ref={removeButton} variant="ghost" disabled={state.checking} onClick={() => { dialogReturnFocus.current = removeButton.current; setConfirmRemove(true); }}>Remove</Button></div>} />
          <div className="border-t border-border p-5 sm:p-6" aria-busy={state.checking}>
            <div className="flex min-h-60 items-center justify-center overflow-hidden rounded-lg border border-border bg-background p-3">
              <Image src={state.preview.url} alt="Selected image, local preview only; no analysis performed" width={state.preview.width} height={state.preview.height} unoptimized className="max-h-96 w-full object-contain" />
            </div>
            <p className="mt-4 break-all text-sm font-medium">{state.preview.filename}</p>
            <p className="mt-1 text-xs leading-6 text-muted">{formatFileSize(state.preview.size)} · {state.preview.width} × {state.preview.height} pixels</p>
          </div>
        </Card>}
      </div>

      <Card className="p-5 sm:p-6">
        <Badge>Independent sample</Badge>
        <h2 className="mt-4 text-lg font-semibold tracking-tight">Explore a demo result</h2>
        <p className="mt-3 text-sm leading-7 text-muted">See a fictional grade and probability display. The sample is unrelated to any image or subject reference you select here.</p>
        <ButtonLink href={SAMPLE_RESULT_HREF} className="mt-6 w-full">View sample result<Icon name="arrow-right" /></ButtonLink>
        <p className="mt-4 text-xs leading-6 text-muted">No image is sent, no record is created, and no AI analysis runs.</p>
      </Card>
    </div><ConfirmationDialog open={confirmRemove} title="Remove local preview?" description="This clears the image preview from this page. Nothing has been uploaded or saved." confirmLabel="Remove image" returnFocusRef={dialogReturnFocus}
      onCancel={() => setConfirmRemove(false)} onConfirm={() => { dialogReturnFocus.current = chooseButton.current; setConfirmRemove(false); controller.current?.remove(); toast.notify({ tone: "info", message: "Local image preview removed. Nothing was uploaded or saved." }); }} /></>
  );
}
