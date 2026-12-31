import { readFile } from "node:fs/promises";

import {
  type TufRevocations,
  signedEnvelopeSchema,
  tufRevocationsSchema,
  tufRootSchema,
  verifyTufRole,
} from "#pipeline/tuf/metadata";

export const revocationLifetimeDays = 45;

export function appendRevocation(
  previous: TufRevocations,
  entry: { sha256: string; reason: string } | undefined,
  now = new Date(),
) {
  if (entry && previous.revoked.some(({ sha256 }) => sha256 === entry.sha256)) {
    throw new Error(`${entry.sha256} is already revoked`);
  }

  return tufRevocationsSchema.parse({
    _type: "revocations",
    spec_version: "1.0.31",
    version: previous.version + 1,
    expires: new Date(now.getTime() + revocationLifetimeDays * 24 * 60 * 60 * 1000).toISOString(),
    revoked: entry
      ? [...previous.revoked, { ...entry, revokedAt: now.toISOString() }]
      : previous.revoked,
  });
}

async function optionalJson(path: URL) {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export async function readRevokedHashes(
  directory = new URL("../../trust/", import.meta.url),
  now = new Date(),
) {
  const [rootValue, revocationsValue] = await Promise.all([
    optionalJson(new URL("root.json", directory)),
    optionalJson(new URL("revocations.json", directory)),
  ]);

  if (!rootValue && !revocationsValue) {
    return new Set<string>();
  }
  if (!rootValue || !revocationsValue) {
    throw new Error("incomplete TUF trust metadata");
  }

  const rootEnvelope = signedEnvelopeSchema.parse(rootValue);
  const root = tufRootSchema.parse(rootEnvelope.signed);
  const revocationsEnvelope = signedEnvelopeSchema.parse(revocationsValue);

  verifyTufRole(root, "root", rootEnvelope, { now });
  verifyTufRole(root, "revocations", revocationsEnvelope, { now });

  const revocations = tufRevocationsSchema.parse(revocationsEnvelope.signed);
  return new Set(revocations.revoked.map(({ sha256 }) => sha256));
}
