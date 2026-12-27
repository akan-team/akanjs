import { readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { invalidArgs } from "../../../packages/core/src/args.ts";
import { noticePicturesDir } from "../../../packages/desktop/src/notifications.ts";
import { makePrivateDir } from "../../../packages/desktop/src/paths.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { drawnFile } from "./picture.ts";

type Folder = Pick<DesktopContext, "appLocalDataDir">;

const filesIn = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * The pictures of notifications as files, which the system opens as it shows one: later, and again in its list. macOS
 * takes the file into a store of its own; Windows and Linux leave it where it is.
 */
export class DesktopPictures {
  /** Of one id: the picture of the notification that is shown, and of the one to come. */
  static readonly #mostOfOne = 2;
  /** Written for a notification the shell does not have yet. */
  readonly #waiting = new Set<string>();

  /** The picture's file: address, for the shell. */
  write(ctx: Folder, id: number, address: string): string {
    const drawn = drawnFile(address);
    if (!drawn) throw invalidArgs("schedule: imageUrl must be the picture the page draws");
    const bytes = Buffer.from(drawn.base64, "base64");
    const dir = makePrivateDir(noticePicturesDir(ctx));
    //? A name of its own for each picture: Windows goes on showing the first it read under an address.
    const name = `${id}-${Bun.hash(bytes).toString(36)}.${drawn.extension}`;
    const path = join(dir, name);
    this.#waiting.add(name);
    writeFileSync(path, bytes, { mode: 0o600 });
    //? An app from an .msix writes to another folder than it names, and the system reads this one.
    return pathToFileURL(realpathSync.native(path)).href;
  }

  /** The shell has the notifications these were written for, or refused them. */
  handedOver(addresses: string[]): void {
    for (const address of addresses) this.#waiting.delete(address.slice(address.lastIndexOf("/") + 1));
  }

  /** Removes the pictures of notifications that neither wait nor are shown. */
  async tidy(ctx: Folder, idsInUse: () => Promise<number[]>): Promise<void> {
    const dir = noticePicturesDir(ctx);
    //? Before the ids: a file of another call may be handed over while the shell looks them up, and is in none of them.
    const files = filesIn(dir).filter((name) => !this.#waiting.has(name));
    if (!files.length) return;
    const ids = new Set((await idsInUse()).map(String));
    const byId = Map.groupBy(files, (name) => name.slice(0, name.lastIndexOf("-")));
    for (const [id, names] of byId) {
      const newest = names
        .map((name) => ({
          path: join(dir, name),
          at: statSync(join(dir, name), { throwIfNoEntry: false })?.mtimeMs ?? 0,
        }))
        .sort((a, b) => b.at - a.at);
      for (const { path } of ids.has(id) ? newest.slice(DesktopPictures.#mostOfOne) : newest)
        rmSync(path, { force: true });
    }
  }
}
