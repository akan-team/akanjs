import type {
  DiscordApiOptions,
  EmailApiOptions,
  GithubOptions,
  IpfsApiOptions,
  ObjectStorageOptions,
  PurpleApiOptions,
  PushNotificationServerOptions,
  StorePurchaseOptions,
} from "@libs/util/srvkit";
import { assertJwtSecretConfigured, generateHost, generateHosts, resolveJwtSecret } from "@libs/util/srvkit";
import { getEnv, type SshOptions } from "akanjs/base";
import { AkanOption } from "akanjs/server";
import type { LibOptions } from "./srv";

export interface RedisOptions {
  username?: string;
  password?: string;
  sshOptions?: SshOptions;
}
export interface Wallet {
  address: string;
  privateKey: string;
}

export const ssoTypes = ["github", "google", "facebook", "apple", "naver", "kakao"] as const;
export type SSOType = (typeof ssoTypes)[number];

export interface SSOCredential {
  clientID: string;
  clientSecret?: string; //apple의 경우 keypath
}
export type AppleCredential = SSOCredential & {
  teamID: string;
  keyID: string;
  keyFilePath?: string;
  privateKey?: string; //? the .p8 file's text itself, for a deployment that hands out secrets and no files
};
export type SSOOptions = {
  [key in SSOType]?: SSOCredential | AppleCredential;
};

export interface PasskeyOptions {
  //? The domain passkeys belong to ("example.com" serves "app.example.com" too); changing it orphans every passkey made.
  rpId: string;
  name?: string; // the service name a device shows beside the passkey; the app's name unless set
}

export interface SecurityOptions {
  //? Optional: JWT_SECRET may carry it instead, and outside local boot refuses when neither is set.
  jwtSecret?: string;
  aeskey?: string; //? no longer read; the env files outside git still set it

  verifies: ("wallet" | "password" | "phone" | "kakao" | "naver" | "email")[][];
  sso: SSOOptions;
  passkey?: PasskeyOptions;
}

export interface MongoOptions {
  password?: string;
  replSet?: string;
  sshOptions?: SshOptions;
}
export interface GoogleAccount {
  type: string;
  project_id: string;
  private_key_id: string;
  private_key: string;
  client_email: string;
  client_id: string;
  auth_uri: string;
  token_uri: string;
  auth_provider_x509_cert_url: string;
  client_x509_cert_url: string;
  universe_domain: string;
}

export type ModulesOptions = LibOptions & {
  hostname?: string | readonly string[] | null;
  //? Optional so the empty env file `akan sync` seeds into a fresh clone typechecks; every reader falls back.
  security?: SecurityOptions;
  objectStorage?: ObjectStorageOptions;
  privateStorage?: ObjectStorageOptions;
  ipfs?: IpfsApiOptions;
  discord?: DiscordApiOptions;
  mailer?: EmailApiOptions;
  message?: PurpleApiOptions;
  cloudflare?: unknown; //? no longer read (Turnstile and the Cloudflare adaptor are gone); env files outside git still set it
  githubAppInfo?: GithubOptions;
  pushNoti?: PushNotificationServerOptions;
  storePurchase?: StorePurchaseOptions;
  iapVerify?: unknown; //? never read; env files outside git still set it
};

export const option = new AkanOption<ModulesOptions>().use((options) => {
  const env = getEnv();
  assertJwtSecretConfigured({ operationMode: env.operationMode, configuredSecret: options.security?.jwtSecret });
  return {
    jwtSecret: resolveJwtSecret(env.appName, env.environment, options.security?.jwtSecret),
    host: generateHost(options),
    hosts: generateHosts(options),
  };
});
