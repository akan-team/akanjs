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
    const title = lang === "ko" ? "일반: 세션 | Akan.js" : "General: Sessions | Akan.js";
    const description =
      lang === "ko"
        ? "토큰 수명, 쿠키 전용 세션과 끄는 방법, 브라우저가 아닌 호출자의 본문 토큰 헤더, 폐기와 소켓 종료, 기기 목록."
        : "Token lifetimes, cookie-only sessions and the opt-out, the body-token header for callers that are not a browser, revocation and the device list.";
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

    const bulletList = "my-4 list-disc space-y-2 pl-5";
    const notes = (items: Note[]) => (
      <ul className={bulletList}>
        {items.map((item, idx) => (
          <li key={idx}>
            <strong>{item.lead}</strong> <Docs.CodeText>{item.body}</Docs.CodeText>
          </li>
        ))}
      </ul>
    );

    const termRows = [
      {
        name: l.trans({ en: "access token", ko: "access token" }),
        desc: l.trans({
          en: "The signed JWT every call is judged by. It carries `self`, `me` and the id of the session it came from.",
          ko: "모든 호출을 판정하는 서명된 JWT입니다. `self`, `me`와 자신이 나온 세션의 id를 담습니다.",
        }),
      },
      {
        name: l.trans({ en: "refresh token", ko: "refresh token" }),
        desc: l.trans({
          en: "What a caller trades for the next access token. Each use rotates it, and the server stores only its hash.",
          ko: "다음 access token과 맞바꾸는 값입니다. 쓸 때마다 새 값으로 바뀌고, 서버는 해시만 저장합니다.",
        }),
      },
      {
        name: l.trans({ en: "session", ko: "세션" }),
        desc: l.trans({
          en: "One sign-in on one device: a refresh token's whole line of rotations, under one id.",
          ko: "한 기기의 로그인 하나입니다. refresh token이 회전하며 이어지는 줄 전체가 id 하나로 묶입니다.",
        }),
      },
      {
        name: l.trans({ en: "server-rendered page", ko: "서버 렌더링 페이지" }),
        desc: l.trans({
          en: "A page the app's own server rendered, which sends that server its cookies on every call.",
          ko: "앱 서버가 직접 렌더링한 페이지로, 호출마다 그 서버에 쿠키를 보냅니다.",
        }),
      },
    ];

    const lifetimeColumns = [
      { key: "what", label: l.trans({ en: "What", ko: "대상" }) },
      { key: "life", label: l.trans({ en: "Lifetime", ko: "수명" }) },
      { key: "where", label: l.trans({ en: "Where it is kept", ko: "보관 위치" }) },
    ];
    const lifetimeRows = [
      {
        what: l.trans({ en: "Access token of a browser", ko: "브라우저의 access token" }),
        life: l.trans({ en: "1 hour", ko: "1시간" }),
        where: l.trans({
          en: "The HttpOnly cookie `__Host-jwt:<appName>`.",
          ko: "HttpOnly 쿠키 `__Host-jwt:<appName>`.",
        }),
      },
      {
        what: l.trans({
          en: "Access token of a caller that keeps its own tokens",
          ko: "토큰을 스스로 보관하는 호출자의 access token",
        }),
        life: l.trans({ en: "7 days", ko: "7일" }),
        where: l.trans({
          en: "The answer's body, then the caller's own storage.",
          ko: "응답 본문으로 받아 호출자가 직접 보관합니다.",
        }),
      },
      {
        what: l.trans({ en: "Refresh token", ko: "refresh token" }),
        life: l.trans({ en: "30 days, rotated on every use", ko: "30일, 쓸 때마다 회전" }),
        where: l.trans({
          en: "The HttpOnly cookie `__Host-userRefreshToken:<appName>`, or the body for such a caller.",
          ko: "HttpOnly 쿠키 `__Host-userRefreshToken:<appName>`, 그런 호출자에게는 본문.",
        }),
      },
      {
        what: l.trans({ en: "Refusal of a revoked session", ko: "폐기된 세션의 거부 기록" }),
        life: l.trans({ en: "7 days (`RevokedSessions.deniedSeconds`)", ko: "7일 (`RevokedSessions.deniedSeconds`)" }),
        where: l.trans({ en: "The server's cache.", ko: "서버 캐시." }),
      },
    ];

    const renewNotes: Note[] = [
      {
        lead: l.trans({ en: "They renew two minutes early.", ko: "만료 2분 전에 갱신합니다." }),
        body: l.trans({
          en: "The expiry is checked again every minute, and when the tab shows, the window takes focus or the network returns.",
          ko: "만료 시각은 1분마다, 그리고 탭이 다시 보이거나 창이 포커스를 얻거나 네트워크가 돌아올 때 다시 확인합니다.",
        }),
      },
      {
        lead: l.trans({ en: "One refresh at a time.", ko: "refresh는 한 번에 하나입니다." }),
        body: l.trans({
          en: "Tabs of one browser take turns, since a refresh token used twice reads as theft.",
          ko: "두 번 쓰인 refresh token은 도난으로 읽히므로, 한 브라우저의 탭들은 차례로 갱신합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "An expired page load still renders signed in.",
          ko: "만료된 채 연 페이지도 로그인 상태로 그려집니다.",
        }),
        body: l.trans({
          en: "The server renews from the refresh cookie before it renders a page or an RSC navigation. An app's own `option.setSessionRefresh` replaces that hook.",
          ko: "서버가 페이지나 RSC 이동을 렌더링하기 전에 refresh 쿠키로 갱신합니다. 앱이 `option.setSessionRefresh`를 정하면 그 hook이 대신합니다.",
        }),
      },
      {
        lead: l.trans({ en: "A socket renews first too.", ko: "소켓도 먼저 갱신합니다." }),
        body: l.trans({
          en: "The server closes one whose token ended, and `fetch.ws` asks `onCredentialExpired` before it opens again. `Auth.TokenRefresh` answers it; a handler you set later takes its place and renews the session itself.",
          ko: "서버는 토큰이 끝난 소켓을 닫고, `fetch.ws`는 다시 열기 전에 `onCredentialExpired`를 부릅니다. `Auth.TokenRefresh`가 여기에 답합니다. 나중에 직접 정한 handler는 그 자리를 대신하므로 세션도 직접 갱신합니다.",
        }),
      },
      {
        lead: l.trans({ en: "An app that mounts neither", ko: "둘 다 마운트하지 않는 앱은" }),
        body: l.trans({
          en: "calls `refreshSession(scope, refresh)` from `@libs/shared/webkit` itself. Otherwise its open tabs turn anonymous an hour after sign-in, until the next navigation.",
          ko: "`@libs/shared/webkit`의 `refreshSession(scope, refresh)`를 직접 부릅니다. 그러지 않으면 열려 있던 탭은 로그인 한 시간 뒤부터 다음 이동 전까지 비로그인이 됩니다.",
        }),
      },
    ];

    const cookieOnlyNotes: Note[] = [
      {
        lead: l.trans({ en: "Hand the answer to `setAuth`.", ko: "응답은 `setAuth`에 넘깁니다." }),
        body: l.trans({
          en: "The empty `jwt` tells it the server holds the session. Read the caller with `getAccount()`, never out of the answer.",
          ko: "빈 `jwt`를 보고 세션이 서버 쪽 쿠키에 있음을 압니다. 호출자는 응답이 아니라 `getAccount()`로 읽습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Your own sign-in endpoint passes the request.",
          ko: "직접 만든 로그인 엔드포인트는 요청을 넘깁니다.",
        }),
        body: l.trans({
          en: "`makeAccessTokenResponse(token, { req })` decides from the request who gets a body token. With no `req`, the body carries none.",
          ko: "`makeAccessTokenResponse(token, { req })`는 요청을 보고 본문 토큰을 줄지 정합니다. `req`가 없으면 본문에 토큰이 없습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Turn it off only for a page that needs the token.",
          ko: "토큰이 꼭 필요한 페이지일 때만 끕니다.",
        }),
        body: l.trans({
          en: "With `cookieOnly: false` every caller gets its tokens in the body and the cookies as well. The one-hour and seven-day lifetimes stay as they are.",
          ko: "`cookieOnly: false`면 모든 호출자가 본문 토큰과 쿠키를 함께 받습니다. 1시간과 7일이라는 수명은 그대로입니다.",
        }),
      },
    ];

    const bodyTokenColumns = [
      { key: "caller", label: l.trans({ en: "Caller", ko: "호출자" }) },
      { key: "answer", label: l.trans({ en: "What sign-in and refresh answer", ko: "로그인과 refresh의 응답" }) },
    ];
    const bodyTokenRows = [
      {
        caller: l.trans({ en: "A server-rendered page", ko: "서버 렌더링 페이지" }),
        answer: l.trans({
          en: "Cookies only, one hour. It gets no body token whatever header it sends.",
          ko: "쿠키만, 1시간. 어떤 헤더를 보내도 본문 토큰은 받지 못합니다.",
        }),
      },
      {
        caller: l.trans({
          en: "A native shell, or a client-rendered app on another origin",
          ko: "네이티브 셸, 다른 origin의 클라이언트 렌더링 앱",
        }),
        answer: l.trans({
          en: "Body tokens, seven days, and no session cookie. `fetch` sends the header for it.",
          ko: "본문 토큰, 7일, 세션 쿠키 없음. 헤더는 `fetch`가 알아서 보냅니다.",
        }),
      },
      {
        caller: l.trans({ en: "A server, a script or a test", ko: "서버, 스크립트, 테스트" }),
        answer: l.trans({
          en: "The same, once it sends `x-akan-session-tokens: body` itself.",
          ko: "`x-akan-session-tokens: body`를 직접 보내면 같은 응답을 받습니다.",
        }),
      },
      {
        caller: l.trans({ en: "Any caller that holds a session cookie", ko: "세션 쿠키를 가진 모든 호출자" }),
        answer: l.trans({
          en: "Cookies only: asking is not enough once a cookie session exists.",
          ko: "쿠키만. 쿠키 세션이 이미 있으면 요청해도 받지 못합니다.",
        }),
      },
    ];
    const bodyTokenNotes: Note[] = [
      {
        lead: l.trans({ en: "Keep the refresh token yourself.", ko: "refresh token은 직접 보관합니다." }),
        body: l.trans({
          en: "Such a caller sends it back in the body of `refreshJwt`. A native app keeps it in `secretStorage`, the OS credential store.",
          ko: "이런 호출자는 `refreshJwt` 본문에 다시 실어 보냅니다. 네이티브 앱은 OS 자격 증명 저장소인 `secretStorage`에 둡니다.",
        }),
      },
      {
        lead: l.trans({ en: "Allow the header at the edge.", ko: "edge에서 헤더를 허용합니다." }),
        body: l.trans({
          en: "A proxy that answers CORS preflights from its own list must name `x-akan-session-tokens`, or a cross-origin sign-in fails before it reaches the app.",
          ko: "CORS preflight에 자체 목록으로 답하는 프록시는 `x-akan-session-tokens`를 허용해야 합니다. 아니면 다른 origin의 로그인이 앱에 닿기도 전에 실패합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Spare such a page its CORS preflights.",
          ko: "이런 페이지의 CORS preflight를 없앱니다.",
        }),
        body: l.trans({
          en: "A browser asks before it sends a token to a new URL of another origin. `setCrossSite({ enclosedCalls: true })` saves that round trip: the page sends a call as a `POST` of `text/plain;akan=call` to `/api/_akan/call/<method>/…`, with its headers and body inside. The app's guards, limits and logs see the call itself.",
          ko: "브라우저는 다른 origin의 새 URL에 토큰을 보내기 전에 먼저 물어봅니다. `setCrossSite({ enclosedCalls: true })`를 켜면 이 왕복이 없어집니다. 페이지가 호출의 헤더와 본문을 `text/plain;akan=call` 본문에 담아 `/api/_akan/call/<method>/…`에 `POST`로 보내고, 앱의 guard, 제한, 로그는 원래 호출을 봅니다.",
        }),
      },
      {
        lead: l.trans({
          en: "It begins ten minutes after a server starts.",
          ko: "서버가 켜지고 10분 뒤부터 동작합니다.",
        }),
        body: l.trans({
          en: "Until then the server tells pages to call the usual way, so that every server of a rollout knows the new address first. A server started for a short test never shows it.",
          ko: "그 전까지 서버는 페이지에 평소대로 호출하라고 답합니다. 배포 중인 모든 서버가 새 주소를 먼저 알게 하기 위해서입니다. 잠깐 띄우는 테스트 서버에서는 볼 수 없습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Check the edge's path rules first.", ko: "먼저 edge의 경로 규칙을 확인합니다." }),
        body: l.trans({
          en: "It is off by default. A proxy's rule for an endpoint's path, such as `location /api/admin`, does not see a call sent to `/api/_akan/call/…`, or to `/apps/<name>/api/_akan/call/<method>/…` for a hosted app. Turn it on only where nothing in front goes by such a path, or where the rule names the new address too.",
          ko: "기본은 꺼짐입니다. `location /api/admin`처럼 엔드포인트 경로로 거르는 프록시 규칙은 `/api/_akan/call/…`로 오는 호출을 보지 못합니다. 호스팅한 앱의 호출은 `/apps/<name>/api/_akan/call/<method>/…`로 옵니다. 앞단에 이런 경로 규칙이 없거나 규칙에 새 주소도 넣었을 때만 켭니다.",
        }),
      },
      {
        lead: l.trans({ en: "The token is in the body.", ko: "토큰은 본문에 있습니다." }),
        body: l.trans({
          en: "A limit in front that is keyed on the `Authorization` header does not see it, so it does not hold for these calls.",
          ko: "`Authorization` 헤더를 기준으로 거는 앞단의 제한은 토큰을 보지 못하므로 이런 호출에는 걸리지 않습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "After a rollback one write may fail.",
          ko: "롤백 뒤에는 쓰기가 한 번 실패할 수 있습니다.",
        }),
        body: l.trans({
          en: "A server without this option has no such address. A page that was answered there less than 45 seconds ago may send one more write there. It fails without having run, and the next one goes the usual way.",
          ko: "이 옵션이 없는 서버에는 이런 주소가 없습니다. 그 주소에서 답을 받은 지 45초가 안 된 페이지는 쓰기를 한 번 더 그리로 보낼 수 있습니다. 그 쓰기는 실행되지 않은 채 실패하고, 다음 쓰기는 원래 방식으로 갑니다.",
        }),
      },
      {
        lead: l.trans({ en: "An agent is a different caller.", ko: "에이전트는 다른 호출자입니다." }),
        body: l.trans({
          en: "An MCP client gets its token from the OAuth flow, never from this header.",
          ko: "MCP 클라이언트는 이 헤더가 아니라 OAuth 흐름으로 토큰을 받습니다.",
        }),
      },
    ];

    const revokeColumns = [
      { key: "when", label: l.trans({ en: "What happens", ko: "일어난 일" }) },
      { key: "ends", label: l.trans({ en: "Sessions it ends", ko: "끝나는 세션" }) },
    ];
    const revokeRows = [
      {
        when: l.trans({ en: "Sign-out", ko: "로그아웃" }),
        ends: l.trans({ en: "The session that signed out.", ko: "로그아웃한 세션." }),
      },
      {
        when: l.trans({
          en: "A password change, a restriction, or a role taken away",
          ko: "비밀번호 변경, 이용 제한, 역할 회수",
        }),
        ends: l.trans({ en: "Every session of the account.", ko: "그 계정의 모든 세션." }),
      },
      {
        when: l.trans({
          en: "A refresh token used again, more than 10 seconds after its rotation",
          ko: "회전한 지 10초가 지난 refresh token의 재사용",
        }),
        ends: l.trans({
          en: "Every browser session of the account, with `shared.error.refreshTokenReuseDetected`.",
          ko: "그 계정의 모든 브라우저 세션. `shared.error.refreshTokenReuseDetected`로 답합니다.",
        }),
      },
      {
        when: l.trans({ en: "A device signed out from the device list", ko: "기기 목록에서 로그아웃시킨 기기" }),
        ends: l.trans({ en: "That session, or every other one.", ko: "그 세션, 또는 나머지 전부." }),
      },
    ];
    const revokeNotes: Note[] = [
      {
        lead: l.trans({ en: "The access token dies with its session.", ko: "access token도 세션과 함께 끝납니다." }),
        body: l.trans({
          en: "A token of a revoked session is refused for `RevokedSessions.deniedSeconds`, seven days: longer than any token of it can live.",
          ko: "폐기된 세션의 토큰은 `RevokedSessions.deniedSeconds`인 7일 동안 거부됩니다. 그 세션의 어떤 토큰보다 긴 시간입니다.",
        }),
      },
      {
        lead: l.trans({ en: "Its sockets close on every server.", ko: "소켓은 모든 서버에서 닫힙니다." }),
        body: l.trans({
          en: "`WsCredentialRevocation.revoke` closes each socket whose credential names the session, with code 4401. The client renews and reconnects, and a revoked one is refused.",
          ko: "`WsCredentialRevocation.revoke`가 그 세션을 가리키는 credential의 소켓을 4401 코드로 닫습니다. 클라이언트는 갱신 후 다시 연결하고, 폐기된 세션은 거부됩니다.",
        }),
      },
      {
        lead: l.trans({ en: "Other servers hear it over Redis.", ko: "다른 서버는 Redis로 전달받습니다." }),
        body: l.trans({
          en: "The channel is `<key prefix>ws:revoke`. A Redis ACL that lists channels must allow it.",
          ko: "채널은 `<key prefix>ws:revoke`입니다. 채널을 나열하는 Redis ACL이라면 이 채널을 허용해야 합니다.",
        }),
      },
      {
        lead: l.trans({ en: "A cache outage fails apart.", ko: "캐시 장애 때는 다르게 답합니다." }),
        body: l.trans({
          en: "When the revocation check cannot answer, a user's token is let through and an admin's is refused.",
          ko: "폐기 여부를 확인할 수 없으면 사용자 토큰은 통과시키고 관리자 토큰은 거부합니다.",
        }),
      },
    ];

    const deviceRows = [
      {
        key: "kind",
        type: '"browser" | "native" | "cli" | "signinAs"',
        desc: l.trans({
          en: "What signed in. `signinAs` is an admin acting as the user.",
          ko: "로그인한 쪽의 종류입니다. `signinAs`는 관리자의 대리 로그인입니다.",
        }),
      },
      {
        key: "userAgent",
        type: "string",
        desc: l.trans({ en: "The browser's user agent, to 512 characters.", ko: "브라우저의 user agent, 512자까지." }),
      },
      {
        key: "network",
        type: "string",
        desc: l.trans({
          en: "The address prefix only: an IPv4 /24 or an IPv6 /48. The full address is never stored.",
          ko: "주소의 앞부분만 남깁니다. IPv4는 /24, IPv6는 /48이며 전체 주소는 저장하지 않습니다.",
        }),
      },
      {
        key: "createdAt",
        type: "string",
        desc: l.trans({ en: "When the device signed in.", ko: "기기가 로그인한 시각." }),
      },
      {
        key: "lastUsedAt",
        type: "string",
        desc: l.trans({
          en: "When the session last refreshed. Unset until the first refresh.",
          ko: "세션이 마지막으로 refresh한 시각. 첫 refresh 전에는 비어 있습니다.",
        }),
      },
    ];
    const deviceNotes: Note[] = [
      {
        lead: l.trans({ en: "No endpoint ships for it.", ko: "엔드포인트는 직접 만듭니다." }),
        body: l.trans({
          en: "Call the three user service methods from your own module, with `Person` on the guards so no agent signs a device out.",
          ko: "사용자 service의 세 method를 앱 모듈에서 부르고, 에이전트가 기기를 로그아웃시키지 못하도록 가드에 `Person`을 둡니다.",
        }),
      },
      {
        lead: l.trans({ en: "The current session is `account.selfSid`.", ko: "지금 세션은 `account.selfSid`입니다." }),
        body: l.trans({
          en: "`revokeSigninSession` answers `false` for an id that is not a live session of that user.",
          ko: "`revokeSigninSession`은 그 사용자의 살아 있는 세션이 아닌 id에 `false`로 답합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Connected apps are not devices.", ko: "연결된 앱은 기기가 아닙니다." }),
        body: l.trans({
          en: "An OAuth client's grant is neither listed nor signed out here.",
          ko: "OAuth 클라이언트의 grant는 여기서 나열되지도, 로그아웃되지도 않습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Push tokens follow the session.", ko: "푸시 토큰은 세션을 따라갑니다." }),
        body: l.trans({
          en: "Signing a device out drops the push tokens that session registered.",
          ko: "기기를 로그아웃시키면 그 세션이 등록한 푸시 토큰도 지워집니다.",
        }),
      },
    ];

    const codeNotes: Note[] = [
      {
        lead: l.trans({ en: "A code is stored as an HMAC.", ko: "인증번호는 HMAC으로 저장합니다." }),
        body: l.trans({
          en: "`SignCode` keys it from the JWT secret, so a copied cache gives no codes away. Changing the secret turns codes already sent into wrong ones.",
          ko: "`SignCode`가 JWT secret에서 뽑은 키로 계산하므로, 캐시가 복사되어도 코드는 드러나지 않습니다. secret을 바꾸면 이미 보낸 코드는 틀린 코드가 됩니다.",
        }),
      },
      {
        lead: l.trans({ en: "One live code, five tries.", ko: "살아 있는 코드는 하나, 다섯 번까지 입력합니다." }),
        body: l.trans({
          en: "A phone code lives 3 minutes and an email code 10; a new request replaces the old one. An account takes 50 misses a day over all its codes, which `signup.codeLimits` changes along with how many are sent.",
          ko: "휴대폰 코드는 3분, 이메일 코드는 10분이고, 새로 요청하면 이전 코드를 대체합니다. 계정은 모든 코드를 합쳐 하루 50번까지 틀릴 수 있습니다. 이 횟수와 발송 횟수는 `signup.codeLimits`로 바꿉니다.",
        }),
      },
      {
        lead: l.trans({ en: "A password locks after ten misses.", ko: "비밀번호는 10번 틀리면 잠깁니다." }),
        body: l.trans({
          en: "Per account and caller address in 15 minutes, or fifty for the account from anywhere. Code and SSO sign-in stay open.",
          ko: "15분 안에 계정과 호출 주소별로 10번, 주소와 무관하게 계정당 50번입니다. 인증번호와 SSO 로그인은 계속 열려 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "A deleted account keeps its row.", ko: "삭제된 계정의 행은 남아 있습니다." }),
        body: l.trans({
          en: "`leave: { purgeAfterDays: 30 }` in the server env deletes it, for earlier leavers too. Within the hour the row loses its secret fields and nickname, and the member's own profile pictures are deleted. Only a `File` field of another record keeps one, not an `ID` field or a text. After 30 days the row and its `pushLog` go too.",
          ko: "완전히 지우려면 서버 env에 `leave: { purgeAfterDays: 30 }`을 적습니다. 먼저 탈퇴한 회원도 포함됩니다. 한 시간 안에 행의 secret 필드와 닉네임, 회원이 올린 프로필 사진이 지워집니다. 다른 기록의 `File` 필드가 가리키는 사진만 남고, `ID` 필드나 글로는 남지 않습니다. 30일 뒤에는 행과 `pushLog` 기록도 지워집니다.",
        }),
      },
      {
        lead: l.trans({ en: "A deleted account leaves a hash.", ko: "삭제된 계정은 hash를 남깁니다." }),
        body: l.trans({
          en: "Its phone and address are remembered for the re-signup limit: a year, or `signup.leaveRecordDays` (`0` keeps none). `signup.leaveHashKey` keys the hash; without it the key follows the JWT secret.",
          ko: "재가입 제한을 위해 전화번호와 주소를 1년 동안, 또는 `signup.leaveRecordDays`만큼 기억합니다(`0`이면 남기지 않음). hash의 키는 `signup.leaveHashKey`이고, 없으면 JWT secret에서 뽑습니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Sessions", ko: "세션" })}>
          <Docs.Title>{l.trans({ en: "Sessions", ko: "세션" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Signing in through `libs/shared` opens a session: a one-hour access token and a thirty-day refresh token. A browser holds both in HttpOnly cookies and never sees them. This page covers how long each lives, who gets a token in the answer's body, and how a session ends.",
                  ko: "`libs/shared`로 로그인하면 세션이 열립니다. 1시간짜리 access token과 30일짜리 refresh token입니다. 브라우저는 둘을 HttpOnly 쿠키로 갖고 직접 보지 못합니다. 이 페이지는 각 토큰의 수명, 응답 본문으로 토큰을 받는 호출자, 세션이 끝나는 방식을 다룹니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Words used on this page", ko: "이 페이지의 용어" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Lifetimes", ko: "수명" })}</Docs.SubSubTitle>
            <Docs.Table columns={lifetimeColumns} rows={lifetimeRows} />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Outside local operation the cookies carry the `__Host-` prefix, so a sibling subdomain cannot plant a copy. An OAuth client's token has its own lifetime, `oauth.accessTokenSeconds`.",
                  ko: "local 밖에서는 쿠키에 `__Host-` 접두사가 붙어, 형제 서브도메인이 사본을 심을 수 없습니다. OAuth 클라이언트의 토큰은 `oauth.accessTokenSeconds`라는 별도 수명을 따릅니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="renew" title={l.trans({ en: "Keeping A Session Alive", ko: "세션 유지하기" })}>
          <Docs.Title>{l.trans({ en: "Keeping A Session Alive", ko: "세션 유지하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "An hour is short, so something has to renew the token while a tab stays open. Mount `Auth.User` and `Auth.Admin` in the root layout: each renews its own identity, the user's `self` or the admin's `me`. An app created with `--libs true` has both already.",
                  ko: "1시간은 짧아서, 탭이 열려 있는 동안 누군가 토큰을 갱신해야 합니다. 루트 레이아웃에 `Auth.User`와 `Auth.Admin`을 마운트하세요. 각각 자기 신원, 즉 사용자의 `self`와 관리자의 `me`를 갱신합니다. `--libs true`로 만든 앱에는 둘 다 이미 들어 있습니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/page/_layout.tsx"
            code={`import { Auth } from "@libs/shared/ui";
import { rootLayout } from "akanjs/client";

export default rootLayout().render(({ children }) => (
  <>
    {children}
    <Auth.User />
    <Auth.Admin />
  </>
));`}
          />
          <Docs.Description>{notes(renewNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="cookie-only" title={l.trans({ en: "Cookie-Only Sessions", ko: "쿠키 전용 세션" })}>
          <Docs.Title>{l.trans({ en: "Cookie-Only Sessions", ko: "쿠키 전용 세션" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: 'A script that can read a token can leak it. So `session.cookieOnly` is on by default: sign-in, SSO completion and refresh answer a server-rendered page with the cookies alone. The body still has its fields, with `jwt: ""` and no `refreshToken`.',
                  ko: '토큰을 읽을 수 있는 스크립트는 토큰을 유출할 수도 있습니다. 그래서 `session.cookieOnly`는 기본으로 켜져 있습니다. 로그인, SSO 완료, refresh는 서버 렌더링 페이지에 쿠키만 내려 줍니다. 본문의 필드는 그대로지만 `jwt: ""`이고 `refreshToken`은 없습니다.',
                })}
              </Docs.CodeText>
            </div>
            {notes(cookieOnlyNotes)}
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/env/env.server.main.ts"
            code={`import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  session: { cookieOnly: false }, // [!code highlight]
};`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "An endpoint of your own that answers with a session passes the request it is answering:",
                ko: "세션으로 응답하는 엔드포인트를 직접 만든다면, 응답할 요청을 함께 넘깁니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/_invite/invite.signal.ts"
            code={`import { Account, makeAccessTokenResponse } from "@libs/shared/srvkit";
import { endpoint, Public, Req } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class InviteEndpoint extends endpoint(srv.invite, ({ mutation }) => ({
  signinWithInvite: mutation(cnst.util.AccessToken, { guards: [Public], mcp: false })
    .body("inviteCode", String)
    .with(Account)
    .with(Req)
    .exec(async function (inviteCode, account, req) {
      const token = await this.inviteService.signin(inviteCode, account);
      return makeAccessTokenResponse(token, { req }) as never; // [!code highlight]
    }),
})) {}`}
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="body-token" title={l.trans({ en: "Callers Without A Cookie", ko: "쿠키가 없는 호출자" })}>
          <Docs.Title>{l.trans({ en: "Callers Without A Cookie", ko: "쿠키가 없는 호출자" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A native shell, a client-rendered app on another origin, a server and a test cannot keep this server's cookies. They ask for the tokens in the body with one header, `x-akan-session-tokens: body`, and keep them themselves. Nothing renews a refused token for them, so theirs lives seven days.",
                  ko: "네이티브 셸, 다른 origin의 클라이언트 렌더링 앱, 서버, 테스트는 이 서버의 쿠키를 가질 수 없습니다. 이들은 `x-akan-session-tokens: body` 헤더 하나로 본문 토큰을 요청하고 직접 보관합니다. 거부된 토큰을 대신 갱신해 줄 것이 없으므로 이들의 토큰은 7일입니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.Table columns={bodyTokenColumns} rows={bodyTokenRows} stacked />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/script/signin.ts"
            code={`import { sessionTokenContract } from "akanjs/common";

const response = await fetch("https://koyo.com/api/user/signinWithPassword", {
  method: "POST",
  headers: { "content-type": "application/json", ...sessionTokenContract.makeHeaders() }, // [!code highlight]
  body: JSON.stringify({ accountId: "<account id>", password: "<password>" }),
});
const { jwt, refreshToken } = await response.json();`}
          />
          <Docs.Description>{notes(bodyTokenNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="revoke" title={l.trans({ en: "Revocation", ko: "세션 폐기" })}>
          <Docs.Title>{l.trans({ en: "Revocation", ko: "세션 폐기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A signed token cannot be taken back, so ending a session means refusing what it already issued. Revoking marks the session, refuses its refresh token, and closes its sockets, in that order.",
                ko: "서명된 토큰은 회수할 수 없으므로, 세션을 끝낸다는 것은 이미 발급된 것을 거부한다는 뜻입니다. 폐기는 세션에 표시를 남기고, refresh token을 거부하고, 소켓을 닫는 순서로 진행됩니다.",
              })}
            </div>
            <Docs.Table columns={revokeColumns} rows={revokeRows} />
            {notes(revokeNotes)}
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "An app with a session model of its own closes sockets the same way: `WsCredentialRevocation.revoke({ sid: [sessionId] })` from `akanjs/server`, where each key is a claim of the socket's token. A socket opened with a random key instead of a JWT has one claim, `sha256`: the hex SHA-256 of that key.",
                  ko: "자체 세션 모델을 가진 앱도 같은 방식으로 소켓을 닫습니다. `akanjs/server`의 `WsCredentialRevocation.revoke({ sid: [sessionId] })`를 부르며, 각 키는 소켓 토큰의 claim 이름입니다. JWT가 아닌 임의의 키로 연 소켓의 claim은 `sha256` 하나이며, 값은 그 키의 SHA-256을 16진수로 적은 것입니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: 'When a person loses a right but keeps the session, as when they leave a team, call `WsCredentialRevocation.recheckRooms({ "self.id": [userId] })` after the write. The guards of the rooms they joined run again on every server, and only the refused rooms are dropped, which their client hears as `onRevoked`. A live list whose query comes out different now is read again.',
                  ko: '팀에서 나간 경우처럼 세션은 그대로이고 권한만 잃었다면, 저장한 뒤 `WsCredentialRevocation.recheckRooms({ "self.id": [userId] })`를 부릅니다. 모든 서버에서 그 사람이 들어간 방의 guard를 다시 실행하고, 거부된 방만 내보내며, 클라이언트는 `onRevoked`로 압니다. 쿼리가 전과 달라진 live 목록은 새로 읽습니다.',
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="devices" title={l.trans({ en: "The Device List", ko: "기기 목록" })}>
          <Docs.Title>{l.trans({ en: "The Device List", ko: "기기 목록" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Every session remembers the device that opened it, so a user can see where they are signed in and sign a lost phone out. Each row carries:",
                ko: "모든 세션은 자신을 연 기기를 기억하므로, 사용자는 어디에 로그인되어 있는지 보고 잃어버린 휴대폰을 로그아웃시킬 수 있습니다. 각 행에 담기는 값입니다:",
              })}
            </div>
            <Docs.OptionTable items={deviceRows} />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/_device/device.service.ts"
            code={`import { serve } from "akanjs/service";

import type * as srv from "../srv";

export class DeviceService extends serve("device" as const, ({ service }) => ({
  userService: service<srv.shared.UserService>(),
})) {
  async list(userId: string) {
    return await this.userService.listSigninSessions(userId);
  }
  async signOut(userId: string, sessionId: string) {
    return await this.userService.revokeSigninSession(userId, sessionId);
  }
  async signOutOthers(userId: string, currentSessionId: string) {
    return await this.userService.revokeOtherSigninSessions(userId, currentSessionId);
  }
}`}
          />
          <Docs.Description>{notes(deviceNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="codes" title={l.trans({ en: "Codes And Lockouts", ko: "인증번호와 잠금" })}>
          <Docs.Title>{l.trans({ en: "Codes And Lockouts", ko: "인증번호와 잠금" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A session is only as strong as the sign-in that opened it. Three rules guard that door, and none needs configuring:",
                ko: "세션은 그것을 연 로그인만큼만 안전합니다. 세 가지 규칙이 그 문을 지키며, 따로 설정할 것은 없습니다:",
              })}
            </div>
            {notes(codeNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/general/auth",
                  title: l.trans({ en: "Authorization", ko: "인증과 권한" }),
                  desc: l.trans({
                    en: "The guards that judge the account a session carries.",
                    ko: "세션에 담긴 account를 판정하는 가드.",
                  }),
                },
                {
                  href: "/cheatsheet/general/sso#security-signal",
                  title: l.trans({ en: "Single Sign-On", ko: "Single Sign-On" }),
                  desc: l.trans({
                    en: "Provider sign-in, the admin sign-in policy and the security signal hook.",
                    ko: "provider 로그인, 관리자 로그인 정책, 보안 신호 hook.",
                  }),
                },
                {
                  href: "/cheatsheet/general/mcp-auth#revoke",
                  title: l.trans({ en: "OAuth For Agents", ko: "에이전트를 위한 OAuth" }),
                  desc: l.trans({
                    en: "The token an agent holds, and how a connected app's grant is closed.",
                    ko: "에이전트가 갖는 토큰과, 연결된 앱의 grant를 닫는 방법.",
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
