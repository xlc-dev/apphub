import { appendFile, writeFile } from "node:fs/promises";

import { needsArtifactInspection } from "#pipeline/artifacts";
import { isRefreshDue, refreshEveryHours } from "#pipeline/refresh";
import { createRefreshPlan } from "#pipeline/refresh-plan";
import { readApps } from "#pipeline/storage";

const force = process.env.FORCE_REFRESH === "1";
const now = new Date();
const due = [];

for (const { slug, app, lock } of await readApps()) {
  if (
    force ||
    needsArtifactInspection(lock) ||
    isRefreshDue(app.provenance.refresh.metadata, refreshEveryHours.metadata, now) ||
    isRefreshDue(app.provenance.refresh.releases, refreshEveryHours.releases, now)
  ) {
    due.push(slug);
  }
}

const plan = createRefreshPlan(due);
const output = process.env.GITHUB_OUTPUT;
const planPath = process.env.APPHUB_REFRESH_PLAN;

if (planPath) {
  await writeFile(planPath, `${JSON.stringify(plan, null, 2)}\n`, { flag: "wx" });
}

if (output) {
  await appendFile(output, `matrix=${JSON.stringify({ include: plan.batches })}\n`);
  await appendFile(output, `count=${plan.batches.length}\n`);
} else {
  console.log(JSON.stringify(plan, null, 2));
}
