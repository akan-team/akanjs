import { AkanError } from "akanjs/base";

export type SerialPortErrorCode =
  | "serialPortNotFound"
  | "serialPortDenied"
  | "serialPortInUse"
  | "serialPortSettingRefused"
  | "serialPortUnplugged"
  | "serialPortClosed"
  | "serialPortNoLine";

export class SerialPortError extends AkanError<SerialPortErrorCode> {}
