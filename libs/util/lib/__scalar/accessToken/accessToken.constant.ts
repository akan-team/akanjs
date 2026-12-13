import { via } from "akanjs/constant";

export class AccessToken extends via((field) => ({
  jwt: field(String),
  refreshToken: field(String).optional(),
  expiresAt: field(Date).optional(),
})) {}
