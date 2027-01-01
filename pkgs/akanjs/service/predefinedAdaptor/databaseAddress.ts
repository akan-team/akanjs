import { AkanError } from "akanjs/base";
import { DatabaseUnavailableError } from "../databaseUnavailableError";

/** The address a database is set by. No error of its own holds a piece of it, or as a cause one that does. */
export class DatabaseAddress {
  static readonly #advice =
    "Signs such as / # @ % in its password are written percent-encoded there: %2F for /, %23 for #, %40 for @, %25 for %.";
  static readonly #host = /^(?:[\w.-]+|\[[\da-f:.]+\])(?<port>:\d{1,5})?$/i;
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

  /**
   * Whether what is read as the host may be a piece of the password: a sign in it may have ended the address there, and
   * each driver has its own way with several. Only what cannot be read in two ways counts as whole.
   */
  get mayBeCut() {
    if (/^\/[^\\:@?#]*$/.test(this.#address)) return false;
    const read = /^[a-z][a-z\d+.-]*:\/\/(?:[^\\/?#@]*@)?(?<hosts>[^\\/?#@]+)(?:[/?#][^\\@]*)?$/i.exec(this.#address);
    const hosts = read?.groups?.hosts.split(",").map((host) => DatabaseAddress.#host.exec(host)) ?? [null];
    return !hosts.every((host) => !!host && (hosts.length === 1 || !!host.groups?.port));
  }

  /** Waits for the first connection. Security: an error of a driver names the host. */
  async reach<T>(connect: () => Promise<T>): Promise<T> {
    try {
      return await connect();
    } catch (error) {
      if (!this.mayBeCut || (AkanError.is(error) && !DatabaseUnavailableError.is(error, "databaseUnreachable")))
        throw error;
      const text = `The host that ${this.#setting} is read to name cannot be reached. ${DatabaseAddress.#advice}`;
      throw new DatabaseUnavailableError("databaseUnreachable", text);
    }
  }
}
