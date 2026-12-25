import { isRecord } from "akanjs/common";
import { LibSource, type LibSourceStamp } from "../workspace/libSource";
import type { PackageJson } from "../workspace/types";

type Json = Record<string, unknown>;

interface Sides {
  ours: Json;
  base: Json;
  theirs: Json;
}

export interface MergedManifest {
  merged: PackageJson;
  /** What the merged manifest is set against: the app's own, but the old release's value where both changed a key. */
  base: PackageJson;
  hasConflict: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

//* `akan sync` writes the root's versions into a library's manifest, so its lines differ from the release's in most
//* workspaces, and a merge by lines would find a conflict in each of them.
export class LibManifestMerge {
  static readonly #dependencyMaps = ["dependencies", "devDependencies"];
  readonly #rootVersionOf: (dep: string) => string | undefined;
  #hasConflict = false;

  constructor(rootVersionOf: (dep: string) => string | undefined) {
    this.#rootVersionOf = rootVersionOf;
  }

  static withoutStamp(manifest: PackageJson): Json {
    const { [LibSource.manifestKey]: akan, ...rest } = manifest;
    const { source: _source, ...kept } = isRecord(akan) ? akan : {};
    return Object.keys(kept).length ? { ...rest, [LibSource.manifestKey]: kept } : rest;
  }

  merge(
    manifests: { ours: PackageJson; base: PackageJson; theirs: PackageJson },
    stamp: LibSourceStamp,
  ): MergedManifest {
    const sides: Sides = {
      ours: LibManifestMerge.withoutStamp(manifests.ours),
      base: LibManifestMerge.withoutStamp(manifests.base),
      theirs: LibManifestMerge.withoutStamp(manifests.theirs),
    };
    this.#hasConflict = false;
    const { merged, base } = same(sides.ours, sides.base)
      ? { merged: sides.theirs, base: sides.ours }
      : this.#mergeKeys(sides, "");
    return {
      merged: LibManifestMerge.#stamped(merged, stamp),
      base: LibManifestMerge.#stamped(base, LibManifestMerge.#stampOf(manifests.ours)),
      hasConflict: this.#hasConflict,
    };
  }

  #mergeKeys({ ours, base, theirs }: Sides, parent: string): { merged: Json; base: Json } {
    const merged: Json = {};
    const shown: Json = {};
    const put = (target: Json, key: string, value: unknown) => {
      if (value !== undefined) target[key] = value;
    };
    for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
      const [mine, before, next] = [ours[key], base[key], theirs[key]];
      if (isRecord(mine) && isRecord(next)) {
        const inner = this.#mergeKeys({ ours: mine, base: isRecord(before) ? before : {}, theirs: next }, key);
        put(merged, key, inner.merged);
        put(shown, key, inner.base);
        continue;
      }
      const keepsMine = same(mine, next) || same(before, next);
      const isFree = keepsMine || same(mine, before) || this.#isSynced(parent, key, mine);
      if (!isFree) this.#hasConflict = true;
      put(merged, key, keepsMine ? mine : next);
      put(shown, key, isFree ? mine : before);
    }
    return { merged, base: shown };
  }

  #isSynced(parent: string, key: string, mine: unknown) {
    return LibManifestMerge.#dependencyMaps.includes(parent) && !!mine && this.#rootVersionOf(key) === mine;
  }

  static #stampOf(manifest: PackageJson) {
    const akan = manifest[LibSource.manifestKey];
    return isRecord(akan) ? (akan.source as LibSourceStamp | undefined) : undefined;
  }

  static #stamped(manifest: Json, source: LibSourceStamp | undefined) {
    const akan = manifest[LibSource.manifestKey];
    const stamped: Json = source
      ? { ...manifest, [LibSource.manifestKey]: { ...(isRecord(akan) ? akan : {}), source } }
      : manifest;
    return stamped as PackageJson;
  }
}
