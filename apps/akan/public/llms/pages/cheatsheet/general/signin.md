# Sign-In

- Source: /cheatsheet/general/signin
- Mirror: /llms/pages/cheatsheet/general/signin.md
- Section: cheatsheet
- Category: General
- Priority: P2

## Headings

- Sign-In, From An Empty App (#overview)
- Install The Libraries (#install)
- Fill In The Env (#env)
- The Sign-In Page (#signin)
- The Sign-Up Steps (#signup)
- The First Administrator (#admin)
- Passkeys (#passkey)
- Test It (#test)

## Content

### Sign-In, From An Empty App

A new app has no accounts. They come with two libraries: `shared` holds the users, administrators, sign-up and sessions, and `util` below it sends the mail and signs the tokens. This recipe goes from a fresh `akan create-workspace` to a member who signed up by email and an administrator in a console.

Step

- Install the libraries: `util`, then `shared`, and their session parts in the root layout.

- Fill in the env: The first administrator, `JWT_SECRET`, and the mail or text provider that sends the codes.

- Write the pages: A sign-in page, four short sign-up pages and one only members see, from ready-made parts.

- Open the console: `/admin`, where the first administrator signs in and adds the others.

- Offer passkeys: Optional: one env line and two components, for signing in by fingerprint, face or screen lock.

- Test it: One file: sign-up, sign-in, the administrator, and what has to be refused.

### Install The Libraries

Both are copied into `libs/` as source you own. `util` goes first, because `shared` is built on it:

**Terminal**

```bash
akan install-library util
akan install-library shared
```

Commit your own work first.

`install-library` commits everything in the working tree along with the library.

A workspace you are about to create needs none of this.

`akan create-workspace --libs true` installs both and writes the layout below.

Mount the session

An app takes a library in once one of its files imports it, and the root layout is that file. `Auth.User` keeps a member's session fresh, `Auth.Admin` an administrator's. Keep the layout's other stages as they are:

**apps/koyo/page/_layout.tsx**

```ts
import "./styles.css";
import { Auth } from "@libs/shared/ui";
import { rootLayout } from "akanjs/client";

export default rootLayout().render(({ children }) => (
  <>
    {children}
    <Auth.User />
    <Auth.Admin />
  </>
));
```

Then sync, so that the app's types and env know the libraries:

**Terminal**

```bash
akan sync koyo
```

### Fill In The Env

On your own machine the first administrator is enough:

**apps/koyo/env/env.server.local.ts**

```ts
import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  rootAdminInfo: { accountId: "root@koyo.com", password: "local-root-password" },
};
```

No mail server is needed either. With `MASTER_EMAILCODE` set, an address on a reserved test domain, such as `mina@koyo.test`, is sent no mail and takes that code:

**Terminal**

```bash
MASTER_EMAILCODE=135790 akan start koyo
```

For a real server

- rootAdminInfo ({ accountId, password }, env.server.*.ts): The first administrator, created when the server starts and no such account exists.

- JWT_SECRET (string): Signs every session; without it the server does not start. A changed one refuses the sessions signed before. — Example: `openssl rand -hex 32`

  - variable, outside local

- mailer ({ address, auth: { user, pass }, from? }, env.server.*.ts): The SMTP server for sign-up codes and password resets, reached on port 587 over TLS.

- message ({ phone, apiKey, apiSecret }): The sender's number and Solapi keys, for sign-in by phone. Leave it out when you use email alone.

  - env.server.*.ts

  - phone only

**apps/koyo/env/env.server.main.ts**

```ts
import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  rootAdminInfo: { accountId: "root@koyo.com", password: "<at-least-12-characters>" },
  mailer: {
    address: "smtp.example.com",
    auth: { user: "<smtp-user>", pass: "<smtp-password>" },
    from: "hello@koyo.com",
  },
};
```

`akan build` leaves the passwords out of what it builds, and the server reads each from a variable. This lists their names, `JWT_SECRET` among them:

**Terminal**

```bash
akan secret-env koyo --env main
```

### The Sign-In Page

`User.Util.SignInPassword` is the whole form: both fields, the button and the links to sign-up and to a forgotten password. You give it a place in your design and say where to go next:

**apps/koyo/page/signin/_index.tsx**

```ts
import { User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page()
  .search("redirect", String)
  .render(({ redirect = "/me" }) => (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <User.Util.SignInPassword redirect={redirect} signupHref="/signup" />
    </main>
  ));
```

**apps/koyo/page/forgotpassword.tsx**

```ts
import { User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page().render(() => (
  <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
    <User.Util.ForgotPassword />
  </main>
));
```

A page only members see

`signedIn({ path })` sends anybody else to `/signin?redirect=/me`, and the sign-in page brings them back. It is a courtesy to the visitor; what protects the data is each endpoint's guard.

**apps/koyo/page/me.tsx**

```ts
import { usePage, User } from "@libs/shared/client";
import { signedIn } from "@libs/shared/webkit";
import { page } from "akanjs/client";

export default page()
  .guard((_, { path }) => signedIn({ path }))
  .render(() => {
    const { l } = usePage();
    return (
      <main className="mx-auto flex max-w-sm flex-col gap-4 px-6 py-16">
        <User.Zone.Self />
        <User.Util.Signout href="/signin">{l("shared.signout")}</User.Util.Signout>
      </main>
    );
  });
```

### The Sign-Up Steps

A person signs up in four short pages, in this order. Each part moves on to the page its redirect names and hands it the draft's id:

Page

What the person does

What is true afterwards

- /signup — Types an email address. — A draft account exists, and a six-digit code is in the mail.

- /signup/verify — Types the code. — The address is proven.

- /signup/password — Chooses a password, twice. — The draft can sign in, once it is open.

- /signup/start — Agrees to the policies and starts. — The account is active and this browser is signed in.

**apps/koyo/page/signup/_layout.tsx**

```ts
import { layout } from "akanjs/client";

export default layout().render(({ children }) => (
  <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 px-6">{children}</main>
));
```

**apps/koyo/page/signup/_index.tsx**

```ts
import { User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page().render(() => (
  <>
    <User.Template.AccountId redirect="/signup/verify" requestEmailCode />
    <User.Template.GeneratePrepareUserWithAccountId redirect="/signup/verify" requestEmailCode />
  </>
));
```

**apps/koyo/page/signup/verify.tsx**

```ts
import { User } from "@libs/shared/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .search("userId", ID)
  .render(({ userId = "" }) => (
    <>
      <User.Template.EmailCode />
      <User.Util.VerifyEmailInPrepareUser userId={userId} redirect="/signup/password" />
      <User.Util.ResendEmailCodeInPrepareUser userId={userId} />
    </>
  ));
```

**apps/koyo/page/signup/password.tsx**

```ts
import { User } from "@libs/shared/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .search("userId", ID)
  .render(({ userId = "" }) => (
    <>
      <User.Template.PasswordWithConfirm userId={userId} redirect="/signup/start" />
      <User.Template.SubmitPassword userId={userId} redirect="/signup/start" />
    </>
  ));
```

**apps/koyo/page/signup/start.tsx**

```ts
import { User } from "@libs/shared/client";
import { ID } from "akanjs/base";
import { page, usePage } from "akanjs/client";

export default page()
  .search("userId", ID)
  .render(({ userId = "" }) => {
    const { l } = usePage();
    return (
      <>
        <p>
          {l.trans({
            en: "By starting you agree to our terms and privacy policy.",
            ko: "시작하면 이용약관과 개인정보 처리방침에 동의하게 됩니다.",
          })}
        </p>
        <User.Util.Activate userId={userId} agreePolicies={["termsofservice", "privacy"]} redirect="/me" />
      </>
    );
  });
```

The `userId` in the address opens nothing by itself.

Every step also needs the sign-up token, an HttpOnly cookie that lives 24 hours. So a sign-up is finished in the browser that began it.

A step may be reloaded.

The draft keeps the address and the number, so the person goes on. In screens of your own, pass `null` for them to `setPasswordInPrepareUser` and `verifyPhoneInPrepareUser`.

An email address has to be proven before the account opens.

`signup: { requireVerifiedEmail: false }` in the server env accepts another proof, such as a phone. A password alone is never one.

Not everybody may sign up?

`setMemberPolicy` decides before a code is sent; see the Single Sign-On page.

By phone instead

One button serves both: a number with an account goes on to sign in, a new one to sign up. The last step, `/signup/start`, stays the same. Locally, `MASTER_PHONES=010-0000-0000 MASTER_PHONECODE=246802` spares you the text.

Parts

- /signin/phone — `User.Template.Phone` and `User.Util.PhoneSignRoute`, which texts the code and picks the next page.

- /signin/phoneCode — For a number that has an account: `User.Template.PhoneCode` and `User.Util.SigninWithPhoneCode`.

- /signup/phoneCode — For a new number: `User.Template.PhoneCode` and `User.Util.VerifyPhoneInPrepareUser`.

### The First Administrator

`Administrator` is a console with its own sign-in screen. You name its menus, and `Model.AdminPanel` draws a searchable list for any module. Its links point to `/admin`, so the page goes there:

**apps/koyo/ui/Console.tsx**

```ts
"use client";
import { Admin, fetch, User } from "@libs/shared/client";
import { Administrator } from "@libs/shared/ui";
import { Model } from "akanjs/ui";
import { AiOutlineIdcard, AiOutlineUser } from "react-icons/ai";

export const Console = () => (
  <Administrator
    password
    pageMenus={[
      {
        key: "accounts",
        title: "Accounts",
        menus: [
          {
            key: "user",
            icon: <AiOutlineUser />,
            render: () => <Model.AdminPanel slice={fetch.slice.user} components={User} />,
          },
          {
            key: "admin",
            icon: <AiOutlineIdcard />,
            render: () => (
              <Model.AdminPanel
                slice={fetch.slice.admin}
                components={Admin}
                unit={Admin.Unit.Row}
                cardListClassName="flex flex-col"
              />
            ),
          },
        ],
      },
    ]}
  />
);
```

**apps/koyo/page/admin.tsx**

```ts
import { Console } from "@apps/koyo/ui";
import { page } from "akanjs/client";

export default page().render(() => <Console />);
```

Open `/admin` and sign in with the `rootAdminInfo` of your env.

A new administrator needs two more clicks.

New makes the account only. Grant it a role and set its password on its row; until then it cannot sign in.

Without `rootAdminInfo` nobody can enter the console.

Only an administrator can add another one, so the first comes from the env.

The env makes the account once.

A password changed later in the env does nothing, unless `resetRootAdmin: true` stands beside it for one start.

An administrator is not a member.

They are two tables and two sessions: the `Admin` guard asks for the one, `User` for the other, and one browser may hold both.

### Passkeys

A passkey signs a member in with a fingerprint, a face or the screen lock. It is made for one domain, `rpId`, and works on its subdomains too. Write the domain alone, without `https://` or a port. Choose it once: after a change no passkey made before works.

**apps/koyo/env/env.server.main.ts**

```ts
import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  security: { verifies: [], sso: {}, passkey: { rpId: "koyo.com", name: "Koyo" } },
};
```

On your own machine it is `rpId: "localhost"`. Then put the button under the sign-in form; the form's first field offers the passkeys of the device by itself:

**apps/koyo/page/signin/_index.tsx**

```ts
import { Passkey, User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page()
  .search("redirect", String)
  .render(({ redirect = "/me" }) => (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 px-6">
      <User.Util.SignInPassword redirect={redirect} signupHref="/signup" />
      <Passkey.Zone.Signin redirect={redirect} />
    </main>
  ));
```

Members add, rename and remove theirs on a page of the account. Adding and removing ask for the password again when the sign-in is more than ten minutes old:

**apps/koyo/page/passkeys.tsx**

```ts
import { fetch, Passkey } from "@libs/shared/client";
import { signedIn } from "@libs/shared/webkit";
import { page } from "akanjs/client";

export default page()
  .guard((_, { path }) => signedIn({ path }))
  .render(() => {
    const { passkeyInitInSelf } = fetch.initPasskeyInSelf();
    return (
      <main className="mx-auto flex max-w-sm flex-col px-6 py-16">
        <Passkey.Zone.Self init={passkeyInitInSelf} />
      </main>
    );
  });
```

A lost device locks nobody out.

Only an account with an account id or a phone number can add a passkey, so its password, code or provider still signs in. The member then removes the lost one from the list.

A new password removes no passkey.

Whoever sets it, the member gets a mail that names those still signing in. Adding or removing one sends a mail as well. An account made by a provider keeps its passkeys even when the account there is closed.

An administrator sees and removes them.

`Passkey.Zone.List` with `fetch.initPasskeyInUser(userId)` lists a member's passkeys in the console; look there after setting a new password for somebody. An administrator cannot add one or sign in with one.

Moving an account removes them.

When an administrator changes the address or phone number an account has, its passkeys go. The console says so first, and the address confirmed before gets a mail. The member stays signed in, unless the administrator ticks “This account goes to another person”. The password stays either way, so set a new one for the new holder.

Browsers only, for now.

In an iOS, Android or desktop app both components show nothing to add or sign in with.

### Test It

The pages above call these endpoints, in this order. A test gives itself the root administrator and the fixed code, so it needs neither your env nor a mail server:

**apps/koyo/lib/user/user.signal.test.ts**

```ts
import { beforeAll, describe, expect, it } from "bun:test";
import { configureSignalTest, getOrSetupSignalTestFetch } from "akanjs/test";

import type { ModulesOptions } from "../option";
import type { fetch as appFetch } from "../useServer";

const emailCode = "135790";
process.env.MASTER_EMAILCODE = emailCode;

const root = { accountId: "root@koyo.test", password: "test-root-password" };
configureSignalTest({ env: { rootAdminInfo: root } satisfies ModulesOptions });

describe("Sign-in", () => {
  const accountId = "mina@koyo.test";
  const password = "a-long-password";
  let fetch: typeof appFetch;
  const as = (jwt: string) => fetch.clone({ jwt }) as typeof appFetch;

  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof appFetch>();
  });

  it("signs up with a proven address", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUserWithAccountId(accountId, true);
    await expect(fetch.activateUser(userId, signupToken)).rejects.toThrow();
    await fetch.verifyEmailInPrepareUser(userId, emailCode, signupToken);
    await fetch.setPasswordInPrepareUser(userId, accountId, password, signupToken);
    const { jwt } = await fetch.activateUserWithAgreePolicies(userId, ["termsofservice", "privacy"], signupToken);
    expect((await as(jwt).getSelf())?.status).toBe("active");
  });

  it("signs in with the password, and with no other", async () => {
    await expect(fetch.signinWithPassword(accountId, "a-wrong-password")).rejects.toThrow();
    const { jwt } = await fetch.signinWithPassword(accountId, password);
    expect(await as(jwt).myAccountId()).toBe(accountId);
  });

  it("lets the root administrator in, and no member", async () => {
    const { jwt } = await fetch.signinAdmin(root.accountId, root.password);
    expect((await as(jwt).me())?.roles).toContain("superAdmin");
    await expect(fetch.signinAdmin(accountId, password)).rejects.toThrow();
  });
});
```

**Terminal**

```bash
akan test koyo lib/user/user.signal.test.ts
```

Every other test gets a signed-in member in one line, from `getUserAgentWithPassword()`.

Related pages

Authorization

The guards that decide what a member or an administrator may call.

Single Sign-On

Google, Apple and the others beside the password, and who may sign up at all.

Sessions

How long a sign-in lasts, and how it is ended.

Testing

Signed-in members and administrators for the tests of your own modules.

From Build To Image

Where JWT_SECRET and the other secrets go when the app is deployed.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

