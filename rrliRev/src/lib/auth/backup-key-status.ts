/**
 * Status of a user's emergency backup key, as shown in Settings -> Security.
 * Never contains the key or its hash: only whether one is active and when it was
 * generated or last used.
 */
export type BackupKeyStatus = {
  hasBackupKey: boolean;
  generatedAt: string | null;
  usedAt: string | null;
};

export type BackupKeyState =
  /** No key was ever generated. */
  | "not_set_up"
  /** An active key exists and no key has been used yet. */
  | "active_unused"
  /** An active key exists; an earlier key was used for a recovery and then replaced. */
  | "active_after_use"
  /** The last key was used for a recovery and no new key has been generated. */
  | "used";

export function toBackupKeyStatus(input: {
  hasBackupKey?: boolean | null;
  generatedAt?: string | null;
  usedAt?: string | null;
}): BackupKeyStatus {
  return {
    hasBackupKey: Boolean(input.hasBackupKey),
    generatedAt: input.generatedAt || null,
    usedAt: input.usedAt || null,
  };
}

export function getBackupKeyState(status: BackupKeyStatus): BackupKeyState {
  if (status.hasBackupKey) {
    return status.usedAt ? "active_after_use" : "active_unused";
  }
  return status.usedAt ? "used" : "not_set_up";
}
