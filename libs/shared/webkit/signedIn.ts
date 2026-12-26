import { withRedirectQuery } from "@libs/shared/common";
import { getLiveSelf } from "./cookie";
import { SignOutPress } from "./signOutPress";

interface SignedInOption {
  path?: string;
  unauthorize?: string;
}

export const signedIn = (option: string | SignedInOption = "/signin") => {
  const { path, unauthorize = "/signin" } = typeof option === "string" ? { unauthorize: option } : option;
  const redirect = SignOutPress.returnTo(path);
  getLiveSelf({
    unauthorize: redirect && unauthorize !== "notFound" ? withRedirectQuery(unauthorize, { redirect }) : unauthorize,
  });
};
