import { AkanError } from "akanjs/base";
import { DatabaseUnavailableError } from "../databaseUnavailableError";

/** The address a database is set by. No error of its own holds a piece of it, or as a cause one that does. */
export class DatabaseAddress {
  static readonly #advice =
    "Signs such as / # @ % in its password are written percent-encoded there: %2F for /, %23 for #, %40 for @, %25 for %.";
  readonly #setting: string;
  readonly #address: string;

  constructor(setting: string, address: string) {
    this.#setting = setting;
    this.#address = address;
  }

  /** What `parse` makes of it. Security: a parser quotes the whole of what it cannot read, the password with it. */
  read<T>(parse: () => T): T {
    try {
      return parse();
    } catch {
      throw new AkanError("invalidConfig", `${this.#setting} cannot be read as an address. ${DatabaseAddress.#advice}`);
    }
  }

  /** Whether a sign in the password may have ended the address there, and a piece of it been read as the host. */
  get mayBeCut() {
    return /:\/\/[^/?#]*[/?#].*@/s.test(this.#address);
  }

  /** Waits for the first connection. Security: a refusal names the host. */
  async reach<T>(connect: () => Promise<T>): Promise<T> {
    try {
      return await connect();
    } catch (error) {
      if (!this.mayBeCut || !DatabaseUnavailableError.is(error, "databaseUnreachable")) throw error;
      const text = `The host that ${this.#setting} is read to name cannot be reached. ${DatabaseAddress.#advice}`;
      throw new DatabaseUnavailableError("databaseUnreachable", text);
    }
  }
}
