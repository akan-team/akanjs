import fs from "node:fs";

export class GeneratedEntry {
  //? A build writes one file per entry for each of its bundles, nearly all as the last one left them, and a write costs
  //? many times what a read does.
  static write(file: string, source: string): void {
    if (GeneratedEntry.#read(file) !== source) fs.writeFileSync(file, source);
  }

  static #read(file: string): string | null {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return null;
    }
  }
}
