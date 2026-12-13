import path from "node:path";
import type { ClientManifest } from "../artifact";
import type { SsrManifest } from "../shared/ssrTypes";

const outletId = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
const outletModule = path.join(import.meta.dir, "rscSegmentOutlet.tsx");
const outletExports = ["AkanSegmentOutlet", "AkanRouteHead"];

export const outletClientManifest: ClientManifest = Object.fromEntries(
  outletExports.map((name) => [`${outletId}#${name}`, { id: outletId, chunks: [], name }]),
);

export const outletSsrModuleMap: SsrManifest["moduleMap"] = {
  [outletId]: Object.fromEntries(
    outletExports.map((name) => [name, { id: outletModule, chunks: [outletModule, outletModule], name }]),
  ),
};
