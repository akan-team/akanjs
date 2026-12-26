import type { SideName } from "./Side";
import type { Row, TwoSides } from "./TwoSides";

/** Someone with an account, whose browser keeps the cookies either side sets. */
export class Person {
  static readonly password = "Two-sides-1!";
  readonly accountId = `${crypto.randomUUID().slice(0, 12)}@signup.test`;
  readonly #sides: TwoSides;
  readonly #cookies = new Map<string, string>();
  id = "";

  private constructor(sides: TwoSides) {
    this.#sides = sides;
  }

  static async signUp(sides: TwoSides, on: SideName) {
    const person = new Person(sides);
    const { userId, signupToken } = await person.#done(on, "generatePrepareUser", { signupToken: null });
    const { accountId } = person;
    const { password } = Person;
    await person.#done(on, "setAccountIdInPrepareUser", { userId, accountId, signupToken });
    await person.#done(on, "requestEmailCodeInPrepareUser", { userId, signupToken });
    await person.#done(on, "verifyEmailInPrepareUser", { userId, emailCode: "135790", signupToken });
    await person.#done(on, "setPasswordInPrepareUser", { userId, accountId, password, signupToken });
    await person.#done(on, `activateUser/${userId}`, { signupToken });
    person.id = userId;
    person.#cookies.clear();
    await person.signIn(on);
    return person;
  }

  async #done(on: SideName, route: string, body: unknown) {
    const { status, data } = await this.ask<{ userId: string; signupToken: string }>(on, `user/${route}`, body);
    if (status !== 200) throw new Error(`the ${on} side answered ${route} with ${status}: ${JSON.stringify(data)}`);
    return data;
  }

  async signIn(on: SideName) {
    const { accountId } = this;
    await this.#done(on, "signinWithPassword", { accountId, password: Person.password });
  }

  async refresh(on: SideName) {
    return (await this.ask(on, "user/refreshJwt", { refreshToken: null, attemptId: null })).status;
  }

  async signOut(on: SideName) {
    await this.#done(on, "signoutUser", { pushDeviceId: null, refreshToken: null, adminRefreshToken: null });
  }

  async isKnownTo(on: SideName) {
    const { data } = await this.ask(on, "user/getSelf");
    return !!this.id && data?.id === this.id;
  }

  async ask<T = Row>(on: SideName, route: string, body?: unknown, headers: Record<string, string> = {}) {
    const answer = await this.#sides.ask<T>(on, route, body, { cookie: this.cookie, ...headers });
    for (const line of answer.headers.getSetCookie()) {
      const cookie = Bun.Cookie.parse(line);
      if (cookie.maxAge === 0 || cookie.isExpired()) this.#cookies.delete(cookie.name);
      else this.#cookies.set(cookie.name, line.slice(line.indexOf("=") + 1).split(";")[0] ?? "");
    }
    return answer;
  }

  get cookie() {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}
