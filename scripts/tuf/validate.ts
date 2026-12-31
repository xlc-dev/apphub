import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { readCatalogSnapshot } from "#pipeline/snapshot";
import { readApps } from "#pipeline/storage";
import { trustedCatalogContracts } from "#pipeline/tuf/catalogs";
import {
  canonicalJson,
  signedEnvelopeSchema,
  tufRevocationsSchema,
  tufRootSchema,
  tufSnapshotSchema,
  tufTargetsSchema,
  tufTimestampSchema,
  verifyTarget,
  verifyTufRole,
} from "#pipeline/tuf/metadata";
import { readRevokedHashes } from "#pipeline/tuf/revocations";

const generated = new URL("../../.generated/tuf/", import.meta.url);
const trust = new URL("../../trust/", import.meta.url);

async function json(path: URL) {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

const now = new Date();
const rootEnvelope = signedEnvelopeSchema.parse(await json(new URL("root.json", trust)));
const root = tufRootSchema.parse(rootEnvelope.signed);
verifyTufRole(root, "root", rootEnvelope, { now });

const revocationsEnvelope = signedEnvelopeSchema.parse(
  await json(new URL("revocations.json", trust)),
);
verifyTufRole(root, "revocations", revocationsEnvelope, { now });
tufRevocationsSchema.parse(revocationsEnvelope.signed);

const timestampEnvelope = signedEnvelopeSchema.parse(
  await json(new URL("timestamp.json", generated)),
);
const timestamp = tufTimestampSchema.parse(
  verifyTufRole(root, "timestamp", timestampEnvelope, { now }),
);
const snapshotDescription = timestamp.meta["snapshot.json"];
const snapshotBytes = await readFile(
  new URL(`${snapshotDescription.version}.snapshot.json`, generated),
);
verifyTarget(snapshotBytes, snapshotDescription);
const snapshotEnvelope = signedEnvelopeSchema.parse(JSON.parse(snapshotBytes.toString("utf8")));
const snapshot = tufSnapshotSchema.parse(
  verifyTufRole(root, "snapshot", snapshotEnvelope, { now }),
);

const targetsDescription = snapshot.meta["targets.json"];
if (!targetsDescription) {
  throw new Error("snapshot does not describe targets.json");
}
const targetsBytes = await readFile(
  new URL(`${targetsDescription.version}.targets.json`, generated),
);
verifyTarget(targetsBytes, targetsDescription);
const targetsEnvelope = signedEnvelopeSchema.parse(JSON.parse(targetsBytes.toString("utf8")));
const targets = tufTargetsSchema.parse(verifyTufRole(root, "targets", targetsEnvelope, { now }));

const expectedTargets = trustedCatalogContracts.map(({ target }) => target).sort();
assert.deepEqual(Object.keys(targets.targets).sort(), expectedTargets);

const entries = await readApps();
const snapshotState = await readCatalogSnapshot();
const revoked = await readRevokedHashes();

for (const contract of trustedCatalogContracts) {
  const description = targets.targets[contract.target];
  if (!description) {
    throw new Error(`targets does not describe ${contract.target}`);
  }

  const catalogBytes = await readFile(
    new URL(`${description.hashes.sha256}.${contract.target}`, generated),
  );
  verifyTarget(catalogBytes, description);
  const catalog = contract.schema.parse(JSON.parse(catalogBytes.toString("utf8")));
  const expected = contract.create(entries, snapshotState, undefined, revoked);

  assert.equal(
    canonicalJson(catalog),
    canonicalJson(expected),
    `signed catalog ${contract.target} differs from source state`,
  );
}
