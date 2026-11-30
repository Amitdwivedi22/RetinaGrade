import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDatabaseClient } from "../../src/server/db/client";
import { createAnalysisReport } from "../../src/server/services/report";
import { createDashboardService } from "../../src/server/services/dashboard";

test("reports and statistics are scoped to the owner and export is audited", async () => {
 const dir = await mkdtemp(path.join(tmpdir(), "retina-report-")); const url = `file:${path.join(dir,"db.sqlite")}`; const db = createDatabaseClient(url);
 try {
  execFileSync(process.execPath,["node_modules/prisma/build/index.js","migrate","deploy"],{env:{...process.env,DATABASE_URL:url},stdio:"pipe"});
  const a = await db.user.create({data:{email:"one@example.invalid",displayName:"One"}}); const b = await db.user.create({data:{email:"two@example.invalid",displayName:"Two"}});
  const image = await db.imageAsset.create({data:{ownerId:a.id,storageKey:"test.png",originalName:"test.png",mimeType:"image/png",byteSize:1,width:1,height:1}});
  const analysis = await db.analysis.create({data:{ownerId:a.id,imageAssetId:image.id}});
  const one = await createDashboardService(db).summary(a.id); const two = await createDashboardService(db).summary(b.id);
  assert.equal(one.pendingCount,1); assert.equal(one.predictionCount,0); assert.equal(two.analysisCount,0);
  await assert.rejects(createAnalysisReport(db,b.id,analysis.id));
  const pdf = await createAnalysisReport(db,a.id,analysis.id); assert.equal(pdf.subarray(0,5).toString(),"%PDF-");
  const file = path.join(dir,"report.pdf"); await writeFile(file,pdf);
  const contents = execFileSync("pdftotext",[file,"-"],{encoding:"utf8"}); assert.match(contents,/Unavailable/); assert.match(contents,/AWAITING_MODEL/);
  execFileSync("pdftoppm",["-f","1","-l","1","-scale-to","1000","-png","-singlefile",file,path.join(dir,"page")]);
  assert.equal(await db.auditEvent.count({where:{action:"ANALYSIS_REPORT_EXPORTED",ownerId:a.id}}),1);
 } finally { await db.$disconnect(); await rm(dir,{recursive:true,force:true}); }
});
