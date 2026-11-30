"use client";

import Image from "next/image";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import type { AnalysisImageAsset, ExplanationAsset } from "@/lib/analyses/types";

export function ExplanationViewer({ original, explanation }: { original: AnalysisImageAsset; explanation: ExplanationAsset }) {
  const [visible, setVisible] = useState(true);
  const [opacity, setOpacity] = useState(0.5);
  const [failed, setFailed] = useState(false);
  const id = useId();
  const aligned = original.width === explanation.image.width && original.height === explanation.image.height;
  if (!aligned) return <p className="text-sm leading-7 text-muted">The explanation asset is not aligned with the original image. Overlay controls are unavailable.</p>;
  if (failed) return <p role="alert" className="text-sm leading-7 text-muted">The explanation asset could not be loaded. Overlay controls are unavailable.</p>;

  return (
    <div className="space-y-5">
      <div className="relative isolate overflow-hidden rounded-lg border border-border bg-background" style={{ aspectRatio: `${original.width} / ${original.height}` }}>
        <Image src={original.src} alt={original.alt} fill unoptimized className="object-contain" onError={() => setFailed(true)} />
        <div id={`${id}-overlay`} hidden={!visible} className="absolute inset-0" style={{ opacity }}>
          <Image src={explanation.image.src} alt={explanation.image.alt} fill unoptimized className="object-contain" onError={() => setFailed(true)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="secondary" aria-pressed={visible} aria-controls={`${id}-overlay`} onClick={() => setVisible(!visible)}>{visible ? "Hide overlay" : "Show overlay"}</Button>
        <div className="min-w-0 flex-1 basis-40">
          <label htmlFor={`${id}-opacity`} className="text-xs font-medium">Overlay opacity <span className="tabular-nums">{Math.round(opacity * 100)}%</span></label>
          <input id={`${id}-opacity`} type="range" min="0" max="100" step="1" value={Math.round(opacity * 100)} disabled={!visible}
            aria-valuetext={`${Math.round(opacity * 100)} percent`} onChange={(event) => setOpacity(Number(event.currentTarget.value) / 100)} className="mt-2 min-h-11 w-full accent-accent" />
        </div>
      </div>
      <p className="text-xs leading-6 text-muted">{explanation.label} · {explanation.provenance}</p>
    </div>
  );
}
