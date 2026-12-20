import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Logger } from "akanjs/common";
import { envPositiveNumber } from "../serverEnv";
import { OpsJobs } from "./opsJobs";
import { SnapshotCaptureError } from "./snapshotCaptureError";
import type { SnapshotJobState, SnapshotUploadUrls } from "./snapshotTypes";
import type { SnapshotCapture } from "./sqliteSnapshot";

export interface SnapshotJobRequest {
  id: string;
  includeSolid: boolean;
  uploadUrls: SnapshotUploadUrls;
}

export interface SnapshotJobsOptions {
  capture: (request: SnapshotJobRequest) => Promise<SnapshotCapture>;
  snapshotDir: string;
  keep?: number;
  fetcher?: typeof fetch;
  uploadAttempts?: number;
  retryDelayMs?: number;
}

export class SnapshotJobs {
  static readonly uploadTimeoutMs = 30 * 60_000;

  readonly #logger = new Logger("SnapshotJobs");
  readonly #jobs = new OpsJobs<SnapshotJobState>("SnapshotJobs", "Snapshot");
  readonly #options: Required<Omit<SnapshotJobsOptions, "capture">> & Pick<SnapshotJobsOptions, "capture">;

  constructor({
    keep = envPositiveNumber("AKAN_OPS_SNAPSHOT_KEEP", { integer: true }) ?? 2,
    fetcher = fetch,
    uploadAttempts = 3,
    retryDelayMs = 2_000,
    ...options
  }: SnapshotJobsOptions) {
    this.#options = { ...options, keep: Math.max(1, keep || 1), fetcher, uploadAttempts, retryDelayMs };
  }

  get(id: string) {
    return this.#jobs.get(id);
  }

  start(request: SnapshotJobRequest): SnapshotJobState | "busy" | "exists" {
    const job: SnapshotJobState = { id: request.id, status: "running", startedAt: new Date().toISOString() };
    return this.#jobs.start(job, (running) => this.#run(running, request));
  }

  async idle() {
    await this.#jobs.idle();
  }

  async #run(job: SnapshotJobState, request: SnapshotJobRequest) {
    const capture = await this.#options.capture(request);
    if (!capture.manifest.encryption)
      this.#logger.warn(`Snapshot ${job.id} is not encrypted: AKAN_BACKUP_RECIPIENT is unset`);
    job.manifest = capture.manifest;
    job.status = "uploading";
    for (const file of capture.manifest.files) {
      const url = file.role === "main" ? request.uploadUrls.main : request.uploadUrls.solid;
      const filePath = capture.paths[file.role];
      if (!url || !filePath) throw new SnapshotCaptureError("noUploadUrl", `No upload URL for the ${file.role} file`);
      await this.#put(url, Bun.file(filePath), "application/octet-stream", file.name);
    }
    //* Last on purpose: the control plane reads a visible manifest as "every file it names is already there".
    await this.#put(request.uploadUrls.manifest, Bun.file(capture.manifestPath), "application/json", "manifest");
    job.status = "done";
    await this.#prune();
  }

  async #put(url: string, body: Blob, contentType: string, label: string) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.#options.uploadAttempts; attempt++) {
      try {
        const res = await this.#options.fetcher(url, {
          method: "PUT",
          body,
          headers: { "content-type": contentType, "content-length": String(body.size) },
          signal: AbortSignal.timeout(SnapshotJobs.uploadTimeoutMs),
        });
        if (res.ok) return;
        lastError = new SnapshotCaptureError("uploadFailed", `upload of ${label} answered ${res.status}`);
        //* A 4xx is a refused presigned URL (expired, wrong signature); retrying it only burns the edge's uplink.
        if (res.status < 500) break;
      } catch (error) {
        lastError = error;
      }
      if (attempt < this.#options.uploadAttempts)
        await new Promise((resolve) => setTimeout(resolve, this.#options.retryDelayMs * attempt));
    }
    throw lastError instanceof Error
      ? lastError
      : new SnapshotCaptureError("uploadFailed", `upload of ${label} failed`);
  }

  //* Keeps the newest few on disk as the edge's own fallback copy, for the stretch its uplink or the bucket is down.
  async #prune() {
    const dir = this.#options.snapshotDir;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const dated = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map(async (entry) => {
          const full = path.join(dir, entry.name);
          const manifest = await stat(path.join(full, "manifest.json")).catch(() => null);
          return manifest ? { full, mtime: manifest.mtimeMs } : null;
        }),
    );
    const snapshots = dated
      .filter((entry): entry is { full: string; mtime: number } => !!entry)
      .sort((a, b) => b.mtime - a.mtime);
    for (const stale of snapshots.slice(this.#options.keep)) await rm(stale.full, { recursive: true, force: true });
  }
}
