import { type FetchPolicy, Logger } from "akanjs/common";
import type { ProtoLightFile } from "akanjs/constant";

//* A small file is ready within a moment, a video after minutes.
const UPLOAD_POLL_WAITS_MS = [300, 1000, 1700];
const UPLOAD_POLL_INTERVAL_MS = 3000;
const UPLOAD_POLL_ATTEMPTS = 42;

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
    let attempts = 0;
    const askLater = () => setTimeout(() => void ask(), UPLOAD_POLL_WAITS_MS[attempts] ?? UPLOAD_POLL_INTERVAL_MS);
    const ask = async () => {
      if (!holds(file.id)) return;
      attempts += 1;
      try {
        const currentFile = await read(file.id, { untilAnswered: true });
        if (!holds(currentFile.id)) return;
        land(currentFile);
        if (currentFile.status === "uploading" && attempts < UPLOAD_POLL_ATTEMPTS) askLater();
      } catch (error) {
        if (attempts < UPLOAD_POLL_ATTEMPTS) askLater();
        else
          Logger.warn(
            `Upload poll for ${readName} ${file.id} stopped: ${error instanceof Error ? error.message : String(error)}`,
          );
      }
    };
    askLater();
  }
};
