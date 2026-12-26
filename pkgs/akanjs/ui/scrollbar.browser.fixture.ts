import path from "node:path";
import { openBrowser } from "../test/browserView.fixture";

//? The reset is the one tailwind-scrollbar adds to the base layer when the sheet is compiled.
const css = `${await Bun.file(path.join(import.meta.dir, "styles.css")).text()}
@layer base { * { scrollbar-color: initial; scrollbar-width: initial; } }`;
const styleOf = (sheet: string) => `<style>.box{width:120px;height:80px;overflow:scroll}${sheet}</style>`;
const box = `<div class="box" id="box"><div style="width:400px;height:400px"></div></div>`;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) =>
    new Response(
      `<!doctype html><html><head>${styleOf(new URL(request.url).pathname === "/ours" ? css : "")}</head><body>${box}</body></html>`,
      { headers: { "content-type": "text/html" } },
    ),
});
//? Both browsers float their bars over the page on some machines, where a bar takes no room to measure.
const view = openBrowser({
  width: 600,
  height: 500,
  argv: ["--disable-features=OverlayScrollbar"],
  preferences: { "ui.useOverlayScrollbars": 0, "widget.non-native-theme.enabled": true },
});
const barOf = async (page: string) => {
  await view.navigate(`${server.url.origin}/${page}`);
  return await view.evaluate(
    `(() => { const box = document.getElementById("box"); return [box.offsetWidth - box.clientWidth, box.offsetHeight - box.clientHeight].join(" "); })()`,
  );
};

try {
  const plain = await barOf("plain");
  const ours = await barOf("ours");
  process.stdout.write(`${JSON.stringify({ hasBars: plain !== "0 0", ours })}\n`);
} finally {
  view.close();
  await server.stop(true);
}
