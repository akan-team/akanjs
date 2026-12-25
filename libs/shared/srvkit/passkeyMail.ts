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

  static keptAfterReset(names: string[], host: string): PasskeyMailText {
    const list = names.map((name) => `- ${name}`).join("\n");
    return {
      subject: `[${host}] Your password was reset, your passkeys still sign in`,
      text: `The password of your ${host} account was reset. These passkeys still sign in. ${host} 비밀번호가 재설정되었습니다. 아래 패스키로는 계속 로그인할 수 있습니다.

${list}

Remove any you do not recognize in your account settings. 모르는 패스키가 있다면 계정 설정에서 삭제해주세요.
`,
    };
  }
}
