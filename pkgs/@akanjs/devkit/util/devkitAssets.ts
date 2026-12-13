import { existsSync } from "node:fs";
import path from "node:path";

export type DevkitAsset = "templates" | "guidelines";

//? The CLI bundle puts every chunk beside its entry and copies the assets there; from source they sit at the devkit root.
export const devkitAssetDir = (asset: DevkitAsset): string => {
  const bundled = path.join(import.meta.dir, asset);
  return existsSync(bundled) ? bundled : path.resolve(import.meta.dir, "..", asset);
};
