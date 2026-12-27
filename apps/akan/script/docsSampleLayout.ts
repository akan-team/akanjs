import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LayoutCheck } from "../../../pkgs/@akanjs/devkit/workspace/layoutCheck";
import type { DocsSample } from "./docsSamples";

const samplePath = /^(app|lib)s\/([\w-]+)\/[^\s<…]+$/;

/** What `akan sync` would refuse in a workspace that holds every file the samples are titled with. */
export class DocsSampleLayout {
  static async check(samples: DocsSample[]) {
    const root = await mkdtemp(path.join(tmpdir(), "akan-docs-layout-"));
    try {
      const systems = new Map<string, { type: "app" | "lib"; name: string }>();
      for (const { title } of samples) {
        const [, type, name] = title.match(samplePath) ?? [];
        if (!name) continue;
        systems.set(`${type}s/${name}`, { type: type === "app" ? "app" : "lib", name });
        const target = path.join(root, title);
        if (path.extname(title)) await Bun.write(target, "");
        else await mkdir(target, { recursive: true });
      }
      const violations = await Promise.all(
        [...systems].map(([folder, { type, name }]) => LayoutCheck.run({ type, name, root: path.join(root, folder) })),
      );
      return violations.flat().map(({ path: refused, hint }) => ({
        sample: samples.find(({ title }) => title === refused || title.startsWith(`${refused}/`)),
        message: `\`akan sync\` refuses ${refused}: ${hint}`,
      }));
    } finally {
      await rm(root, { recursive: true });
    }
  }
}
