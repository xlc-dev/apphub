import { readFile } from "node:fs/promises";

import { writeJsonAtomic } from "#pipeline/files";
import {
  signTuf,
  signedEnvelopeSchema,
  tufRevocationsSchema,
  tufRootSchema,
  verifyTufRole,
} from "#pipeline/tuf/metadata";
import { appendRevocation } from "#pipeline/tuf/revocations";

const rootPath = new URL("../../trust/root.json", import.meta.url);
const publishedPath = new URL("../../trust/revocations.json", import.meta.url);
const privateKey = process.env.APPHUB_TUF_REVOCATIONS_KEY;
if (!privateKey) {
  throw new Error("APPHUB_TUF_REVOCATIONS_KEY is required");
}

const sha256 = process.env.APPHUB_REVOKE_SHA256;
const reason = process.env.APPHUB_REVOKE_REASON;
const now = new Date();

if ((sha256 && !reason) || (!sha256 && reason)) {
  throw new Error("APPHUB_REVOKE_SHA256 and APPHUB_REVOKE_REASON must be provided together");
}

const rootEnvelope = signedEnvelopeSchema.parse(JSON.parse(await readFile(rootPath, "utf8")));
const root = tufRootSchema.parse(rootEnvelope.signed);
const previousEnvelope = signedEnvelopeSchema.parse(
  JSON.parse(await readFile(publishedPath, "utf8")),
);
const previous = tufRevocationsSchema.parse(previousEnvelope.signed);

verifyTufRole(root, "root", rootEnvelope, { now });
verifyTufRole(root, "revocations", previousEnvelope, { now, allowExpired: true });

const metadata = appendRevocation(previous, sha256 && reason ? { sha256, reason } : undefined, now);
const envelope = signTuf(metadata, privateKey);

verifyTufRole(root, "revocations", envelope, { now });

await writeJsonAtomic(publishedPath, envelope);
