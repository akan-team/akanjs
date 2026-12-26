// The barcode checks of the self-test (selftest.ts): Vision on still pictures, in the app and with no camera.
import { isAkanNativeError, platform } from "@akanjs/native/core";
import { barcode, type BarcodeFormat } from "@akanjs/native/plugins/barcode";
import pictures from "../../../plugins/barcode/test/pictures.json";

//? With no format, so that a phone that has the scan screen opens nothing.
const scanRefusal = async () =>
  await barcode.scan({ formats: [] }).then(
    () => "resolved",
    (error: unknown) => (isAkanNativeError(error) ? error.code : String(error)),
  );

export async function checkBarcode(): Promise<string> {
  const formats = pictures.map(({ format }) => format as BarcodeFormat);
  const refusal = await scanRefusal();
  if (refusal !== (platform === "ios" ? "INVALID_ARGS" : "UNSUPPORTED")) throw new Error(`scan: ${refusal}`);
  if (platform !== "ios" && platform !== "macos") {
    const answer = barcode.read({ picture: pictures[0]?.png ?? "", formats });
    const refused = await answer.catch((error: unknown) => isAkanNativeError(error, "UNSUPPORTED"));
    if (refused !== true) throw new Error("expected UNSUPPORTED");
    return "UNSUPPORTED here: the page's own decoder reads";
  }
  for (const { format, value, png } of pictures) {
    const expected = format === "upc_a" ? { value: `0${value}`, format: "ean_13" } : { value, format };
    const { codes } = await barcode.read({ picture: png, formats });
    const [code] = codes;
    if (codes.length !== 1 || code?.value !== expected.value || code.format !== expected.format)
      throw new Error(`${format}: ${JSON.stringify(codes)}`);
  }
  const noPicture = await barcode.read({ picture: btoa("no picture"), formats }).catch((error: unknown) => error);
  if (!isAkanNativeError(noPicture, "INTERNAL")) throw new Error("text was taken for a picture");
  return `${pictures.length} formats read`;
}
