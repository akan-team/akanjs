export interface SerialPortOptions {
  baudRate: number;
  /** 8 by default. */
  dataBits?: 5 | 6 | 7 | 8;
  /** "none" by default. */
  parity?: "none" | "even" | "odd";
  /** 1 by default. */
  stopBits?: 1 | 2;
  /** How each side stops the other: the lines RTS and CTS, or the bytes XON (0x11) and XOFF (0x13). "none" by default. */
  flowControl?: "none" | "hardware" | "software";
}

export type SerialSettings = Required<SerialPortOptions>;

/** An open port. No call waits, and each throws once the device is gone. */
export interface SerialDevice {
  /** What has arrived; null for nothing yet. */
  read(): Uint8Array | null;
  /** How many of the bytes the system took. */
  write(bytes: Uint8Array): number;
  /** Whether everything written has left. */
  drained(): boolean;
  /** Drops what has not left yet. */
  close(): Promise<void>;
}
