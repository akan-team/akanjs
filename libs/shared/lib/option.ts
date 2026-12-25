import { resolveJwtSecret } from "@libs/util/srvkit";
import { getEnv } from "akanjs/base";
import { AkanOption } from "akanjs/server";
import {
  AccountMiddleware,
  type CallerAccount,
  DepartedMembers,
  type LeaveOptions,
  MemberPolicy,
  type OAuthOptions,
  oauthResourceResolver,
  PasskeyVerifier,
  type RemoteOptions,
  resolveOAuthOptions,
  resolveRemoteOptions,
  type SessionOptions,
  SessionRenewal,
  SignChallenge,
  SignCode,
  type SignCodeLimits,
  SsoProvider,
  verifyAkanAccessToken,
  WebSession,
} from "../srvkit";
import type * as cnst from "./cnst";
import type { LibOptions } from "./srv";
import { Verify } from "./user/user.constant";

export interface AccountInfo {
  accountId: string;
  password: string;
}

export interface SignupOptions {
  // A prepare user opens only while holding one of these verifies; `[]` admits every sign-up, and
  // `[...Verify.provesIdentity]` any verify but `password`. Unset follows `requireVerifiedEmail`.
  activateVerifies?: cnst.Verify["value"][];
  // Unset or true asks a draft that names an accountId for a verify that proves an email address: `email` plus the
  // email-based SSOs. github is not one, because its accountId is the GitHub user id, not an address. A draft whose
  // accountId is no address (none, for a wallet or phone sign-up, or `github:<id>`) takes `Verify.provesIdentity`;
  // `false` takes that for all.
  requireVerifiedEmail?: boolean;
  codeLimits?: Partial<SignCodeLimits>;
  // How long a departure is remembered, for `setting.resignupDays` to be told by; `0` remembers none. Unset, a year.
  leaveRecordDays?: number;
  // Keys the hash a departed phone or email is remembered under; unset, a key drawn from the JWT secret. Changing either
  // forgets the departures recorded under it.
  leaveHashKey?: string;
  // True refuses an email sign-up under another spelling (`foldAccountId`) of a live account's mailbox; SSO passes.
  oneAccountPerMailbox?: boolean;
  // Providers a member may sign in or up with; unset admits every configured one. Operators follow `setAdminSsoPolicy`.
  memberSso?: cnst.SsoType["value"][];
}

export interface SignupPolicy {
  activateVerifies: cnst.Verify["value"][];
  idlessActivateVerifies: cnst.Verify["value"][];
  oneAccountPerMailbox: boolean;
}

export interface NativeSsoOptions {
  // Deep link schemes a native app may take an SSO code back on; unset admits the app's own name only.
  callbackSchemes?: string[];
  // Providers whose native sign-in comes back to the first hostname, which must be a callback registered with each.
  primaryHostFor?: cnst.SsoType["value"][];
}

export interface NativeSsoPolicy {
  callbackSchemes: string[];
  primaryHostFor: cnst.SsoType["value"][];
}

export interface UploadOptions {
  // An uploaded picture loses the place it was taken, since anyone who has a file's address may open it; true keeps it.
  keepPhotoPlace?: boolean;
  // The largest file sent in parts (`startFileUpload`, `st.do.sendFileInParts`), 2 GB unless set and 15 GB at most.
  // `addFiles` keeps its 100 MB.
  maxFileBytes?: number;
  // How long a file sent in parts may take, in hours: 24 unless set, 168 at most.
  keyHours?: number;
}

export interface UploadPolicy {
  keepPhotoPlace: boolean;
  maxFileBytes: number;
  keyHours: number;
}

