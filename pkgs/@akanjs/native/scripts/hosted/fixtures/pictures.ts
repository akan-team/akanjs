import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Fixture, run } from "../fixture.ts";

const LINUX_FOLDER = join(homedir(), "akan-selftest-pictures");
const PNG = "89504e470d0a1a0a";

const folder = async () =>
  process.platform === "win32"
    ? (await run(["powershell", "-NoProfile", "-Command", "[Environment]::GetFolderPath('MyPictures')"])).trim()
    : LINUX_FOLDER;

/** The Pictures folder is the system's to name: on Linux it is put where nobody would guess it. */
export default {
  platforms: ["linux", "win32"],
  async prepare() {
    if (process.platform === "linux") {
      mkdirSync(join(homedir(), ".config"), { recursive: true });
      writeFileSync(join(homedir(), ".config/user-dirs.dirs"), 'XDG_PICTURES_DIR="$HOME/akan-selftest-pictures"\n');
    }
    return { AKAN_NATIVE_PUBLIC_SELFTEST_PICTURES: "1" };
  },
  async verify() {
    const dir = await folder();
    const saved = readdirSync(dir).filter((name) => /\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( 2)?\.png$/.test(name));
    if (saved.length !== 2) throw new Error(`${dir} holds ${saved.join(", ") || "no picture"}, not two`);
    for (const name of saved)
      if (readFileSync(join(dir, name)).subarray(0, 8).toString("hex") !== PNG) throw new Error(`${name} is no PNG`);
    return `${dir}: ${saved.join(", ")}`;
  },
} satisfies Fixture;
