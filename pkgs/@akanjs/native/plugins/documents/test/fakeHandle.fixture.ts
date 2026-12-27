import type { FileHandle } from "../src/webDocuments.ts";

let time = 1;

/** A file on the person's disk as a browser hands it over. */
export class FakeHandle {
  readonly kind = "file";
  text: string;
  changedAt = time++;
  isThere = true;
  rights: Record<"read" | "readwrite", PermissionState> = { read: "granted", readwrite: "granted" };
  /** What the person answers when the browser asks. */
  answer: PermissionState = "granted";
  asked: string[] = [];
  onWrite: () => void = () => undefined;

  constructor(
    readonly name: string,
    text: string,
  ) {
    this.text = text;
  }

  /** Another app saves the file. */
  change(text: string) {
    this.text = text;
    this.changedAt = time++;
  }

  async getFile() {
    if (!this.isThere) throw new DOMException("no such file", "NotFoundError");
    return new File([this.text], this.name, { type: "text/plain", lastModified: this.changedAt });
  }

  async createWritable() {
    let next = "";
    return {
      write: async (content: Uint8Array) => {
        this.onWrite();
        next += new TextDecoder().decode(content);
      },
      close: async () => this.change(next),
      abort: async () => undefined,
    };
  }

  async isSameEntry(other: unknown) {
    return other === this;
  }

  async queryPermission({ mode }: { mode: "read" | "readwrite" }) {
    return this.rights[mode];
  }

  async requestPermission({ mode }: { mode: "read" | "readwrite" }) {
    this.asked.push(mode);
    this.rights[mode] = this.answer;
    return this.answer;
  }
}

export const asHandle = (handle: FakeHandle) => handle as unknown as FileHandle;
