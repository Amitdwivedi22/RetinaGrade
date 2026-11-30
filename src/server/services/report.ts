import "server-only";
import PDFDocument from "pdfkit";
import { getDatabase } from "../db/client";
import { unavailableRecord } from "../records/errors";
import { writeAudit } from "../audit/events";

export async function createAnalysisReport(database: ReturnType<typeof getDatabase>, ownerId: string, id: string) {
  const analysis = await database.analysis.findFirst({ where: { id, ownerId }, include: { modelMetadata: true } });
  if (!analysis) throw unavailableRecord();
  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: "RetinaGrade analysis summary" } });
  const chunks: Buffer[] = []; let bytes = 0;
  const output = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => { bytes += chunk.length; if (bytes > 1024 * 1024) doc.destroy(new Error("Report too large")); else chunks.push(chunk); });
    doc.on("error", reject); doc.on("end", () => resolve(Buffer.concat(chunks)));
  });
  const display = (value: unknown) => value === null || value === undefined ? "Unavailable" : String(value);
  doc.fontSize(19).text("RetinaGrade analysis summary");
  doc.moveDown().fontSize(10).text("Research prototype: results are not a diagnosis.");
  doc.moveDown().fontSize(12);
  for (const [label, value] of [
    ["Analysis ID", analysis.id], ["Status", analysis.status], ["Created", analysis.createdAt.toISOString()],
    ["Completed", analysis.completedAt?.toISOString()], ["Grade", analysis.status === "COMPLETED" ? analysis.grade : null],
    ["Probabilities", analysis.status === "COMPLETED" && Array.isArray(analysis.probabilities) ? analysis.probabilities.join(", ") : null],
    ["Probability calibration", analysis.probabilityCalibration], ["Model version", analysis.modelVersion],
    ["Preprocessing version", analysis.preprocessingVersion ?? (analysis.status === "COMPLETED" ? analysis.modelMetadata?.preprocessingVersion : null)],
    ["Inference duration (ms)", analysis.inferenceDurationMs],
  ]) doc.text(`${label}: ${display(value)}`, { lineGap: 4 });
  doc.moveDown().fontSize(10).text("Unavailable fields indicate missing results or provenance. Uncalibrated scores are not clinical confidence.");
  doc.end();
  const buffer = await output;
  await database.$transaction(async (tx) => {
    const current = await tx.analysis.findFirst({ where: { id, ownerId } });
    if (!current) throw unavailableRecord();
    await writeAudit(tx, { action: "ANALYSIS_REPORT_EXPORTED", resourceType: "ANALYSIS", resourceId: id, ownerId, actorId: ownerId });
  });
  return buffer;
}
