import { getEnv } from "../../base/baseEnv";
import { isEnvEnabled } from "../serverEnv";
import { OpsCommandError } from "./opsCommandError";
import type { SnapshotEncryptor } from "./sqliteSnapshot";

export class SnapshotKey {
  //* Outside local operation the upload carries the whole database to a URL the caller chose, so cleartext is opt-in.
  static async encryptor(allowPlaintext: boolean, warn: (message: string) => void): Promise<SnapshotEncryptor | null> {
    if (process.env.AKAN_BACKUP_RECIPIENT?.trim()) {
      const { AgeEncryption } = await import("./ageEncryption");
      return await AgeEncryption.fromEnv();
    }
    if (getEnv().operationMode === "local") return null;
    if (!allowPlaintext && !isEnvEnabled("AKAN_BACKUP_PLAINTEXT"))
      throw new OpsCommandError(
        "plaintextRefused",
        "AKAN_BACKUP_RECIPIENT is unset; set it to an age recipient, or allow an unencrypted snapshot with --allow-plaintext or AKAN_BACKUP_PLAINTEXT=1",
      );
    warn("AKAN_BACKUP_RECIPIENT is unset, so this snapshot is not encrypted");
    return null;
  }
}
