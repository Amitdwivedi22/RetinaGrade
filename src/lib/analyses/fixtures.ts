import type { Analysis, AnalysisStatus, Grade } from "@/lib/analyses/types";

// Entirely fictional examples. These are neither patient records nor AI outputs.
const unfinished = new Map<number, Exclude<AnalysisStatus, "completed">>([
  [4, "queued"], [8, "failed"], [12, "processing"],
  [19, "failed"], [21, "queued"], [23, "processing"],
]);
const grades: readonly Grade[] = [0, 1, 2, 0, 3, 1, 4, 2, 0, 1, 3, 2, 0, 4, 1, 3, 2, 0];
let completedIndex = 0;

export const DEMO_ANALYSES: readonly Analysis[] = Object.freeze(
  Array.from({ length: 24 }, (_, index): Analysis => {
    const base = {
      id: `DEMO-AN-${String(index + 1).padStart(3, "0")}`,
      subjectRef: `DEMO-SUB-${String((index % 14) + 1).padStart(3, "0")}`,
      createdAt: new Date(Date.UTC(2026, 9, 1 + Math.floor(index / 2), 9 + (index % 2) * 3)).toISOString(),
    };
    const status = unfinished.get(index);
    return Object.freeze(status
      ? { ...base, status, grade: null }
      : { ...base, status: "completed", grade: grades[completedIndex++] });
  }),
);
