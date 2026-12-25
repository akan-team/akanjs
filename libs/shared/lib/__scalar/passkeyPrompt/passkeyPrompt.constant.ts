import { Any, enumOf } from "akanjs/base";
import { via } from "akanjs/constant";

export class PasskeyProof extends enumOf("passkeyProof", ["password", "signin"] as const) {}

export class PasskeyPrompt extends via((field) => ({
  ticket: field(String).optional(),
  options: field(Any).optional(),
  asks: field(PasskeyProof).optional(), // the proof an older session still owes before it may add a passkey
})) {}
