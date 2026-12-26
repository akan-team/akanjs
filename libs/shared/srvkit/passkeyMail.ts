import type { MailNotice } from "@libs/util/srvkit";
import type { translate } from "../lib/dict";

export type PasskeyNotice = MailNotice<Parameters<typeof translate>[1]>;

export class PasskeyMail {
  static added(name: string): PasskeyNotice {
    return {
      subject: "passkey.addedMailSubject",
      title: "passkey.addedMailTitle",
      paragraphs: ["passkey.addedMailBody"],
      notes: ["passkey.addedMailNote"],
      ...PasskeyMail.#about([name]),
    };
  }

  static removed(name: string): PasskeyNotice {
    return {
      subject: "passkey.removedMailSubject",
      title: "passkey.removedMailTitle",
      paragraphs: ["passkey.removedMailBody"],
      notes: ["passkey.removedMailNote"],
      ...PasskeyMail.#about([name]),
    };
  }

  static removedByMove(names: string[], toAnotherPerson: boolean): PasskeyNotice {
    return {
      subject: "passkey.movedMailSubject",
      title: "passkey.movedMailTitle",
      paragraphs: ["passkey.movedMailBody"],
      notes: [...(toAnotherPerson ? [] : ["passkey.movedMailAddAgain" as const]), "passkey.movedMailNote"],
      ...PasskeyMail.#about(names),
    };
  }

  static keptAfterNewPassword(names: string[]): PasskeyNotice {
    return {
      subject: "passkey.keptMailSubject",
      title: "passkey.keptMailTitle",
      paragraphs: ["passkey.keptMailBody"],
      notes: ["passkey.keptMailNote"],
      ...PasskeyMail.#about(names),
    };
  }

  static #about(names: string[]) {
    const rows = names.map((name) => ["passkey.modelName", name] as const);
    return { rows, footer: "passkey.mailFooter" as const };
  }
}
