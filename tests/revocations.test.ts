import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import {
  signTuf,
  signedEnvelopeSchema,
  tufKeyFromPrivate,
  tufRevocationsSchema,
} from "#pipeline/tuf/metadata";
import { appendRevocation, readRevokedHashes } from "#pipeline/tuf/revocations";

function privateKey() {
  return generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
}

async function fixture(expires = "2030-01-01T00:00:00.000Z") {
  const directory = await mkdtemp(join(tmpdir(), "apphub-revocations-"));
  const rootPrivate = privateKey();
  const revocationsPrivate = privateKey();
  const rootKey = tufKeyFromPrivate(rootPrivate);
  const revocationsKey = tufKeyFromPrivate(revocationsPrivate);
  const unusedRole = { keyids: [rootKey.keyid], threshold: 1 };
  const root = {
    _type: "root",
    spec_version: "1.0.31",
    version: 1,
    expires: "2030-01-01T00:00:00.000Z",
    consistent_snapshot: true,
    keys: { [rootKey.keyid]: rootKey.value, [revocationsKey.keyid]: revocationsKey.value },
    roles: {
      root: unusedRole,
      targets: unusedRole,
      snapshot: unusedRole,
      timestamp: unusedRole,
      revocations: { keyids: [revocationsKey.keyid], threshold: 1 },
    },
  } as const;
  const revoked = "a".repeat(64);
  const revocations = {
    _type: "revocations",
    spec_version: "1.0.31",
    version: 1,
    expires,
    revoked: [{ sha256: revoked, revokedAt: "2026-09-12T00:00:00.000Z", reason: "test" }],
  } as const;

  await writeFile(join(directory, "root.json"), JSON.stringify(signTuf(root, rootPrivate)));
  await writeFile(
    join(directory, "revocations.json"),
    JSON.stringify(signTuf(revocations, revocationsPrivate)),
  );

  return { directory, revoked };
}

test("reads only hashes from a signed, current revocation document", async () => {
  const { directory, revoked } = await fixture();
  try {
    assert.deepEqual(
      [...(await readRevokedHashes(pathToFileURL(`${directory}/`), new Date("2026-09-12")))],
      [revoked],
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("appends a hash, keeps earlier entries, and renews expiry", () => {
  const now = new Date("2026-09-12T00:00:00.000Z");
  const previous = tufRevocationsSchema.parse({
    _type: "revocations",
    spec_version: "1.0.31",
    version: 4,
    expires: "2026-09-01T00:00:00.000Z",
    revoked: [{ sha256: "a".repeat(64), revokedAt: "2026-08-01T00:00:00.000Z", reason: "old" }],
  });

  const next = appendRevocation(previous, { sha256: "b".repeat(64), reason: "new" }, now);
  assert.equal(next.version, 5);
  assert.deepEqual(
    next.revoked.map(({ sha256 }) => sha256),
    ["a".repeat(64), "b".repeat(64)],
  );
  assert.equal(Date.parse(next.expires), now.getTime() + 45 * 24 * 60 * 60 * 1000);

  assert.throws(
    () => appendRevocation(next, { sha256: "b".repeat(64), reason: "again" }, now),
    /already revoked/,
  );

  const renewed = appendRevocation(next, undefined, now);
  assert.equal(renewed.version, 6);
  assert.equal(renewed.revoked.length, 2);
});

test("rejects expired and modified revocation documents", async () => {
  const expired = await fixture("2026-09-11T00:00:00.000Z");
  try {
    await assert.rejects(
      readRevokedHashes(pathToFileURL(`${expired.directory}/`), new Date("2026-09-12")),
      /expired/,
    );
    const path = join(expired.directory, "revocations.json");
    const value = signedEnvelopeSchema.parse(JSON.parse(await readFile(path, "utf8")) as unknown);
    value.signed.expires = "2030-01-01T00:00:00.000Z";
    await writeFile(path, JSON.stringify(value));
    await assert.rejects(
      readRevokedHashes(pathToFileURL(`${expired.directory}/`), new Date("2026-09-12")),
      /threshold not met/,
    );
  } finally {
    await rm(expired.directory, { recursive: true, force: true });
  }
});