export type ModulesOptions = LibOptions & {
  rootAdminInfo?: AccountInfo;
  // Boot only creates a missing root admin; set this to also put its configured password and superAdmin roles back.
  resetRootAdmin?: boolean;
  oauth?: OAuthOptions;
  remote?: RemoteOptions;
  // The app's `setMcp({ excludeEndpoints })`, which the server keeps private; an OAuth client's token is refused there.
  offShelfEndpoints?: string[];
  signup?: SignupOptions;
  leave?: LeaveOptions;
  nativeSso?: NativeSsoOptions;
  session?: SessionOptions;
  upload?: UploadOptions;
};

export const option = new AkanOption<ModulesOptions>()
  .use((options) => {
    SsoProvider.configure(options.security?.sso ?? {});
    PasskeyVerifier.configure(options.security?.passkey);
    WebSession.configure(options.session);
    if (options.signup?.codeLimits) SignCode.setLimits(options.signup.codeLimits);
    MemberPolicy.limitSso(options.signup?.memberSso ?? null);
    const { appName, environment } = getEnv();
    SignChallenge.configureLeaveRecord({
      hashKey: options.signup?.leaveHashKey ?? resolveJwtSecret(appName, environment, options.security?.jwtSecret),
      days: options.signup?.leaveRecordDays ?? 365,
    });
    return {
      rootAdminInfo: options.rootAdminInfo,
      resetRootAdmin: options.resetRootAdmin ?? false,
      oauthOption: resolveOAuthOptions(options),
      remoteOption: resolveRemoteOptions(options),
      signupPolicy: {
        activateVerifies:
          options.signup?.activateVerifies ??
          (options.signup?.requireVerifiedEmail === false ? [...Verify.provesIdentity] : [...Verify.provesEmail]),
        idlessActivateVerifies: options.signup?.activateVerifies ?? [...Verify.provesIdentity],
        oneAccountPerMailbox: options.signup?.oneAccountPerMailbox ?? false,
      } satisfies SignupPolicy,
      leavePolicy: DepartedMembers.policyOf(options.leave),
      nativeSsoPolicy: {
        callbackSchemes: options.nativeSso?.callbackSchemes ?? [getEnv().appName],
        primaryHostFor: options.nativeSso?.primaryHostFor ?? [],
      } satisfies NativeSsoPolicy,
      uploadPolicy: {
        keepPhotoPlace: options.upload?.keepPhotoPlace ?? false,
        //? A file goes in 1000 parts at the most, and the server takes no part past 16 MB (`ServerLimits`).
        maxFileBytes: Math.min(options.upload?.maxFileBytes ?? 2 * 1024 ** 3, 15 * 1024 ** 3),
        //? A sign-out is remembered for seven days, so a key that lived longer would come back to life after it.
        keyHours: Math.min(options.upload?.keyHours ?? 24, 7 * 24),
      } satisfies UploadPolicy,
    };
  })
  //? The framework keys `by: "account"` on the token's own id, so every session of one person would count apart.
  .setRateLimit({
    accountKey: (account) => {
      const caller = account as CallerAccount | null;
      return caller?.self?.id ?? caller?.me?.id ?? null;
    },
  })
  // The MCP resource server trusts exactly the tokens this lib's authorization server mints: same signing secret,
  // same app and environment, `aud` naming the MCP endpoint. Naming the issuer is also what makes `/mcp` demand a
  // credential, which is the only thing that makes an MCP client start the OAuth flow at all.
  //? `verify` is set even with OAuth off: the framework budgets a verified bearer per token, an unverified one per IP.
  .setMcp((options) => {
    const oauth = resolveOAuthOptions(options);
    const { appName, environment } = getEnv();
    const jwtSecret = resolveJwtSecret(appName, environment, options.security?.jwtSecret);
    const verify = (token: string) => verifyAkanAccessToken(token, jwtSecret);
    if (!oauth.enabled) return { auth: { verify } };
    const resolve = oauthResourceResolver(oauth);
    return { auth: { authorizationServers: [oauth.issuer], resource: oauth.resource, resolve, verify } };
  })
  .setSessionRefresh((request) => SessionRenewal.setCookiesFor(request))
  .applyMiddleware(AccountMiddleware);
