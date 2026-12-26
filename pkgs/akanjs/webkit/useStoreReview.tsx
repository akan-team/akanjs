"use client";
import { desktopPlatform, nativePlatform, storage } from "akanjs/client";

//* Apple shows its sheet at most three times in 365 days and never says whether it did, so a third of that year has to
//* pass before the next question, and a version is asked about once.
const defaultMinDays = 122;
const dayMs = 86_400_000;
const lastAskKey = "akan:store-review";

//? Loaded on first use: a static import puts @akanjs/native/core on every web page that renders `useStoreReview`.
const loadStoreReview = async () => (await import("akanjs/client/native/store-review")).storeReview;
const loadOpener = async () => (await import("akanjs/client/native/opener")).opener;
const appInfo = async () => await (await import("akanjs/client/native/app")).app.getInfo();

export interface StoreReviewOptions {
  /** The number in the app's App Store address. Without it there is no page to open on Apple devices. */
  appStoreId?: string;
  /** The app's Store ID in Microsoft's Partner Center, such as `9WZDNCRFHVJL`. Without it there is no page on Windows. */
  microsoftStoreId?: string;
  /** Asks on Android, where the sheet comes only with a library of Google Play that the app adds in its own plugin. */
  ask?: () => Promise<unknown>;
}

export interface AskForReviewOptions {
  /** Days between two questions. `0` asks every time, also about the same version, to see the sheet in development. */
  minDays?: number;
}

interface LastAsk {
  version: string;
  at: number;
}

const lastAsk = async (): Promise<LastAsk | null> => {
  try {
    const { version, at } = JSON.parse((await storage.getItem(lastAskKey)) ?? "null") as LastAsk;
    return { version, at };
  } catch {
    return null;
  }
};

const isTooSoon = (last: LastAsk | null, version: string, minDays: number) =>
  !!last && minDays > 0 && (last.version === version || Date.now() - last.at < minDays * dayMs);

const appStorePage = (appStoreId: string) => `https://apps.apple.com/app/id${appStoreId}?action=write-review`;
const microsoftStorePage = (storeId: string) => `https://apps.microsoft.com/detail/${storeId}`;
//? A debug build installs under its app id + ".debug", which no store knows.
const googlePlayPage = (appId: string) =>
  `https://play.google.com/store/apps/details?id=${appId.replace(/\.debug$/, "")}`;

//? A desktop app has the sheet only from the store: one from a folder or an installer is told UNSUPPORTED.
const askDesktopStore = async (): Promise<{ asked: boolean }> => {
  const storeReview = await loadStoreReview();
  if (!storeReview.isSupported("request")) return { asked: false };
  return await storeReview.request().catch((error: unknown) => {
    if ((error as { code?: unknown } | null)?.code === "UNSUPPORTED") return { asked: false };
    throw error;
  });
};

//? The Store app writes a review, its web page only shows the app: the page is for an app without the plugin.
const openMicrosoftStore = async (productId: string) => {
  const storeReview = await loadStoreReview();
  if (storeReview.isSupported("openPage")) await storeReview.openPage({ productId });
  else await (await loadOpener()).openUrl({ url: microsoftStorePage(productId) });
};

//? An effect that runs twice, or two places that ask at once, are one question.
let asking: Promise<{ asked: boolean }> | null = null;

/** Asks for a review in the store's own sheet, and opens the app's store page for a "Rate us" button. */
export const useStoreReview = ({ appStoreId, microsoftStoreId, ask }: StoreReviewOptions = {}) => {
  const platform = nativePlatform() ?? desktopPlatform();
  const isApple = platform === "ios" || platform === "macos";
  const canAsk = isApple || platform === "windows" || (platform === "android" && !!ask);
  const canOpenStorePage =
    platform === "android" || (isApple && !!appStoreId) || (platform === "windows" && !!microsoftStoreId);

  const askStore = async (): Promise<{ asked: boolean }> => {
    if (platform === "ios") return await (await loadStoreReview()).request();
    if (platform !== "android") return await askDesktopStore();
    await ask?.();
    return { asked: true };
  };

  const askUnlessTooSoon = async (minDays: number) => {
    const { version } = await appInfo();
    if (isTooSoon(await lastAsk(), version, minDays)) return { asked: false };
    const answer = await askStore();
    if (answer.asked) await storage.setItem(lastAskKey, JSON.stringify({ version, at: Date.now() } satisfies LastAsk));
    return answer;
  };

  /** `asked` tells that the store was asked, never that a sheet was shown: no store says so. */
  const askForReview = async ({ minDays = defaultMinDays }: AskForReviewOptions = {}) => {
    if (!canAsk) return { asked: false };
    asking ??= askUnlessTooSoon(minDays).finally(() => {
      asking = null;
    });
    return await asking;
  };

  const openStorePage = async (): Promise<{ opened: boolean }> => {
    if (!canOpenStorePage) return { opened: false };
    if (platform === "windows" && microsoftStoreId) {
      await openMicrosoftStore(microsoftStoreId);
      return { opened: true };
    }
    const url = isApple && appStoreId ? appStorePage(appStoreId) : googlePlayPage((await appInfo()).id);
    await (await loadOpener()).openUrl({ url });
    return { opened: true };
  };

  return { askForReview, openStorePage, canOpenStorePage };
};
