import { expect, test } from "bun:test";
import type { Location } from "akanjs/client";
import { CsrInstances } from "./CsrInstances";
import { CsrLinkOpening } from "./CsrLinkOpening";

const at = (path: string, entryId: string, pageState: object) =>
  ({ href: `${path}?at=${entryId}`, entryId, pathRoute: { path, pageState } }) as unknown as Location;

test("another address of a page that stays mounted is not the one a link was opened over, as another tap on a tab is", () => {
  const pages: [object, boolean][] = [
    [{ transition: "none", remount: false }, true],
    [{ transition: "none", cache: true }, false],
  ];
  for (const [pageState, isLeft] of pages) {
    const [over, other] = [at("/room/:id", "a", pageState), at("/room/:id", "b", pageState)];
    CsrLinkOpening.begin(over, at("/file", "f", {}), true);
    CsrInstances.drew([{ location: over }]);
    CsrInstances.land(over, other, { isInPlace: true, isDrawn: true });
    CsrLinkOpening.returnTo(other);
    expect(!!CsrLinkOpening.backOn("a")).toBe(isLeft);
    CsrLinkOpening.returnTo(over);
    expect(CsrLinkOpening.backOn("a")).toBeUndefined();
  }
});
