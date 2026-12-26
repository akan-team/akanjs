---
"akanjs": patch
"@akanjs/devkit": patch
---

The server a desktop app or a kiosk carries can talk to a scale, a card reader or a receipt printer on a serial port,
with `SerialPort` from `akanjs/server`:

```ts
await using port = await SerialPort.open("/dev/ttyUSB0", { baudRate: 9600 });
await port.write("W\r\n");
const weight = await port.readLine({ timeout: 1000 });
```

Until now nothing could: the usual package, `serialport`, ends the whole server under Bun when it opens a port. A port
that is missing, taken or not allowed, and a device that is unplugged, is a `SerialPortError` whose code says which.
It works on macOS, Linux and Windows, but no real device has been tried yet, so try yours before you ship.

The new docs page "Serial & USB Devices" says which way fits which device. Most need no code of their own.

API-compatible: only new names.
