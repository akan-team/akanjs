import { scalarDictionary } from "akanjs/dictionary";

import type { PasskeyPrompt, PasskeyProof } from "./passkeyPrompt.constant";

export const dictionary = scalarDictionary(["en", "ko"])
  .of((t) =>
    t(["Passkey Prompt", "패스키 요청"]).desc([
      "What the browser needs to make or use a passkey",
      "브라우저가 패스키를 만들거나 쓰는 데 필요한 값",
    ]),
  )
  .model<PasskeyPrompt>((t) => ({
    ticket: t(["Ticket", "티켓"]).desc([
      "Names this one attempt when the answer is sent",
      "응답을 보낼 때 이 시도를 가리키는 값",
    ]),
    options: t(["Options", "옵션"]).desc(["Options the browser takes", "브라우저에 넘기는 옵션"]),
    asks: t(["Asks", "필요한 확인"]).desc([
      "What the person proves first, when the sign-in is not recent",
      "로그인한 지 오래됐을 때 먼저 확인할 것",
    ]),
  }))
  .enum<PasskeyProof>("passkeyProof", (t) => ({
    password: t(["Password", "비밀번호"]).desc(["The account's password", "계정의 비밀번호"]),
    signin: t(["Sign In Again", "다시 로그인"]).desc(["A new sign-in", "새 로그인"]),
  }));
