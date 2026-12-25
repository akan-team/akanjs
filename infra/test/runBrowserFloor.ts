import path from "node:path";
import { BROWSER_FLOOR } from "@akanjs/devkit/frontendBuild/browserFloor";
import { SsrInlineScripts } from "../../pkgs/akanjs/server/shared/ssrInlineScripts";
import { type AllowedUse, FloorReport } from "./browserFloor/FloorReport";
import { PageFiles } from "./browserFloor/PageFiles";

/**
 * Fails when a page file of a built app uses a built-in that a browser at the floor lacks (`BROWSER_FLOOR` in
 * `@akanjs/devkit/frontendBuild/browserFloor`).
 *
 *   bun run testBrowserFloor                  apps/minimal and apps/akan, each built before
 *   bun run testBrowserFloor --apps=minimal   some of them
 *
 * A use the scan cannot see is guarded goes into infra/test/browserFloor/allowlist.json with the reason; an entry no
 * use matches any more fails too.
 */
const root = path.resolve(import.meta.dir, "../..");
const named = process.argv.find((arg) => arg.startsWith("--apps="))?.slice("--apps=".length);
const apps = named ? named.split(",") : ["minimal", "akan"];
const { allowed } = (await Bun.file(path.join(import.meta.dir, "browserFloor", "allowlist.json")).json()) as {
  allowed: AllowedUse[];
};
const report = new FloorReport(BROWSER_FLOOR, allowed);
report.scan("inline scripts", new Map([["/ssr/bootstrap.js", SsrInlineScripts.bootstrap]]));
for (const app of apps) report.scan(app, await PageFiles.of(path.join(root, "dist", "apps", app), app));
console.info(report.lines({ isWhole: !named }).join("\n"));
process.exit(report.isFailed({ isWhole: !named }) ? 1 : 0);
