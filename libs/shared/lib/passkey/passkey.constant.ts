import { ID, Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class PasskeyInput extends via((field) => ({
  name: field(String, { minlength: 1, maxlength: 40 }), // the browser and system it was made on, until its owner renames it
})) {}

export class PasskeyObject extends via(PasskeyInput, (field) => ({
  user: field(ID, { ref: "user", cascade: "removeWith" }),
  credentialId: field.secret(String),
  publicKey: field.secret(String), // the COSE key, base64url
  counter: field.secret(Int, { default: 0 }), // the device's own count of uses; synced passkeys keep it at zero
  transports: field.secret([String]),
  backedUp: field(Boolean, { default: false }), // synced by the platform or a password manager, so it outlives the device
  lastUsedAt: field(Date).optional(),
})) {}

export class LightPasskey extends via(
  PasskeyObject,
  ["name", "user", "backedUp", "lastUsedAt"] as const,
  (resolve) => ({}),
) {}

export class Passkey extends via(PasskeyObject, LightPasskey, (resolve) => ({})) {}

export class PasskeyInsight extends via(Passkey, (field) => ({})) {}
