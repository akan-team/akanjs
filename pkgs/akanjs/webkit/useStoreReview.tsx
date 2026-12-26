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
//? A debug build installs under its app id + ".debug", which no store knows.
const googlePlayPage = (appId: string) =>
  `https://play.google.com/store/apps/details?id=${appId.replace(/\.debug$/, "")}`;

//? An effect that runs twice, or two places that ask at once, are one question.
let asking: Promise<{ asked: boolean }> | null = null;

/** Asks for a review in the store's own sheet, and opens the app's store page for a "Rate us" button. */
export const useStoreReview = ({ appStoreId, ask }: StoreReviewOptions = {}) => {
  const platform = nativePlatform() ?? desktopPlatform();
  const isApple = platform === "ios" || platform === "macos";
  const canOpenStorePage = platform === "android" || (isApple && !!appStoreId);

  const askStore = async (): Promise<{ asked: boolean }> => {
    if (platform === "ios") return await (await loadStoreReview()).request();
    if (platform !== "android" || !ask) return { asked: false };
    await ask();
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
    if (platform !== "ios" && !(platform === "android" && ask)) return { asked: false };
    asking ??= askUnlessTooSoon(minDays).finally(() => {
      asking = null;
    });
    return await asking;
  };

  const openStorePage = async (): Promise<{ opened: boolean }> => {
    if (!canOpenStorePage) return { opened: false };
    const url = isApple && appStoreId ? appStorePage(appStoreId) : googlePlayPage((await appInfo()).id);
    await (await loadOpener()).openUrl({ url });
    return { opened: true };
  };

  return { askForReview, openStorePage, canOpenStorePage };
};
