import "server-only";
import { Readable } from "node:stream";
import { getDatabase } from "../db/client";
import { getAuthConfig } from "../auth/config";
import { createAuthService } from "../auth/service";
import { requestToken } from "../auth/sessions";
import { readJson } from "../http/json";
import { validateCsrf, validateMutation } from "../auth/csrf";
import { withApiRequest } from "../http/request";
import { captureLogger } from "../http/logging";
import { parseQuery } from "../http/query";
import type { LogSink } from "../http/context";
import { AuthError } from "../auth/errors";
import { createLocalStorage } from "../storage/local";
import type { PrivateImageStorage } from "../storage/interface";
import { createImageService } from "../services/images";
import { createAnalysisService } from "../services/analyses";
import { paginationSchema, analysisQuerySchema, idParamsSchema } from "../validation/models";
import { createDashboardService } from "../services/dashboard";
import { createAnalysisReport } from "../services/report";
import { getModelInformation } from "../services/model";
import { imageDto, analysisDto } from "./dto";
import { unavailableRecord } from "./errors";

type Operation = "imageUpload" | "imageList" | "imageGet" | "imageFile" | "imageDelete" | "analysisCreate" | "analysisList" | "analysisGet" | "analysisDelete" | "analysisRetry" | "analysisReport" | "dashboardSummary" | "model";
type Dependencies = { database?: ReturnType<typeof getDatabase>; storage?: PrivateImageStorage; config?: typeof getAuthConfig; log?: LogSink };
export function createRecordsApi(dependencies: Dependencies = {}) {
  return function handle(operation: Operation, request: Request, params: string | Promise<{ id: string }> = "") {
    return withApiRequest(`records_${operation}`, async (headers) => {
      const routeParams = typeof params === "string" ? { id: params } : await params;
      const config = (dependencies.config ?? getAuthConfig)();
      if (request.method !== "GET") validateCsrf(request, config);
      const database = dependencies.database ?? getDatabase();
      const session = await createAuthService(database).session(requestToken(request, config));
      if (!session) throw new AuthError(401, "UNAUTHENTICATED", "Sign in to continue.");
      const ownerId = session.user.id;
      const id = ["imageGet", "imageFile", "imageDelete", "analysisGet", "analysisDelete", "analysisRetry", "analysisReport"].includes(operation)
        ? idParamsSchema.parse(routeParams).id : "";
      if (operation === "model") return Response.json({ model: getModelInformation() }, { headers });
      if (operation === "dashboardSummary") return Response.json({ summary: await createDashboardService(database).summary(ownerId) }, { headers });
      const storage = dependencies.storage ?? createLocalStorage();
      const images = createImageService(database, storage);
      const analyses = createAnalysisService(database, storage);
      if (operation === "imageUpload") return Response.json({ image: imageDto(await images.upload(ownerId, request)) }, { status: 201, headers });
      if (operation === "imageGet") return Response.json({ image: imageDto(await images.metadata(ownerId, id)) }, { headers });
      if (operation === "imageFile") {
        const file = await images.file(ownerId, id);
        headers.set("Content-Type", file.image.mimeType);
        headers.set("Content-Length", String(file.byteSize));
        headers.set("Content-Disposition", `inline; filename="${file.image.id}.png"`);
        // After headers are sent, stream errors terminate the body. Never log
        // an exception that might contain private paths.
        const log = captureLogger();
        file.stream.on("error", () => log("image_stream_failed"));
        return new Response(Readable.toWeb(file.stream) as ReadableStream<Uint8Array>, { headers });
      }
      if (operation === "imageDelete") {
        const pending = await images.delete(ownerId, id);
        return pending ? Response.json({ deletionPending: true }, { status: 202, headers }) : new Response(null, { status: 204, headers });
      }
      if (operation === "analysisCreate") {
        validateMutation(request, config);
        return Response.json({ analysis: analysisDto(await analyses.create(ownerId, await readJson(request))) }, { status: 201, headers });
      }
      if (operation === "analysisRetry") {
        validateMutation(request, config);
        return analyses.retry(ownerId, id, await readJson(request));
      }
      if (operation === "analysisReport") {
        const report = await createAnalysisReport(database, ownerId, id);
        headers.set("Content-Type", "application/pdf");
        headers.set("Content-Disposition", 'attachment; filename="analysis-summary.pdf"');
        headers.set("Content-Length", String(report.length));
        return new Response(new Uint8Array(report), { headers });
      }
      if (operation === "analysisGet") {
        const row = await analyses.findById(ownerId, id);
        if (!row) throw unavailableRecord();
        return Response.json({ analysis: analysisDto(row) }, { headers });
      }
      if (operation === "analysisDelete") { await analyses.delete(ownerId, id); return new Response(null, { status: 204, headers }); }
      if (operation === "imageList") {
        const { page, pageSize } = parseQuery(request, paginationSchema);
        const result = await images.list(ownerId, page, pageSize);
        return Response.json({ items: result.items.map(imageDto), total: result.total, page: result.page, pageSize: result.pageSize }, { headers });
      }
      const { page, pageSize, ...filters } = parseQuery(request, analysisQuerySchema);
      const result = await analyses.list(ownerId, page, pageSize, filters);
      return Response.json({ items: result.items.map(analysisDto), total: result.total, totalRecords: result.totalRecords, page: result.page, pageSize: result.pageSize, pageCount: result.pageCount }, { headers });
    }, dependencies.log);
  };
}
