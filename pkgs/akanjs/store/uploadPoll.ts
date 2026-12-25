import { type FetchPolicy, Logger } from "akanjs/common";
import type { ProtoLightFile } from "akanjs/constant";

const UPLOAD_POLL_INTERVAL_MS = 3000;
const UPLOAD_POLL_ATTEMPTS = 40;

export type Uploading = { [field: string]: string[] };

export const releasedUpload = (uploading: Uploading, field: string, ticket?: string): Uploading => {
  const pending = uploading[field];
  if (!pending || (ticket && !pending.includes(ticket))) return uploading;
  const { [field]: tickets = [], ...rest } = uploading;
  const left = ticket ? tickets.filter((pending) => pending !== ticket) : [];
  return left.length ? { ...rest, [field]: left } : rest;
};

export interface UploadPoll {
  files: { id: string }[];
  readName: string;
  read: (id: string, policy: FetchPolicy) => Promise<ProtoLightFile>;
  holds: (id: string) => boolean;
  land: (file: ProtoLightFile) => void;
}

export const pollUploadedFiles = ({ files, readName, read, holds, land }: UploadPoll) => {
  for (const file of files) {
    let attemptsLeft = UPLOAD_POLL_ATTEMPTS;
    let isReading = false;
    const intervalKey = setInterval(() => {
      if (isReading) return;
      void (async () => {
        if (!holds(file.id)) {
          clearInterval(intervalKey);
          return;
        }
        attemptsLeft -= 1;
        isReading = true;
        try {
          const currentFile = await read(file.id, { untilAnswered: true });
          if (!holds(currentFile.id)) {
            clearInterval(intervalKey);
            return;
          }
          land(currentFile);
          if (currentFile.status !== "uploading" || attemptsLeft <= 0) clearInterval(intervalKey);
        } catch (error) {
          if (attemptsLeft > 0) return;
          clearInterval(intervalKey);
          Logger.warn(
            `Upload poll for ${readName} ${file.id} stopped: ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          isReading = false;
        }
      })();
    }, UPLOAD_POLL_INTERVAL_MS);
  }
};
