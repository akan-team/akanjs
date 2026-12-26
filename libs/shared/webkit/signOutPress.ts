import { router } from "akanjs/client";

//* A person who pressed sign-out goes where that press sends them: the page they leave, asked again without its session, names no page to come back to until they are there.
export class SignOutPress {
  static #openNum = 0;

  static get isUnderWay() {
    return SignOutPress.#openNum > 0;
  }

  static start() {
    SignOutPress.#openNum += 1;
    const end = () => {
      SignOutPress.#openNum -= 1;
    };
    return { moved: () => void router.navigation().then(end, end) };
  }

  static returnTo(path: string | undefined) {
    return SignOutPress.isUnderWay ? undefined : path;
  }
}
