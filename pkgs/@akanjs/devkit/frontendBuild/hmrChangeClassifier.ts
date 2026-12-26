import path from "node:path";
import type { ChangeKind } from "akanjs/server/buildContract";
import { DevChangePlanner } from "./devChangePlanner";

const CSS_EXTS = new Set([".css"]);

export class HmrChangeClassifier {
  classify(abs: string): ChangeKind {
    if (this.#isUninteresting(abs)) return "ignore";
    if (DevChangePlanner.isConfigFile(abs)) return "config";
    const ext = path.extname(abs).toLowerCase();
    if (CSS_EXTS.has(ext)) return "css";
    if (DevChangePlanner.isSourceFile(abs) || DevChangePlanner.isDataFile(abs)) return "code";
    return "ignore";
  }

  #isUninteresting(abs: string): boolean {
    const base = path.basename(abs);
    if (!base) return true;
    if (base.startsWith(".")) return true;
    if (base.endsWith("~") || base.endsWith(".swp") || base.endsWith(".swx") || base.endsWith(".tmp")) return true;
    if (abs.includes(`${path.sep}node_modules${path.sep}`)) return true;
    if (abs.includes(`${path.sep}.akan${path.sep}`)) return true;
    return false;
  }
}
