import { describe, expect, test } from "bun:test";
import { ChunkDescriptions } from "./chunkDescriptions";

describe("ChunkDescriptions", () => {
  test("reads the modules whose descriptions minified code can show, and takes no other text for a key", () => {
    const code = [
      'var a=({l:t})=>e("p",{desc:t("user.name.desc"),label:t("user.name")});',
      `var b=(t,n)=>t(\`memo.\${n}.desc\`);`,
      'var c={order:"desc",by:"createdAt.desc",said:"Ends in a.b.desc",is:n==="ghost.name.desc",api:"post.signal.ping.desc"};',
    ].join("");

    expect(ChunkDescriptions.read(code)).toEqual(["memo#desc", "user#desc"]);
  });

  test("reads the names of a table too, whose keys a page may list", () => {
    const code = 'var a={"user.name.desc":e,"memo.title":r},b=(t)=>Object.entries(a).map(([n,o])=>t(n)+o);';

    expect(ChunkDescriptions.read(code)).toEqual(["user#desc"]);
  });

  test("stands for every module's where the code does not say which", () => {
    expect(ChunkDescriptions.read(`var a=(t,n,r)=>t(\`\${n}.\${r}.desc\`)+t("user.name.desc");`)).toEqual(["*#desc"]);
    expect(ChunkDescriptions.read('var a=(t,n)=>t(n+".desc");')).toEqual(["*#desc"]);
  });

  test("names what some chunks can show beyond those a page has started with", () => {
    const chunks = { start: '"app.title.desc"', form: '"user.name.desc"', page: '"memo.name.desc"', table: '".desc"' };
    const read = new ChunkDescriptions(new Map(Object.entries(chunks).map(([name, key]) => [name, `t(${key})`])));

    expect(read.shownBy(["page", "form", "start"])).toBe("app#desc,memo#desc,user#desc");
    expect(read.shownBy(["page", "form", "start"], ["start"])).toBe("memo#desc,user#desc");
    expect(read.shownBy(["page", "table"])).toBe("*#desc");
    expect(read.shownBy(["start"], ["start"])).toBeUndefined();
    expect(read.shownBy(["gone"])).toBeUndefined();
  });
});
