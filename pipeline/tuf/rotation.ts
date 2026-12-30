import {
  type TufRoot,
  signTuf,
  signTufWithKeys,
  signedEnvelopeSchema,
  tufKeyFromPrivate,
  tufRevocationsSchema,
  tufRootSchema,
  verifyRootUpdate,
  verifyTufRole,
} from "#pipeline/tuf/metadata";
import { appendRevocation } from "#pipeline/tuf/revocations";

export const tufRoles = ["root", "targets", "snapshot", "timestamp", "revocations"] as const;

export type TufRoleName = (typeof tufRoles)[number];

const rootLifetimeDays = 5 * 365;

export interface RotateTufKeysOptions {
  rootEnvelope: unknown;
  revocationsEnvelope?: unknown;
  oldRootKey: string;
  newRoleKeys: Partial<Record<TufRoleName, string>>;
  now?: Date;
}

export function rotateTufKeys({
  rootEnvelope: rootEnvelopeValue,
  revocationsEnvelope: revocationsEnvelopeValue,
  oldRootKey,
  newRoleKeys,
  now = new Date(),
}: RotateTufKeysOptions) {
  const rootEnvelope = signedEnvelopeSchema.parse(rootEnvelopeValue);
  const root = tufRootSchema.parse(rootEnvelope.signed);
  verifyTufRole(root, "root", rootEnvelope, { now });

  const rotatedRoles = tufRoles.filter((role) => newRoleKeys[role] !== undefined);

  if (rotatedRoles.length === 0) {
    throw new Error("At least one role key must be provided");
  }

  const keys: TufRoot["keys"] = {};
  const roles = { ...root.roles };

  for (const role of tufRoles) {
    const newKeyPem = newRoleKeys[role];

    if (newKeyPem !== undefined) {
      const key = tufKeyFromPrivate(newKeyPem);

      keys[key.keyid] = key.value;
      roles[role] = { keyids: [key.keyid], threshold: 1 };
    } else {
      for (const keyid of root.roles[role].keyids) {
        const key = root.keys[keyid];

        if (!key) {
          throw new Error(`Root metadata is missing the public key for ${role}`);
        }

        keys[keyid] = key;
      }
    }
  }

  const expires = Math.max(
    Date.parse(root.expires),
    now.getTime() + rootLifetimeDays * 24 * 60 * 60 * 1000,
  );

  const nextRoot = tufRootSchema.parse({
    ...root,
    version: root.version + 1,
    expires: new Date(expires).toISOString(),
    keys,
    roles,
  });
  const signingKeys = [oldRootKey];

  if (newRoleKeys.root !== undefined) {
    const newRootKeyId = tufKeyFromPrivate(newRoleKeys.root).keyid;
    const oldRootKeyId = tufKeyFromPrivate(oldRootKey).keyid;

    if (newRootKeyId !== oldRootKeyId) {
      signingKeys.push(newRoleKeys.root);
    }
  }

  const nextRootEnvelope = signTufWithKeys(nextRoot, signingKeys);

  verifyRootUpdate(root, nextRootEnvelope, now);

  let nextRevocationsEnvelope: ReturnType<typeof signTuf> | undefined;

  if (revocationsEnvelopeValue !== undefined) {
    const revocationsEnvelope = signedEnvelopeSchema.parse(revocationsEnvelopeValue);
    verifyTufRole(root, "revocations", revocationsEnvelope, { now, allowExpired: true });

    const revocations = tufRevocationsSchema.parse(revocationsEnvelope.signed);

    if (newRoleKeys.revocations !== undefined) {
      const nextRevocations = appendRevocation(revocations, undefined, now);

      nextRevocationsEnvelope = signTuf(nextRevocations, newRoleKeys.revocations);
    } else {
      if (Date.parse(revocations.expires) <= now.getTime()) {
        throw new Error("Revocations metadata is expired; renew it or rotate the revocations key");
      }

      nextRevocationsEnvelope = revocationsEnvelope;
    }

    verifyTufRole(nextRoot, "revocations", nextRevocationsEnvelope, { now });
  } else if (newRoleKeys.revocations !== undefined) {
    throw new Error("Revocations metadata is required when rotating the revocation key");
  }

  return {
    root: nextRootEnvelope,
    ...(newRoleKeys.revocations !== undefined && nextRevocationsEnvelope
      ? { revocations: nextRevocationsEnvelope }
      : {}),
    rotatedRoles,
  };
}
