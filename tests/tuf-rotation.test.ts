import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";

import {
  signTuf,
  tufKeyFromPrivate,
  tufRevocationsSchema,
  tufRootSchema,
  verifyRootUpdate,
  verifyTufRole,
} from "#pipeline/tuf/metadata";
import { rotateTufKeys } from "#pipeline/tuf/rotation";

function privateKey() {
  return generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
}

function createKeys() {
  return {
    root: privateKey(),
    targets: privateKey(),
    snapshot: privateKey(),
    timestamp: privateKey(),
    revocations: privateKey(),
  };
}

function createRoot(keys: ReturnType<typeof createKeys>) {
  const publicKeys = Object.values(keys).map(tufKeyFromPrivate);
  const role = (name: keyof typeof keys) => {
    const key = tufKeyFromPrivate(keys[name]);

    return { keyids: [key.keyid], threshold: 1 };
  };

  return tufRootSchema.parse({
    _type: "root",
    spec_version: "1.0.31",
    version: 1,
    expires: "2030-01-01T00:00:00.000Z",
    consistent_snapshot: true,
    keys: Object.fromEntries(publicKeys.map((key) => [key.keyid, key.value])),
    roles: {
      root: role("root"),
      targets: role("targets"),
      snapshot: role("snapshot"),
      timestamp: role("timestamp"),
      revocations: role("revocations"),
    },
  });
}

function createRevocations(now: Date) {
  return tufRevocationsSchema.parse({
    _type: "revocations",
    spec_version: "1.0.31",
    version: 1,
    expires: new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString(),
    revoked: [
      {
        sha256: "a".repeat(64),
        revokedAt: now.toISOString(),
        reason: "compromised release",
      },
    ],
  });
}

test("rotating online role keys updates the root and keeps unaffected roles", () => {
  const oldKeys = createKeys();
  const newKeys = createKeys();
  const now = new Date("2026-09-12T12:00:00.000Z");
  const root = createRoot(oldKeys);
  const revocations = createRevocations(now);
  const revocationsEnvelope = signTuf(revocations, oldKeys.revocations);
  const result = rotateTufKeys({
    rootEnvelope: signTuf(root, oldKeys.root),
    revocationsEnvelope,
    oldRootKey: oldKeys.root,
    newRoleKeys: {
      targets: newKeys.targets,
      snapshot: newKeys.snapshot,
      timestamp: newKeys.timestamp,
    },
    now,
  });
  const nextRoot = tufRootSchema.parse(result.root.signed);

  assert.deepEqual(result.rotatedRoles, ["targets", "snapshot", "timestamp"]);
  assert.equal(nextRoot.version, 2);
  assert.equal(verifyRootUpdate(root, result.root, now).version, 2);
  assert.equal(result.revocations, undefined);
  assert.deepEqual(nextRoot.roles.root, root.roles.root);
  assert.deepEqual(nextRoot.roles.revocations, root.roles.revocations);
  assert.deepEqual(nextRoot.roles.targets, {
    keyids: [tufKeyFromPrivate(newKeys.targets).keyid],
    threshold: 1,
  });
  assert.equal(nextRoot.keys[tufKeyFromPrivate(oldKeys.targets).keyid], undefined);
  assert.notEqual(nextRoot.keys[tufKeyFromPrivate(newKeys.targets).keyid], undefined);
  verifyTufRole(nextRoot, "revocations", revocationsEnvelope, { now });
});

test("rotating the root key requires signatures from both root keys", () => {
  const oldKeys = createKeys();
  const newKeys = createKeys();
  const now = new Date("2026-09-12T12:00:00.000Z");
  const root = createRoot(oldKeys);
  const result = rotateTufKeys({
    rootEnvelope: signTuf(root, oldKeys.root),
    oldRootKey: oldKeys.root,
    newRoleKeys: { root: newKeys.root },
    now,
  });
  const nextRoot = tufRootSchema.parse(result.root.signed);

  assert.equal(result.root.signatures.length, 2);
  assert.deepEqual(nextRoot.roles.root, {
    keyids: [tufKeyFromPrivate(newKeys.root).keyid],
    threshold: 1,
  });
  assert.equal(verifyRootUpdate(root, result.root, now).version, 2);
  assert.throws(
    () =>
      rotateTufKeys({
        rootEnvelope: signTuf(root, oldKeys.root),
        oldRootKey: newKeys.root,
        newRoleKeys: { root: newKeys.root },
        now,
      }),
    /threshold not met/,
  );
});

test("rotating the revocation key preserves entries and re-signs revocations", () => {
  const oldKeys = createKeys();
  const newKeys = createKeys();
  const now = new Date("2026-09-12T12:00:00.000Z");
  const root = createRoot(oldKeys);
  const revocations = createRevocations(now);
  const result = rotateTufKeys({
    rootEnvelope: signTuf(root, oldKeys.root),
    revocationsEnvelope: signTuf(revocations, oldKeys.revocations),
    oldRootKey: oldKeys.root,
    newRoleKeys: { revocations: newKeys.revocations },
    now,
  });
  const nextRoot = tufRootSchema.parse(result.root.signed);

  assert.ok(result.revocations);
  const nextRevocations = tufRevocationsSchema.parse(result.revocations.signed);

  assert.equal(nextRevocations.version, revocations.version + 1);
  assert.deepEqual(nextRevocations.revoked, revocations.revoked);
  verifyTufRole(nextRoot, "revocations", result.revocations, { now });
});

test("rotation rejects expired revocations unless the revocation key is rotated", () => {
  const oldKeys = createKeys();
  const newKeys = createKeys();
  const now = new Date("2026-09-12T12:00:00.000Z");
  const root = createRoot(oldKeys);
  const expiredRevocations = createRevocations(new Date(now.getTime() - 46 * 24 * 60 * 60 * 1000));
  const expiredEnvelope = signTuf(expiredRevocations, oldKeys.revocations);
  const rootEnvelope = signTuf(root, oldKeys.root);

  assert.throws(
    () =>
      rotateTufKeys({
        rootEnvelope,
        revocationsEnvelope: expiredEnvelope,
        oldRootKey: oldKeys.root,
        newRoleKeys: { targets: newKeys.targets },
        now,
      }),
    /Revocations metadata is expired/,
  );

  const result = rotateTufKeys({
    rootEnvelope,
    revocationsEnvelope: expiredEnvelope,
    oldRootKey: oldKeys.root,
    newRoleKeys: { revocations: newKeys.revocations },
    now,
  });

  assert.ok(result.revocations);
  const nextRevocations = tufRevocationsSchema.parse(result.revocations.signed);
  assert.ok(Date.parse(nextRevocations.expires) > now.getTime());
  assert.deepEqual(nextRevocations.revoked, expiredRevocations.revoked);
});

test("rotation rejects missing role keys and missing revocations metadata", () => {
  const keys = createKeys();
  const now = new Date("2026-09-12T12:00:00.000Z");
  const root = createRoot(keys);
  const rootEnvelope = signTuf(root, keys.root);

  assert.throws(
    () => rotateTufKeys({ rootEnvelope, oldRootKey: keys.root, newRoleKeys: {}, now }),
    /At least one role key/,
  );
  assert.throws(
    () =>
      rotateTufKeys({
        rootEnvelope,
        oldRootKey: keys.root,
        newRoleKeys: { revocations: createKeys().revocations },
        now,
      }),
    /Revocations metadata is required/,
  );
});
