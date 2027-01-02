import type { AkanHeadSnapshotNode, AkanHeadSnapshotV1 } from "../csrTypes";

// A page writes these once; any other link (a stylesheet, a preload) accumulates down the chain.
const singletonLinkRels = ["canonical", "manifest", "icon", "shortcut icon", "apple-touch-icon", "mask-icon"];
const imageKeys = ["meta:property:og:image", "meta:name:twitter:image", "meta:property:twitter:image"];

export const headTagKey = (tag: string, props: Record<string, unknown>): string | null => {
  if (tag === "title" || tag === "base") return tag;
  if (tag === "meta") {
    if (props.charSet !== undefined || props.charset !== undefined) return "meta:charset";
    for (const attr of ["name", "property", "httpEquiv", "itemProp"]) {
      const value = props[attr];
      if (typeof value === "string" && value) return `meta:${attr}:${value.toLowerCase()}`;
    }
    return null;
  }
  if (tag !== "link" || typeof props.rel !== "string") return null;
  const rel = props.rel.toLowerCase();
  if (singletonLinkRels.includes(rel)) return `link:${rel}`;
  const hrefLang = props.hrefLang ?? props.hreflang;
  if (rel === "alternate" && typeof hrefLang === "string") return `link:alternate:${hrefLang.toLowerCase()}`;
  return null;
};

export const keepDeepest = <T>(levels: T[][], keyOf: (item: T) => string | null) => {
  const owner = new Map<string, number>();
  levels.forEach((items, level) => {
    for (const item of items) {
      const key = keyOf(item);
      if (key) owner.set(key, level);
    }
  });
  return levels.flatMap((items, level) =>
    items
      .map((item, idx) => ({ item, level, idx }))
      .filter(({ item }) => {
        const key = keyOf(item);
        if (!key) return true;
        const imageOwner = imageKeys.find((imageKey) => key.startsWith(`${imageKey}:`));
        return owner.get(key) === level && (!imageOwner || (owner.get(imageOwner) ?? level) <= level);
      }),
  );
};

/** The heads of a chain of levels as data, root first: all a page in the browser needs of `RouteHead`. */
export const mergeHeadSnapshots = (levels: AkanHeadSnapshotNode[][]): AkanHeadSnapshotV1 => {
  const kept = keepDeepest(levels, ({ tag, attrs }) => headTagKey(tag, attrs ?? {}));
  return { version: 1, nodes: kept.map(({ item }) => item) };
};
