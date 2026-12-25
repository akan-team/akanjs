import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

interface Note {
  lead: string;
  body: string;
}

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title =
      lang === "ko" ? "일반: 빈 앱에 로그인 붙이기 | Akan.js" : "General: Sign-In, From An Empty App | Akan.js";
    const description =
      lang === "ko"
        ? "계정이 없는 새 앱에 라이브러리를 설치하고 회원가입, 로그인, 첫 관리자, 테스트까지 붙이는 순서."
        : "From a new app without accounts to sign-up, sign-in, the first administrator and a test, with the shared library.";
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
      </>
    );
  })
  .render(() => {
    const { l } = usePage();

    const notes = (items: Note[]) => (
      <ul className="my-4 list-disc space-y-2 pl-5">
        {items.map((item, idx) => (
          <li key={idx}>
            <strong>
              <Docs.CodeText>{item.lead}</Docs.CodeText>
            </strong>{" "}
            <Docs.CodeText>{item.body}</Docs.CodeText>
          </li>
        ))}
      </ul>
    );

    const stepRows = [
      {
        name: l.trans({ en: "Install the libraries", ko: "라이브러리 설치" }),
        href: "#install",
        desc: l.trans({
          en: "`util`, then `shared`, and their session parts in the root layout.",
          ko: "`util` 다음 `shared`를 설치하고, 세션을 맡는 컴포넌트를 루트 레이아웃에 둡니다.",
        }),
      },
      {
        name: l.trans({ en: "Fill in the env", ko: "env 채우기" }),
        href: "#env",
        desc: l.trans({
          en: "The first administrator, `JWT_SECRET`, and the mail or text provider that sends the codes.",
          ko: "첫 관리자, `JWT_SECRET`, 그리고 인증번호를 보낼 메일이나 문자 서비스를 적습니다.",
        }),
      },
      {
        name: l.trans({ en: "Write the pages", ko: "페이지 작성" }),
        href: "#signin",
        desc: l.trans({
          en: "A sign-in page, four short sign-up pages and one only members see, from ready-made parts.",
          ko: "준비된 컴포넌트로 로그인 페이지, 짧은 가입 페이지 네 개, 회원만 보는 페이지를 만듭니다.",
        }),
      },
      {
        name: l.trans({ en: "Open the console", ko: "관리자 콘솔 열기" }),
        href: "#admin",
        desc: l.trans({
          en: "`/admin`, where the first administrator signs in and adds the others.",
          ko: "첫 관리자가 로그인해 다른 관리자를 더하는 `/admin`입니다.",
        }),
      },
      {
        name: l.trans({ en: "Offer passkeys", ko: "패스키 켜기" }),
        href: "#passkey",
        desc: l.trans({
          en: "Optional: one env line and two components, for signing in by fingerprint, face or screen lock.",
          ko: "선택 사항입니다. env 한 줄과 컴포넌트 두 개로 지문, 얼굴, 화면 잠금 로그인을 더합니다.",
        }),
      },
      {
        name: l.trans({ en: "Test it", ko: "테스트" }),
        href: "#test",
        desc: l.trans({
          en: "One file: sign-up, sign-in, the administrator, and what has to be refused.",
          ko: "가입, 로그인, 관리자, 그리고 거절되어야 할 것까지 파일 하나로 확인합니다.",
        }),
      },
    ];

    const installNotes: Note[] = [
      {
        lead: l.trans({ en: "The copy is yours to edit.", ko: "가져온 코드는 고쳐 써도 됩니다." }),
        body: l.trans({
          en: "Commit your edits, and `akan update-library shared` keeps them when it brings a newer release in.",
          ko: "수정을 커밋해 두면 `akan update-library shared`가 새 릴리스를 가져올 때 그대로 지켜 줍니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A workspace you are about to create needs none of this.",
          ko: "이제 만들 workspace라면 이 단계가 필요 없습니다.",
        }),
        body: l.trans({
          en: "`akan create-workspace --libs true` installs both and writes the layout below.",
          ko: "`akan create-workspace --libs true`가 둘을 설치하고 아래 레이아웃까지 써 줍니다.",
        }),
      },
    ];

    const envRows = [
      {
        key: "rootAdminInfo",
        type: "{ accountId, password }",
        tags: ["env.server.*.ts"],
        desc: l.trans({
          en: "The first administrator, created when the server starts and no such account exists.",
          ko: "첫 관리자입니다. 서버가 시작할 때 그 계정이 없으면 만들어집니다.",
        }),
      },
      {
        key: "JWT_SECRET",
        type: "string",
        tags: [l.trans({ en: "variable, outside local", ko: "환경변수, local 밖" })],
        desc: l.trans({
          en: "Signs every session; without it the server does not start. A changed one refuses the sessions signed before.",
          ko: "모든 세션에 서명하며, 없으면 서버가 시작하지 않습니다. 바꾸면 그 전에 서명한 세션은 거절됩니다.",
        }),
        example: "openssl rand -hex 32",
      },
      {
        key: "mailer",
        type: "{ address, auth: { user, pass }, from? }",
        tags: ["env.server.*.ts"],
        desc: l.trans({
          en: "The SMTP server for sign-up codes and password resets, reached on port 587 over TLS.",
          ko: "가입 인증번호와 비밀번호 재설정 메일을 보낼 SMTP 서버이며, 587 포트에 TLS로 접속합니다.",
        }),
      },
      {
        key: "message",
        type: "{ phone, apiKey, apiSecret }",
        tags: ["env.server.*.ts", l.trans({ en: "phone only", ko: "휴대폰 가입에만" })],
        desc: l.trans({
          en: "The sender's number and Solapi keys, for sign-in by phone. Leave it out when you use email alone.",
          ko: "휴대폰 로그인에 쓰는 발신 번호와 Solapi 키입니다. 이메일만 쓰면 적지 않습니다.",
        }),
      },
    ];

    const signupColumns = [
      { key: "page", label: l.trans({ en: "Page", ko: "페이지" }), code: true },
      { key: "asks", label: l.trans({ en: "What the person does", ko: "가입자가 하는 일" }) },
      { key: "holds", label: l.trans({ en: "What is true afterwards", ko: "끝나면 달라지는 것" }) },
    ];
    const signupRows = [
      {
        page: "/signup",
        asks: l.trans({ en: "Types an email address.", ko: "이메일 주소를 입력합니다." }),
        holds: l.trans({
          en: "A draft account exists, and a six-digit code is in the mail.",
          ko: "준비 중인 계정이 생기고, 여섯 자리 인증번호가 메일로 갑니다.",
        }),
      },
      {
        page: "/signup/verify",
        asks: l.trans({ en: "Types the code.", ko: "인증번호를 입력합니다." }),
        holds: l.trans({ en: "The address is proven.", ko: "주소가 본인 것으로 확인됩니다." }),
      },
      {
        page: "/signup/password",
        asks: l.trans({ en: "Chooses a password, twice.", ko: "비밀번호를 정해 두 번 입력합니다." }),
        holds: l.trans({
          en: "The draft can sign in, once it is open.",
          ko: "계정이 열리면 쓸 비밀번호가 저장됩니다.",
        }),
      },
      {
        page: "/signup/start",
        asks: l.trans({ en: "Agrees to the policies and starts.", ko: "약관에 동의하고 시작합니다." }),
        holds: l.trans({
          en: "The account is active and this browser is signed in.",
          ko: "계정이 활성화되고 이 브라우저가 로그인됩니다.",
        }),
      },
    ];

    const signupNotes: Note[] = [
      {
        lead: l.trans({
          en: "The `userId` in the address opens nothing by itself.",
          ko: "주소에 있는 `userId`만으로는 아무것도 할 수 없습니다.",
        }),
        body: l.trans({
          en: "Every step also needs the sign-up token, an HttpOnly cookie that lives 24 hours. So a sign-up is finished in the browser that began it.",
          ko: "모든 단계는 24시간짜리 HttpOnly 쿠키인 가입 토큰도 요구합니다. 그래서 가입은 시작한 브라우저에서 끝내야 합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A step may be reloaded.",
          ko: "중간에 새로고침해도 됩니다.",
        }),
        body: l.trans({
          en: "The draft keeps the address and the number, so the person goes on. In screens of your own, pass `null` for them to `setPasswordInPrepareUser` and `verifyPhoneInPrepareUser`.",
          ko: "주소와 번호는 draft에 남아 있어 그대로 이어 갑니다. 화면을 직접 만든다면 `setPasswordInPrepareUser`와 `verifyPhoneInPrepareUser`에 그 자리를 `null`로 넘깁니다.",
        }),
      },
      {
        lead: l.trans({
          en: "An email address has to be proven before the account opens.",
          ko: "이메일 주소가 확인되어야 계정이 열립니다.",
        }),
        body: l.trans({
          en: "`signup: { requireVerifiedEmail: false }` in the server env accepts another proof, such as a phone. A password alone is never one.",
          ko: "서버 env에 `signup: { requireVerifiedEmail: false }`를 적으면 휴대폰 같은 다른 확인도 받습니다. 비밀번호만으로는 열리지 않습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "`Kang@…` and `kang@…` are one account.",
          ko: "`Kang@…`과 `kang@…`은 같은 계정입니다.",
        }),
        body: l.trans({
          en: "Before 4.0.1 they could be two, and both still sign in. To list them, make a migration whose file is `export default mailboxReport()`, from `@libs/shared/srvkit`, and run its `plan`.",
          ko: "4.0.1 전에는 둘이 될 수 있었고, 그 계정들은 지금도 각각 로그인됩니다. 목록은 `@libs/shared/srvkit`의 `export default mailboxReport()`로 마이그레이션 파일을 만들고 `plan`을 돌려 봅니다.",
        }),
      },
      {
        lead: l.trans({ en: "Not everybody may sign up?", ko: "아무나 가입하면 안 되나요?" }),
        body: l.trans({
          en: "`setMemberPolicy` decides before a code is sent; see the Single Sign-On page.",
          ko: "`setMemberPolicy`가 인증번호를 보내기 전에 판단합니다. Single Sign-On 페이지를 보세요.",
        }),
      },
    ];

    const phoneColumns = [
      { key: "page", label: l.trans({ en: "Page", ko: "페이지" }), code: true },
      { key: "parts", label: l.trans({ en: "Parts", ko: "컴포넌트" }) },
    ];
    const phoneRows = [
      {
        page: "/signin/phone",
        parts: l.trans({
          en: "`User.Template.Phone` and `User.Util.PhoneSignRoute`, which texts the code and picks the next page.",
          ko: "`User.Template.Phone`과, 인증번호를 보내고 다음 페이지를 고르는 `User.Util.PhoneSignRoute`.",
        }),
      },
      {
        page: "/signin/phoneCode",
        parts: l.trans({
          en: "For a number that has an account: `User.Template.PhoneCode` and `User.Util.SigninWithPhoneCode`.",
          ko: "계정이 있는 번호: `User.Template.PhoneCode`와 `User.Util.SigninWithPhoneCode`.",
        }),
      },
      {
        page: "/signup/phoneCode",
        parts: l.trans({
          en: "For a new number: `User.Template.PhoneCode` and `User.Util.VerifyPhoneInPrepareUser`.",
          ko: "처음 보는 번호: `User.Template.PhoneCode`와 `User.Util.VerifyPhoneInPrepareUser`.",
        }),
      },
    ];

    const adminNotes: Note[] = [
      {
        lead: l.trans({
          en: "A new administrator needs two more clicks.",
          ko: "새 관리자에게는 두 가지를 더 해 줘야 합니다.",
        }),
        body: l.trans({
          en: "New makes the account only. Grant it a role and set its password on its row; until then it cannot sign in.",
          ko: "새로 만들기는 계정만 만듭니다. 그 줄에서 역할을 주고 비밀번호를 정하기 전에는 로그인할 수 없습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Without `rootAdminInfo` nobody can enter the console.",
          ko: "`rootAdminInfo`가 없으면 아무도 콘솔에 들어갈 수 없습니다.",
        }),
        body: l.trans({
          en: "Only an administrator can add another one, so the first comes from the env.",
          ko: "관리자를 더하는 일은 관리자만 할 수 있으므로, 첫 관리자는 env에서 만듭니다.",
        }),
      },
      {
        lead: l.trans({
          en: "The env makes the account once.",
          ko: "env는 계정을 한 번만 만듭니다.",
        }),
        body: l.trans({
          en: "A password changed later in the env does nothing, unless `resetRootAdmin: true` stands beside it for one start.",
          ko: "나중에 env의 비밀번호를 바꿔도 아무 일이 없습니다. 되돌려야 할 때만 `resetRootAdmin: true`를 함께 두고 한 번 시작합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "An administrator is not a member.",
          ko: "관리자는 회원이 아닙니다.",
        }),
        body: l.trans({
          en: "They are two tables and two sessions: the `Admin` guard asks for the one, `User` for the other, and one browser may hold both.",
          ko: "테이블도 세션도 따로입니다. `Admin` 가드는 관리자를, `User` 가드는 회원을 확인하며, 한 브라우저가 둘 다 가질 수 있습니다.",
        }),
      },
    ];

    const passkeyNotes: Note[] = [
      {
        lead: l.trans({ en: "A lost device locks nobody out.", ko: "기기를 잃어도 계정은 남습니다." }),
        body: l.trans({
          en: "Only an account with an account id or a phone number can add a passkey, so its password, code or provider still signs in. The member then removes the lost one from the list.",
          ko: "계정 ID나 전화번호가 있는 계정만 패스키를 추가할 수 있으므로, 비밀번호나 인증번호, 소셜 로그인은 그대로 쓸 수 있습니다. 로그인한 뒤 목록에서 잃어버린 패스키를 삭제하면 됩니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A new password removes no passkey.",
          ko: "비밀번호를 바꿔도 패스키는 남습니다.",
        }),
        body: l.trans({
          en: "Whoever sets it, the member gets a mail that names those still signing in. Adding or removing one sends a mail as well. An account made by a provider keeps its passkeys even when the account there is closed.",
          ko: "누가 바꾸든, 아직 로그인할 수 있는 패스키를 회원에게 메일로 알려 줍니다. 패스키를 추가하거나 삭제할 때도 메일을 보냅니다. 소셜 로그인으로 만든 계정은 그쪽 계정을 닫아도 패스키가 남습니다.",
        }),
      },
      {
        lead: l.trans({ en: "An administrator sees and removes them.", ko: "관리자는 보고 삭제할 수 있습니다." }),
        body: l.trans({
          en: "`Passkey.Zone.List` with `fetch.initPasskeyInUser(userId)` lists a member's passkeys in the console; look there after setting a new password for somebody. An administrator cannot add one or sign in with one.",
          ko: "콘솔에서는 `Passkey.Zone.List`와 `fetch.initPasskeyInUser(userId)`로 회원의 패스키를 봅니다. 회원의 비밀번호를 대신 바꿨다면 이 목록도 확인하세요. 관리자가 대신 추가하거나 그 패스키로 로그인할 수는 없습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Moving an account removes them.",
          ko: "계정을 옮기면 패스키가 삭제됩니다.",
        }),
        body: l.trans({
          en: "When an administrator changes the address or phone number an account has, its passkeys go. The console says so first, and the address confirmed before gets a mail. The member stays signed in, unless the administrator ticks “This account goes to another person”. The password stays either way, so set a new one for the new holder.",
          ko: "관리자가 계정의 이메일이나 전화번호를 바꾸면 패스키를 모두 삭제합니다. 콘솔이 저장 전에 알려 주고, 이전에 인증된 이메일로도 메일을 보냅니다. 회원은 로그인된 채로 남으며, “이 계정을 다른 사람이 쓰게 됩니다”를 체크하면 모든 기기에서 로그아웃됩니다. 비밀번호는 어느 쪽이든 그대로이니 새로 쓸 사람을 위해 바꿔 주세요.",
        }),
      },
      {
        lead: l.trans({ en: "Browsers only, for now.", ko: "아직 브라우저에서만 됩니다." }),
        body: l.trans({
          en: "In an iOS, Android or desktop app both components show nothing to add or sign in with.",
          ko: "iOS, Android, 데스크톱 앱에서는 추가 버튼과 로그인 버튼이 나오지 않습니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Sign-In, From An Empty App", ko: "빈 앱에 로그인 붙이기" })}>
          <Docs.Title>{l.trans({ en: "Sign-In, From An Empty App", ko: "빈 앱에 로그인 붙이기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A new app has no accounts. They come with two libraries: `shared` holds the users, administrators, sign-up and sessions, and `util` below it sends the mail and signs the tokens. This recipe goes from a fresh `akan create-workspace` to a member who signed up by email and an administrator in a console.",
                  ko: "새로 만든 앱에는 계정이 없습니다. 계정은 라이브러리 두 개로 들어옵니다. `shared`가 회원, 관리자, 가입, 세션을 맡고, 그 아래의 `util`이 메일을 보내고 토큰에 서명합니다. 이 페이지는 막 `akan create-workspace`한 앱에서 시작해, 이메일로 가입한 회원과 콘솔에 들어간 관리자까지 갑니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.IntroTable type={l.trans({ en: "Step", ko: "단계" })} items={stepRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="install" title={l.trans({ en: "Install The Libraries", ko: "라이브러리 설치" })}>
          <Docs.Title>{l.trans({ en: "Install The Libraries", ko: "라이브러리 설치" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Both are copied into `libs/` as source you own. `util` goes first, because `shared` is built on it:",
                  ko: "둘 다 직접 고칠 수 있는 소스로 `libs/`에 복사됩니다. `shared`가 `util` 위에 만들어져 있으므로 `util`부터 설치합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`akan install-library util
akan install-library shared`}
          />
          <Docs.Description>
            {notes(installNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Mount the session", ko: "세션 마운트" })}</Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "An app takes a library in once one of its files imports it, and the root layout is that file. `Auth.User` keeps a member's session fresh, `Auth.Admin` an administrator's. Keep the layout's other stages as they are:",
                  ko: "앱은 자기 파일 하나가 라이브러리를 import해야 그 라이브러리를 받아들이며, 루트 레이아웃이 그 파일입니다. `Auth.User`는 회원의 세션을, `Auth.Admin`은 관리자의 세션을 갱신합니다. 레이아웃의 다른 단계는 그대로 둡니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/_layout.tsx"
            code={`import "./styles.css";
import { Auth } from "@libs/shared/ui"; // [!code highlight]
import { rootLayout } from "akanjs/client";

export default rootLayout().render(({ children }) => (
  <>
    {children}
    <Auth.User />
    <Auth.Admin />
  </>
));`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Then sync, so that the app's types and env know the libraries:",
                  ko: "그다음 sync를 실행하면 앱의 타입과 env가 라이브러리를 알게 됩니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code="akan sync koyo"
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="env" title={l.trans({ en: "Fill In The Env", ko: "env 채우기" })}>
          <Docs.Title>{l.trans({ en: "Fill In The Env", ko: "env 채우기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "On your own machine the first administrator is enough:",
                ko: "내 컴퓨터에서는 첫 관리자만 적으면 됩니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/env/env.server.local.ts"
            code={`import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  rootAdminInfo: { accountId: "root@koyo.com", password: "local-root-password" }, // [!code highlight]
};`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "No mail server is needed either. With `MASTER_EMAILCODE` set, an address on a reserved test domain, such as `mina@koyo.test`, is sent no mail and takes that code:",
                  ko: "메일 서버도 필요 없습니다. `MASTER_EMAILCODE`를 주면 `mina@koyo.test`처럼 테스트용으로 예약된 도메인의 주소는 메일을 받지 않고 그 번호로 통과합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code="MASTER_EMAILCODE=135790 akan start koyo"
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "For a real server", ko: "실제 서버" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={envRows} />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/env/env.server.main.ts"
            code={`import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  rootAdminInfo: { accountId: "root@koyo.com", password: "<at-least-12-characters>" },
  mailer: {
    address: "smtp.example.com",
    auth: { user: "<smtp-user>", pass: "<smtp-password>" },
    from: "hello@koyo.com",
  },
};`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`akan build` leaves the passwords out of what it builds, and the server reads each from a variable. This lists their names, `JWT_SECRET` among them:",
                  ko: "`akan build`는 비밀번호를 빌드 결과에 넣지 않으며, 서버는 각각을 환경변수에서 읽습니다. 다음 명령이 `JWT_SECRET`을 포함한 이름을 알려 줍니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code="akan secret-env koyo --env main"
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="signin" title={l.trans({ en: "The Sign-In Page", ko: "로그인 페이지" })}>
          <Docs.Title>{l.trans({ en: "The Sign-In Page", ko: "로그인 페이지" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`User.Util.SignInPassword` is the whole form: both fields, the button and the links to sign-up and to a forgotten password. You give it a place in your design and say where to go next:",
                  ko: "`User.Util.SignInPassword`가 폼 전체입니다. 입력 칸 두 개와 버튼, 회원가입과 비밀번호 찾기 링크가 들어 있습니다. 디자인 안에 놓고 다음에 갈 곳만 정합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/signin/_index.tsx"
            code={`import { User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page()
  .search("redirect", String)
  .render(({ redirect = "/me" }) => (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <User.Util.SignInPassword redirect={redirect} signupHref="/signup" />
    </main>
  ));`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/forgotpassword.tsx"
            code={`import { User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page().render(() => (
  <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
    <User.Util.ForgotPassword />
  </main>
));`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "A page only members see", ko: "회원만 보는 페이지" })}</Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`signedIn({ path })` sends anybody else to `/signin?redirect=/me`, and the sign-in page brings them back. It is a courtesy to the visitor; what protects the data is each endpoint's guard.",
                  ko: "`signedIn({ path })`는 로그인하지 않은 사람을 `/signin?redirect=/me`로 보내고, 로그인 페이지가 다시 데려옵니다. 이는 방문자를 위한 안내이고, 데이터를 지키는 것은 엔드포인트마다 있는 가드입니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/me.tsx"
            code={`import { usePage, User } from "@libs/shared/client";
import { signedIn } from "@libs/shared/webkit";
import { page } from "akanjs/client";

export default page()
  .guard((_, { path }) => signedIn({ path })) // [!code highlight]
  .render(() => {
    const { l } = usePage();
    return (
      <main className="mx-auto flex max-w-sm flex-col gap-4 px-6 py-16">
        <User.Zone.Self />
        <User.Util.Signout href="/signin">{l("shared.signout")}</User.Util.Signout>
      </main>
    );
  });`}
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="signup" title={l.trans({ en: "The Sign-Up Steps", ko: "가입 단계" })}>
          <Docs.Title>{l.trans({ en: "The Sign-Up Steps", ko: "가입 단계" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A person signs up in four short pages, in this order. Each part moves on to the page its redirect names and hands it the draft's id:",
                ko: "가입은 짧은 페이지 네 개를 이 순서로 지납니다. 각 컴포넌트는 redirect에 적힌 페이지로 넘어가면서 준비 중인 계정의 id를 건넵니다:",
              })}
            </div>
            <Docs.Table columns={signupColumns} rows={signupRows} stacked />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/signup/_layout.tsx"
            code={`import { layout } from "akanjs/client";

export default layout().render(({ children }) => (
  <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 px-6">{children}</main>
));`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/signup/_index.tsx"
            code={`import { User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page().render(() => (
  <>
    <User.Template.AccountId redirect="/signup/verify" requestEmailCode />
    <User.Template.GeneratePrepareUserWithAccountId redirect="/signup/verify" requestEmailCode />
  </>
));`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/signup/verify.tsx"
            code={`import { User } from "@libs/shared/client";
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
  ));`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/signup/password.tsx"
            code={`import { User } from "@libs/shared/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .search("userId", ID)
  .render(({ userId = "" }) => (
    <>
      <User.Template.PasswordWithConfirm userId={userId} redirect="/signup/start" />
      <User.Template.SubmitPassword userId={userId} redirect="/signup/start" />
    </>
  ));`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/signup/start.tsx"
            code={`import { User } from "@libs/shared/client";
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
  });`}
          />
          <Docs.Description>
            {notes(signupNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "By phone instead", ko: "휴대폰으로 가입" })}</Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "One button serves both: a number with an account goes on to sign in, a new one to sign up. The last step, `/signup/start`, stays the same. Locally, `MASTER_PHONES=010-0000-0000 MASTER_PHONECODE=246802` spares you the text.",
                  ko: "버튼 하나로 둘 다 됩니다. 계정이 있는 번호는 로그인으로, 처음 보는 번호는 가입으로 이어지고, 마지막 단계인 `/signup/start`는 그대로 씁니다. 로컬에서는 `MASTER_PHONES=010-0000-0000 MASTER_PHONECODE=246802`를 주면 문자를 보내지 않습니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.Table columns={phoneColumns} rows={phoneRows} stacked />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="admin" title={l.trans({ en: "The First Administrator", ko: "첫 관리자" })}>
          <Docs.Title>{l.trans({ en: "The First Administrator", ko: "첫 관리자" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`Administrator` is a console with its own sign-in screen. You name its menus, and `Model.AdminPanel` draws a searchable list for any module. Its links point to `/admin`, so the page goes there:",
                  ko: "`Administrator`는 로그인 화면까지 갖춘 관리자 콘솔입니다. 메뉴는 직접 정하고, `Model.AdminPanel`이 어느 모듈이든 검색할 수 있는 목록으로 그려 줍니다. 콘솔의 링크가 `/admin`을 가리키므로 페이지도 거기에 둡니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/ui/Console.tsx"
            code={`"use client";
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
);`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/admin.tsx"
            code={`import { Console } from "@apps/koyo/ui";
import { page } from "akanjs/client";

export default page().render(() => <Console />);`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Open `/admin` and sign in with the `rootAdminInfo` of your env.",
                  ko: "`/admin`을 열고 env에 적은 `rootAdminInfo`로 로그인합니다.",
                })}
              </Docs.CodeText>
            </div>
            {notes(adminNotes)}
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="passkey" title={l.trans({ en: "Passkeys", ko: "패스키" })}>
          <Docs.Title>{l.trans({ en: "Passkeys", ko: "패스키" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A passkey signs a member in with a fingerprint, a face or the screen lock. It is made for one domain, `rpId`, and works on its subdomains too. Write the domain alone, without `https://` or a port. Choose it once: after a change no passkey made before works.",
                  ko: "패스키는 지문, 얼굴, 화면 잠금으로 회원을 로그인시킵니다. 도메인 하나(`rpId`)에 묶이고 그 하위 도메인에서도 쓸 수 있습니다. `https://`나 포트 없이 도메인만 적습니다. 나중에 바꾸면 이미 만든 패스키를 모두 못 쓰게 되니 처음에 정해 두세요.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/env/env.server.main.ts"
            code={`import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  security: { verifies: [], sso: {}, passkey: { rpId: "koyo.com", name: "Koyo" } }, // [!code highlight]
};`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: 'On your own machine it is `rpId: "localhost"`. Then put the button under the sign-in form; the form\'s first field offers the passkeys of the device by itself:',
                  ko: '내 컴퓨터에서는 `rpId: "localhost"`로 둡니다. 그다음 로그인 폼 아래에 버튼을 놓습니다. 폼의 첫 입력 칸은 기기에 있는 패스키를 알아서 제안합니다:',
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/signin/_index.tsx"
            code={`import { Passkey, User } from "@libs/shared/client";
import { page } from "akanjs/client";

export default page()
  .search("redirect", String)
  .render(({ redirect = "/me" }) => (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 px-6">
      <User.Util.SignInPassword redirect={redirect} signupHref="/signup" />
      <Passkey.Zone.Signin redirect={redirect} />
    </main>
  ));`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Members add, rename and remove theirs on a page of the account. Adding and removing ask for the password again when the sign-in is more than ten minutes old:",
                  ko: "회원은 계정 페이지에서 패스키를 추가하고, 이름을 바꾸고, 삭제합니다. 로그인한 지 10분이 지났으면 추가하거나 삭제할 때 비밀번호를 다시 묻습니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/passkeys.tsx"
            code={`import { fetch, Passkey } from "@libs/shared/client";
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
  });`}
          />
          <Docs.Description>{notes(passkeyNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="test" title={l.trans({ en: "Test It", ko: "테스트" })}>
          <Docs.Title>{l.trans({ en: "Test It", ko: "테스트" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The pages above call these endpoints, in this order. A test gives itself the root administrator and the fixed code, so it needs neither your env nor a mail server:",
                  ko: "위 페이지들은 아래 엔드포인트를 이 순서로 부릅니다. 테스트는 첫 관리자와 고정 인증번호를 스스로 정하므로 env도 메일 서버도 필요 없습니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/user/user.signal.test.ts"
            code={`import { beforeAll, describe, expect, it } from "bun:test";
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
});`}
          />
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code="akan test koyo lib/user/user.signal.test.ts"
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Every other test gets a signed-in member in one line, from `getUserAgentWithPassword()`.",
                  ko: "다른 테스트에서는 `getUserAgentWithPassword()` 한 줄로 로그인한 회원을 얻습니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/general/auth",
                  title: l.trans({ en: "Authorization", ko: "인증과 권한" }),
                  desc: l.trans({
                    en: "The guards that decide what a member or an administrator may call.",
                    ko: "회원과 관리자가 무엇을 부를 수 있는지 정하는 가드.",
                  }),
                },
                {
                  href: "/cheatsheet/general/sso",
                  title: l.trans({ en: "Single Sign-On", ko: "Single Sign-On" }),
                  desc: l.trans({
                    en: "Google, Apple and the others beside the password, and who may sign up at all.",
                    ko: "비밀번호 옆에 두는 Google, Apple 등의 로그인과, 가입할 수 있는 사람을 정하는 방법.",
                  }),
                },
                {
                  href: "/cheatsheet/general/session",
                  title: l.trans({ en: "Sessions", ko: "세션" }),
                  desc: l.trans({
                    en: "How long a sign-in lasts, and how it is ended.",
                    ko: "로그인이 얼마나 이어지고 어떻게 끝나는지.",
                  }),
                },
                {
                  href: "/cheatsheet/dev/test#helper",
                  title: l.trans({ en: "Testing", ko: "테스트" }),
                  desc: l.trans({
                    en: "Signed-in members and administrators for the tests of your own modules.",
                    ko: "직접 만든 모듈을 테스트할 때 쓰는 로그인한 회원과 관리자.",
                  }),
                },
                {
                  href: "/cheatsheet/dev/docker#image",
                  title: l.trans({ en: "From Build To Image", ko: "빌드에서 이미지까지" }),
                  desc: l.trans({
                    en: "Where JWT_SECRET and the other secrets go when the app is deployed.",
                    ko: "배포할 때 JWT_SECRET과 다른 비밀 값을 주는 곳.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
