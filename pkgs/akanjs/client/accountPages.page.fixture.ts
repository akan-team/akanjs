import { fetchRscNavigationResponse } from "../server/browser/rscClientFetch";
import { registerClientRuntime } from "./clientRuntime";
import { followTabAccount, getAccount, initAuth, resetAuth, setAuth } from "./cookie";
import { csrLocation } from "./csrLocation";

declare global {
  interface Window {
    accountPage?: {
      /** How often the account of another tab had the page drawn once more, and `fromTab` of each `akan:auth`. */
      draws: number;
      heard: boolean[];
      account: () => string | null;
      /** Who was signed in as the page was last drawn. */
      shows: string | null;
      push: (href: string) => void;
      resetAuth: typeof resetAuth;
      setAuth: typeof setAuth;
    };
  }
}

const instance = { jwt: null as string | null };
const setJwt = (token: string | null) => {
  instance.jwt = token || null;
};
registerClientRuntime({ fetch: { instance, setJwt } });
initAuth();
const account = () => getAccount<{ self?: { id: string } }>().self?.id ?? null;
const page = {
  draws: 0,
  heard: [] as boolean[],
  account,
  shows: account(),
  //* The state that `RscHistory` gives the entry of a page opened by a link of the app.
  push: (href: string) => csrLocation.push({ __akanRouter: { key: href, idx: 1 } }, href),
  resetAuth,
  setAuth,
};
window.addEventListener("akan:auth", ({ detail }) => page.heard.push(detail.fromTab));
followTabAccount(() => {
  page.draws += 1;
  page.shows = account();
  void fetchRscNavigationResponse(location.pathname, { currentRouterState: null });
});
csrLocation.replace(csrLocation.state);
window.accountPage = page;
const tellShown = () => fetch(`/shown?at=${encodeURIComponent(location.pathname)}`, { method: "POST" });
window.addEventListener("pageshow", () => void tellShown());
