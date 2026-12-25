import { modelDictionary } from "akanjs/dictionary";

import type { Passkey, PasskeyInsight } from "./passkey.constant";
import type { PasskeyFilter } from "./passkey.document";
import type { PasskeyEndpoint, PasskeySlice } from "./passkey.signal";

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) =>
    t(["Passkey", "패스키"]).desc([
      "A key on a device or in a password manager that signs its owner in",
      "기기나 비밀번호 관리자에 보관되어 주인을 로그인시키는 키",
    ]),
  )
  .model<Passkey>((t) => ({
    name: t(["Name", "이름"]).desc(["What its owner calls it", "주인이 부르는 이름"]),
    user: t(["User", "사용자"]).desc(["The member it signs in", "이 패스키로 로그인하는 회원"]),
    credentialId: t(["Credential ID", "자격 증명 ID"]).desc(["The id the device gave it", "기기가 붙인 자격 증명 ID"]),
    publicKey: t(["Public Key", "공개 키"]).desc([
      "The key its signatures are checked with",
      "서명을 확인하는 공개 키",
    ]),
    counter: t(["Counter", "사용 횟수"]).desc(["The device's own count of uses", "기기가 센 사용 횟수"]),
    transports: t(["Transports", "연결 방식"]).desc([
      "How a browser reaches the device",
      "브라우저가 기기에 닿는 방식",
    ]),
    backedUp: t(["Synced", "동기화됨"]).desc([
      "Whether it is also on the owner's other devices",
      "주인의 다른 기기에도 있는지 여부",
    ]),
    lastUsedAt: t(["Last Used At", "마지막 사용"]).desc(["When it last signed in", "마지막으로 로그인한 시각"]),
  }))
  .insight<PasskeyInsight>((t) => ({}))
  .query<PasskeyFilter>((fn) => ({
    ofUser: fn(["Of User", "사용자의 패스키"])
      .desc(["The passkeys of one member", "한 회원의 패스키"])
      .arg((t) => ({ userId: t(["User ID", "사용자 ID"]).desc(["The member", "회원"]) })),
  }))
  .sort<PasskeyFilter>((t) => ({}))
  .slice<PasskeySlice>((fn) => ({
    inSelf: fn(["My Passkeys", "내 패스키"])
      .desc(["The passkeys of the signed-in member", "로그인한 회원의 패스키"])
      .arg((t) => ({})),
    inUser: fn(["Passkeys Of A Member", "회원의 패스키"])
      .desc(["The passkeys of one member, for an administrator", "관리자가 보는 한 회원의 패스키"])
      .arg((t) => ({ userId: t(["User ID", "사용자 ID"]).desc(["The member", "회원"]) })),
  }))
  .endpoint<PasskeyEndpoint>((fn) => ({
    getPasskeyPrompt: fn(["Get Passkey Prompt", "패스키 추가 옵션 조회"])
      .desc([
        "Answers the options a new passkey is made with, or the proof still missing",
        "새 패스키를 만들 옵션이나 먼저 필요한 확인을 돌려줍니다",
      ])
      .arg((t) => ({})),
    startPasskey: fn(["Start Adding A Passkey", "패스키 추가 시작"])
      .desc([
        "Answers the options a new passkey is made with, for a sign-in that is not recent",
        "로그인한 지 오래됐을 때 비밀번호를 확인하고 새 패스키를 만들 옵션을 돌려줍니다",
      ])
      .arg((t) => ({
        password: t(["Password", "비밀번호"]).desc(["The account's password", "계정 비밀번호"]),
      })),
    addPasskey: fn(["Add Passkey", "패스키 추가"])
      .desc(["Stores the passkey the browser made", "브라우저가 만든 패스키를 저장합니다"])
      .arg((t) => ({
        ticket: t(["Ticket", "티켓"]).desc(["The ticket of the start", "시작할 때 받은 티켓"]),
        answer: t(["Answer", "응답"]).desc(["What the browser answered", "브라우저의 응답"]),
      })),
    removePasskeyOfSelf: fn(["Remove My Passkey", "내 패스키 삭제"])
      .desc([
        "Removes a passkey of the member, or answers the proof still missing",
        "회원의 패스키를 삭제하거나 먼저 필요한 확인을 돌려줍니다",
      ])
      .arg((t) => ({
        passkeyId: t(["Passkey ID", "패스키 ID"]).desc(["The passkey to remove", "삭제할 패스키"]),
        password: t(["Password", "비밀번호"]).desc([
          "The account's password, when the sign-in is not recent",
          "로그인한 지 오래됐을 때 필요한 계정 비밀번호",
        ]),
      })),
    startPasskeySignin: fn(["Start Passkey Sign-in", "패스키 로그인 시작"])
      .desc([
        "Answers the options a sign-in needs, or nothing where passkeys are off",
        "로그인에 필요한 옵션을 돌려주고, 패스키를 쓰지 않는 앱이면 아무것도 돌려주지 않습니다",
      ])
      .arg((t) => ({})),
    signinWithPasskey: fn(["Sign In With Passkey", "패스키로 로그인"])
      .desc(["Signs in the member the passkey belongs to", "패스키의 주인을 로그인시킵니다"])
      .arg((t) => ({
        ticket: t(["Ticket", "티켓"]).desc(["The ticket of the start", "시작할 때 받은 티켓"]),
        answer: t(["Answer", "응답"]).desc(["What the browser answered", "브라우저의 응답"]),
      })),
  }))
  .error({
    passkeyOff: ["This app does not use passkeys", "이 앱은 패스키를 쓰지 않습니다."],
    attemptEnded: ["That took too long. Please try again", "시간이 지나 다시 시도해야 합니다."],
    notAccepted: [
      "This passkey was not accepted. It may have been removed; sign in another way",
      "삭제되었을 수 있는 패스키입니다. 다른 방법으로 로그인해야 합니다.",
    ],
    alreadyAdded: ["This passkey was added before", "이미 추가한 적이 있는 패스키입니다."],
    notOwnSession: [
      "Only the member can add or remove a passkey. Please sign in again",
      "패스키는 본인만 추가하고 삭제할 수 있어 다시 로그인해야 합니다.",
    ],
    rpIdNotDomain: [
      "`security.passkey.rpId` is a domain alone, such as example.com, without https://, a port or a path: {rpId}",
      "`security.passkey.rpId`에는 https://, 포트, 경로 없이 example.com 같은 도메인만 적어야 합니다: {rpId}.",
    ],
    noOtherWayIn: [
      "Add an email or a phone number first, so a lost passkey does not lock you out",
      "패스키를 잃어도 로그인할 수 있도록 이메일이나 전화번호를 먼저 등록해야 합니다.",
    ],
    tooManyPasskeys: [
      "An account holds {max} passkeys. Remove one you no longer use",
      "패스키는 {max}개까지 등록할 수 있어, 쓰지 않는 패스키를 먼저 삭제해야 합니다.",
    ],
    nameEmpty: ["Enter a name", "이름을 입력해야 합니다."],
  })
  .translate({
    signin: ["Sign in with a passkey", "패스키로 로그인"],
    add: ["Add a passkey", "패스키 추가"],
    addDesc: [
      "Sign in with your fingerprint, face or screen lock instead of a password.",
      "비밀번호 대신 지문, 얼굴, 화면 잠금으로 로그인합니다.",
    ],
    create: ["Create passkey", "패스키 만들기"],
    askPassword: [
      "You signed in a while ago. Enter your password to continue.",
      "로그인한 지 오래됐습니다. 계속하려면 비밀번호를 입력해주세요.",
    ],
    askSignin: [
      "You signed in a while ago. Sign out and in again, then come back here.",
      "로그인한 지 오래됐습니다. 로그아웃했다가 다시 로그인한 뒤 다시 시도해주세요.",
    ],
    continue: ["Continue", "계속"],
    rename: ["Rename", "이름 변경"],
    added: ["Added {date}", "{date} 추가"],
    lastUsed: ["last used {date}", "{date} 마지막 사용"],
    neverUsed: ["not used yet", "아직 사용 안 함"],
    addSuccess: ["The passkey was added", "패스키를 추가했습니다"],
    heldHere: ["This device already holds one of your passkeys", "이 기기에는 이미 회원님의 패스키가 있습니다"],
    failed: ["The browser could not use a passkey", "브라우저에서 패스키를 쓰지 못했습니다"],
    removeDesc: [
      "It will no longer sign in here. Delete it on the device too, or the device keeps offering it.",
      "삭제하면 이 패스키로 로그인할 수 없습니다. 기기에서도 삭제해야 로그인할 때 목록에 나오지 않습니다.",
    ],
    removeSuccess: ["The passkey was removed", "패스키를 삭제했습니다"],
    removedByMove: [
      "If the account already has one, replacing it removes this member's passkeys ({num}): whoever used the account before could still sign in with them.",
      "이미 등록된 값을 바꾸면 이 회원의 패스키 {num}개가 삭제됩니다. 그대로 두면 이전에 계정을 쓰던 사람이 계속 로그인할 수 있기 때문입니다.",
    ],
    empty: ["No passkeys yet", "아직 패스키가 없습니다"],
    addedMailSubject: ["[{brand}] A passkey was added", "[{brand}] 패스키가 추가되었습니다"],
    addedMailTitle: ["A passkey was added", "패스키가 추가되었습니다"],
    addedMailBody: [
      "This passkey can now sign in to your {brand} account.",
      "이제 아래 패스키로 {brand} 계정에 로그인할 수 있습니다.",
    ],
    addedMailNote: [
      "If you did not add it, sign in, remove it in your account settings and change your password.",
      "직접 추가하지 않았다면 로그인해서 계정 설정에서 삭제하고 비밀번호를 바꿔 주세요.",
    ],
    removedMailSubject: ["[{brand}] A passkey was removed", "[{brand}] 패스키가 삭제되었습니다"],
    removedMailTitle: ["A passkey was removed", "패스키가 삭제되었습니다"],
    removedMailBody: [
      "This passkey no longer signs in to your {brand} account. Your other ways of signing in still work.",
      "아래 패스키로는 더 이상 {brand} 계정에 로그인할 수 없습니다. 다른 로그인 방법은 그대로입니다.",
    ],
    removedMailNote: [
      "If you did not remove it, sign in and change your password.",
      "직접 삭제하지 않았다면 로그인해서 비밀번호를 바꿔 주세요.",
    ],
    movedMailSubject: ["[{brand}] Your passkeys were removed", "[{brand}] 패스키가 모두 삭제되었습니다"],
    movedMailTitle: ["Your passkeys were removed", "패스키가 모두 삭제되었습니다"],
    movedMailBody: [
      "An administrator changed the email address or phone number of your {brand} account, so these passkeys no longer sign in.",
      "관리자가 {brand} 계정의 이메일이나 전화번호를 바꿔서 아래 패스키로는 더 이상 로그인할 수 없습니다.",
    ],
    movedMailAddAgain: ["You can add them again in your account settings.", "계정 설정에서 다시 추가할 수 있습니다."],
    movedMailNote: [
      "If you did not ask for the change, contact support.",
      "요청한 적이 없다면 고객센터에 문의해 주세요.",
    ],
    keptMailSubject: [
      "[{brand}] Your password was changed, your passkeys still sign in",
      "[{brand}] 비밀번호가 변경되었고, 패스키는 그대로입니다",
    ],
    keptMailTitle: ["Your passkeys still sign in", "패스키로는 계속 로그인할 수 있습니다"],
    keptMailBody: [
      "The password of your {brand} account was changed. These passkeys still sign in.",
      "{brand} 계정의 비밀번호가 변경되었습니다. 아래 패스키로는 계속 로그인할 수 있습니다.",
    ],
    keptMailNote: [
      "Remove any you do not recognize in your account settings.",
      "모르는 패스키가 있다면 계정 설정에서 삭제해 주세요.",
    ],
    mailFooter: [
      "{brand} sent this mail because a way to sign in to your account changed.",
      "계정의 로그인 방법이 바뀌어 {brand}에서 자동으로 보낸 메일입니다.",
    ],
  });
