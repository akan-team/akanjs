import { parseAkanI18nEnv } from "akanjs/common";

export const systemPageLanguages = ["en", "ko"] as const;

type SystemPageTexts = readonly [en: string, ko: string];

//? Apart from `baseDictionary`, which every page downloads, and a plain table: `serviceDictionary` brings the scalars
//? and dayjs into the page worker's bundle.
export const systemPageTexts = {
  notFound: ["Page not found", "페이지를 찾을 수 없습니다"],
  notFoundTitle: ["This page is off the flight path.", "이 주소에는 페이지가 없습니다."],
  notFoundDesc: [
    "The route you requested does not exist, or it may have moved to a different address.",
    "없는 주소이거나 다른 주소로 옮겨졌을 수 있습니다.",
  ],
  notFoundHome: ["Go home", "홈으로 가기"],
  serverError: ["Server error", "서버 오류"],
  serverErrorTitle: ["Something broke on the server.", "서버에 문제가 생겼습니다."],
  serverErrorDesc: [
    "The app could not finish rendering this page. Please try again in a moment.",
    "이 페이지를 끝까지 그리지 못했습니다. 잠시 후 다시 시도해 주세요.",
  ],
  serverErrorHome: ["Back to safety", "홈으로 돌아가기"],
  unready: ["Temporarily unavailable", "잠시 이용할 수 없습니다"],
  unreadyTitle: ["This page will be right back.", "이 페이지는 곧 다시 열립니다."],
  unreadyDesc: [
    "Something it needs is not answering right now. Please try again in a moment.",
    "페이지에 필요한 서비스가 지금 응답하지 않습니다. 잠시 후 다시 시도해 주세요.",
  ],
  retry: ["Try again", "다시 시도"],
  requestedPath: ["Requested path", "요청한 주소"],
  errorDetails: ["Development error details", "개발용 오류 상세"],
} satisfies { [key: string]: SystemPageTexts };

export type SystemPageTextKey = keyof typeof systemPageTexts;

/** The text in `lang`, else in the app's default locale, else in English: an app may serve a locale akanjs has no words in. */
export const systemPageText = (lang: string | undefined, key: SystemPageTextKey): string => {
  const languages: readonly string[] = systemPageLanguages;
  const texts: SystemPageTexts = systemPageTexts[key];
  const written = [lang ?? "", parseAkanI18nEnv().defaultLocale].map((locale) => languages.indexOf(locale));
  return texts[written.find((idx) => idx >= 0) ?? 0] ?? texts[0];
};
