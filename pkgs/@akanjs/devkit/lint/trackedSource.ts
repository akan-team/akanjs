import { readdir } from "node:fs/promises";
import path from "node:path";

//* The files of a workspace the formatter and the commit hook reach: tracked, or untracked and not git-ignored, with
//* a directory walk (minus dot folders, node_modules and dist) where there is no git repository.
export class TrackedSource {
  static async files(root: string, extensions: string[]) {
    const listed = Bun.spawnSync(
      [
        "git",
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ...extensions.map((extension) => `*.${extension}`),
      ],
      { cwd: root, stdout: "pipe", stderr: "ignore" },
    );
    if (listed.exitCode === 0) return [...new Set(listed.stdout.toString().split("\0").filter(Boolean))];
    const pattern = `**/*.{${extensions.join(",")}}`;
    const matches = new Bun.Glob(pattern);
    const files: string[] = [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") continue;
      if (entry.isFile() && matches.match(entry.name)) files.push(entry.name);
      if (!entry.isDirectory()) continue;
      for await (const name of matches.scan({ cwd: path.join(root, entry.name) }))
        files.push(`${entry.name}/${name.replaceAll("\\", "/")}`);
    }
    return files;
  }
}
