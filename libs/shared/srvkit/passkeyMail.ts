export interface PasskeyMailText {
  subject: string;
  text: string;
}

export class PasskeyMail {
  static added(name: string, host: string): PasskeyMailText {
    return {
      subject: `[${host}] A passkey was added`,
      text: `The passkey "${name}" can now sign in to your ${host} account. 이제 패스키 "${name}"(으)로 ${host}에 로그인할 수 있습니다.

If you did not add it, sign in, remove it in your account settings and change your password. 직접 추가하지 않았다면 로그인해서 계정 설정에서 삭제하고 비밀번호를 바꿔주세요.
`,
    };
  }

  static removed(name: string, host: string): PasskeyMailText {
    return {
      subject: `[${host}] A passkey was removed`,
      text: `The passkey "${name}" no longer signs in to your ${host} account. 패스키 "${name}"(으)로는 더 이상 ${host}에 로그인할 수 없습니다.

Your other ways of signing in still work. If you did not remove it, sign in and change your password. 다른 로그인 방법은 그대로입니다. 직접 삭제하지 않았다면 로그인해서 비밀번호를 바꿔주세요.
`,
    };
  }

  static removedByMove(names: string[], host: string, toAnotherPerson: boolean): PasskeyMailText {
    const addAgain = "You can add them again in your account settings. ";
    const addAgainKo = "계정 설정에서 다시 추가할 수 있습니다. ";
    return {
      subject: `[${host}] Your passkeys were removed`,
      text: `An administrator changed the email address or phone number of your ${host} account, so these passkeys no longer sign in. 관리자가 ${host} 계정의 이메일이나 전화번호를 바꿔서 아래 패스키로는 더 이상 로그인할 수 없습니다.

${PasskeyMail.#listOf(names)}

${toAnotherPerson ? "" : addAgain}If you did not ask for the change, contact support. ${toAnotherPerson ? "" : addAgainKo}요청한 적이 없다면 고객센터에 문의해주세요.
`,
    };
  }

  static keptAfterNewPassword(names: string[], host: string): PasskeyMailText {
    return {
      subject: `[${host}] Your password was changed, your passkeys still sign in`,
      text: `The password of your ${host} account was changed. These passkeys still sign in. ${host} 비밀번호가 변경되었습니다. 아래 패스키로는 계속 로그인할 수 있습니다.

${PasskeyMail.#listOf(names)}

Remove any you do not recognize in your account settings. 모르는 패스키가 있다면 계정 설정에서 삭제해주세요.
`,
    };
  }

  static #listOf(names: string[]) {
    return names.map((name) => `- ${name}`).join("\n");
  }
}
