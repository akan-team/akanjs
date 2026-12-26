import { clipboard } from "akanjs/client/native/clipboard";

//? WebKit copies through execCommand only inside the tap, but akanjs's web writeText tries it after a refused
//? navigator.clipboard rejects (in-app browsers, Android's WebView), so the textarea copy runs first, synchronously.
export class TextCopy {
  static async copy(text: string) {
    const implementation = clipboard.implementation("writeText");
    if (implementation === "native") return await clipboard.writeText({ text });
    if (TextCopy.#copyInGesture(text)) return;
    if (implementation === "web") return await clipboard.writeText({ text });
    await navigator.clipboard.writeText(text);
  }

  static #copyInGesture(text: string) {
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    area.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;-webkit-user-select:text;user-select:text";
    document.body.appendChild(area);
    try {
      area.select();
      area.setSelectionRange(0, text.length);
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}
