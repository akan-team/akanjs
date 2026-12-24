export type BrowserVersions = Readonly<Record<"chrome" | "safari" | "firefox", number>>;

/**
 * The oldest browsers a page runs in: the ones Tailwind CSS 4 compiles its stylesheet for (`StyleAssets.prepare`).
 * `infra/test/runBrowserFloor.ts` fails when a built page file calls a built-in one of them lacks.
 */
export const BROWSER_FLOOR: BrowserVersions = { chrome: 111, safari: 16.4, firefox: 128 };
