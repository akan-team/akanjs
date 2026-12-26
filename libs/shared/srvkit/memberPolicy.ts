import type { option as utilOption } from "@libs/util/server";

import { Err } from "../lib/dict";

type SsoType = utilOption.SSOType;

export interface SignupCandidate {
  accountId: string | null; // the address, or `<provider>:<id>` where the provider vouches for no address
  phone: string | null;
  ssoType: SsoType | null;
}

export interface MemberPolicyRules {
  /** Whether this person may sign up: asked when a draft takes an address, a phone or an SSO account, and as it activates. */
  canSignup?: (candidate: SignupCandidate) => boolean | Promise<boolean>;
  /** Whether members may sign up or in with this provider. An operator's sign-in follows `setAdminSsoPolicy`. */
  canSso?: (ssoType: SsoType) => boolean | Promise<boolean>;
}

let rules: MemberPolicyRules = {};
let memberSso: readonly SsoType[] | null = null;

/** Called from an app's `lib/option.ts`. Without it everyone may sign up, with every provider the app configured. */
export const setMemberPolicy = (next: MemberPolicyRules) => {
  rules = next;
};

export class MemberPolicy {
  static get asksOnSignup() {
    return !!rules.canSignup;
  }
  static async assertSignup({ accountId = null, phone = null, ssoType = null }: Partial<SignupCandidate>) {
    if (rules.canSignup && !(await rules.canSignup({ accountId, phone, ssoType })))
      throw new Err("user.error.signupNotAllowed", {}, { statusCode: 403 });
  }
  /** The providers `signup.memberSso` names; `null` leaves them all to `canSso`. */
  static limitSso(ssoTypes: readonly SsoType[] | null) {
    memberSso = ssoTypes;
  }
  static async admitsSso(ssoType: SsoType) {
    if (memberSso && !memberSso.includes(ssoType)) return false;
    return !rules.canSso || (await rules.canSso(ssoType));
  }
  static async assertSso(ssoType: SsoType) {
    if (!(await MemberPolicy.admitsSso(ssoType)))
      throw new Err("user.error.memberSsoNotAllowed", { ssoType }, { statusCode: 403 });
  }
}
