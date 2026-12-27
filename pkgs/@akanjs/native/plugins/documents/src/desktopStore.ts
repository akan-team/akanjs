import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { KEPT_DOCUMENTS } from "./common.ts";

export interface StoredDocument {
  id: string;
  path: string;
  mime: string;
  account?: string;
}

/** Where the person's documents lie, the last one opened first. */
export class DesktopDocumentStore {
  readonly #file: string | null;
  #account: string | null = null;
  #documents: StoredDocument[] = [];

  /** `file` null: nothing is read or written, for an app the system gives a file until it is closed. */
  constructor(file: string | null) {
    this.#file = file;
    if (!file || !existsSync(file)) return;
    try {
      const { account, documents } = JSON.parse(readFileSync(file, "utf8")) as {
        account?: string;
        documents: StoredDocument[];
      };
      this.#account = account ?? null;
      this.#documents = documents;
    } catch (error) {
      console.warn(`[akan-native] ${file} is unreadable, starting empty`, error);
    }
  }

  list(): StoredDocument[] {
    const paths = new Set<string>();
    return this.#documents.filter((one) => this.#isMine(one) && !paths.has(one.path) && paths.add(one.path));
  }

  find(id: string): StoredDocument | undefined {
    return this.#documents.find((one) => one.id === id && this.#isMine(one));
  }

  add(path: string, mime: string, account: string | null): StoredDocument | undefined {
    if (account !== null && account !== this.#account) return undefined;
    const owner = this.#account;
    const known = this.#documents.find((one) => one.path === path && (one.account ?? null) === owner);
    return this.#putFirst(known ?? { id: randomUUID(), path, mime, ...(owner ? { account: owner } : {}) });
  }

  opened(document: StoredDocument) {
    if (this.#documents.includes(document)) this.#putFirst(document);
  }

  setAccount(account: string | null) {
    const unclaimed = account ? this.#documents.filter((one) => !one.account) : [];
    if (account === this.#account && !unclaimed.length) return;
    this.#account = account;
    for (const one of unclaimed) Object.assign(one, { account });
    this.#save();
  }

  /** What came while nobody was signed in stays for who signs in next. */
  forget() {
    this.#documents = this.#documents.filter((one) => !one.account);
    //? A full disk still deletes: a shorter list written there would leave the last person's.
    if (this.#file) rmSync(this.#file, { force: true });
    if (this.#documents.length) this.#save();
  }

  #isMine({ account }: StoredDocument) {
    return (account ?? null) === this.#account;
  }

  #putFirst(document: StoredDocument) {
    if (this.#documents[0] === document) return document;
    this.#documents = [document, ...this.#documents.filter((one) => one !== document)].slice(0, KEPT_DOCUMENTS);
    this.#save();
    return document;
  }

  #save() {
    if (!this.#file) return;
    const next = `${this.#file}.next`;
    const account = this.#account ? { account: this.#account } : {};
    writeFileSync(next, JSON.stringify({ v: 1, ...account, documents: this.#documents }), { mode: 0o600 });
    renameSync(next, this.#file);
  }
}
