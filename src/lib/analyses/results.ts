import { GRADES, type ClassProbabilities, type Grade } from "@/lib/analyses/types";

export const SAMPLE_RESULT_HREF = "/demo/analyses/DEMO-AN-003";

export function demoProbabilities(grade: Grade): ClassProbabilities {
  const probabilities: [number, number, number, number, number] = [1 / 16, 1 / 16, 1 / 16, 1 / 16, 1 / 16];
  probabilities[grade] = 12 / 16;
  return Object.freeze(probabilities);
}

export function probabilitiesAreValid(values: readonly number[]): values is ClassProbabilities {
  return values.length === 5 && GRADES.every((grade) => Number.isFinite(values[grade]) && values[grade] >= 0 && values[grade] <= 1)
    && Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) < 1e-10;
}

export function modelConfidence(probabilities: ClassProbabilities): number {
  return Math.max(...probabilities);
}

export function formatProbability(probability: number): string {
  return `${Number((probability * 100).toFixed(2))}%`;
}
