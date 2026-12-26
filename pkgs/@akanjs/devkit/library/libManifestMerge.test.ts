import { describe, expect, test } from "bun:test";
import type { LibSourceStamp } from "../workspace/libSource";
import type { PackageJson } from "../workspace/types";
import { LibManifestMerge } from "./libManifestMerge";

const stampOf = (version: string): LibSourceStamp => ({
  ...{ origin: "https://example.com/akanjs.git", sha: "a".repeat(40), version },
  ...{ hash: "b".repeat(32), syncedAt: "2026-01-01T00:00:00.000Z" },
});
const manifestOf = (more: Partial<PackageJson>): PackageJson => ({
  ...{ name: "@util", version: "0.0.1", description: "util" },
  ...more,
});
const from = manifestOf({ dependencies: { swiper: "1.0.0", dayjs: "1.0.0", gone: "1.0.0" } });
const to = manifestOf({ dependencies: { dayjs: "1.1.0", swiper: "1.1.0", yjs: "2.0.0" } });
const mergeOf = (ours: PackageJson, root: Record<string, string> = {}) =>
  new LibManifestMerge((dep) => root[dep]).merge(
    { ours: { ...ours, akan: { source: stampOf("1.0.0") } }, base: from, theirs: to },
    stampOf("1.1.0"),
  );

describe("LibManifestMerge", () => {
  test("a manifest nobody edited becomes the release's, key for key, under the new stamp", () => {
    const { merged, hasConflict } = mergeOf(from);
    expect(JSON.stringify(merged)).toBe(JSON.stringify({ ...to, akan: { source: stampOf("1.1.0") } }));
    expect(hasConflict).toBe(false);
  });

  test("versions `akan sync` took from the root are no edit of the app's, and its own entries stay", () => {
    const { merged, hasConflict } = mergeOf(
      manifestOf({
        description: "ours",
        dependencies: { swiper: "0.9.0", dayjs: "1.0.0", gone: "1.0.0", own: "3.0.0" },
        akan: { keepDependencies: ["own"] },
      }),
      { swiper: "0.9.0" },
    );
    expect(hasConflict).toBe(false);
    expect(merged).toEqual({
      ...manifestOf({
        description: "ours",
        dependencies: { swiper: "1.1.0", dayjs: "1.1.0", own: "3.0.0", yjs: "2.0.0" },
      }),
      akan: { source: stampOf("1.1.0") },
    });
  });

  test("a version the app and the release both changed is a conflict, set against the old release's", () => {
    const { merged, base, hasConflict } = mergeOf(
      manifestOf({ dependencies: { swiper: "5.0.0", dayjs: "1.0.0", gone: "1.0.0" } }),
    );
    expect(hasConflict).toBe(true);
    expect(merged.dependencies?.swiper).toBe("1.1.0");
    expect(base.dependencies).toEqual({ swiper: "1.0.0", dayjs: "1.0.0", gone: "1.0.0" });
    expect(base.akan).toEqual({ source: stampOf("1.0.0") });
  });
});
