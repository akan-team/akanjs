import { describe, expect, test } from "bun:test";

import { FaultText } from "./faultText";

describe("FaultText", () => {
  test("one cause reads the same in every engine", () => {
    const lines = [
      "Cannot read properties of null (reading 'trim')",
      "null is not an object (evaluating 'a.brief.trim')",
      "null is not an object (evaluating 'brief.trim()')",
    ];
    for (const line of lines) expect(FaultText.messageOf(line)).toBe("read trim of null");
    expect(FaultText.messageOf("undefined is not an object (evaluating 'a.b = c')")).toBe("set b of undefined");
    expect(FaultText.messageOf("t.go is not a function. (In 't.go(1)', 't.go' is undefined)")).toBe(
      "t.go is not a function",
    );
  });

  test("nothing a person wrote stays: names, files, addresses, mails, numbers, Korean", () => {
    const told = [
      `Unexpected token '안', "안녕하세요 민수님" is not valid JSON`,
      "ENOENT: no such file or directory, open '/home/minsu/계약서 최종.docx'",
      "org acme: the plus offer mail was not sent to minsu@example.com",
      "rename 65a1f0c2: acme -> hooli failed: John Smith said no",
      "token eyJhbGciOi.abcdefgh.xyz expired for 010-1234-5678",
      "https://acme.koyo.example/cloud/salary.xlsx?key=1 answered 502",
    ].map((line) => FaultText.messageOf(line));
    expect(told).toEqual([
      "Unexpected token … is not valid JSON",
      "ENOENT: no such file or … open …",
      "… the … mail was not sent to …",
      "… failed: … no",
      "token … expired for …",
      "… answered 502",
    ]);
  });

  test("a text cleaned twice is the text cleaned once", () => {
    const lines = [
      "null is not an object (evaluating 'a.trim')",
      "a.b is not a function",
      "org acme: the mail was lost",
    ];
    for (const line of lines) {
      const once = FaultText.messageOf(line);
      expect(FaultText.messageOf(once)).toBe(once);
    }
  });

  test("an error key and a React code stay whole, a message of names alone leaves nothing", () => {
    expect(FaultText.messageOf("channel.error.notMember")).toBe("channel.error.notMember");
    expect(FaultText.messageOf("Minified React error #418; visit https://react.dev/errors/418")).toBe(
      "Minified React error #418",
    );
    expect(FaultText.messageOf("김민수 Kim")).toBe("");
    expect(FaultText.messageOf({ toString: () => "x" })).toBe("");
  });

  test("a stack keeps function, file and position, never its message", () => {
    const chrome = `TypeError: 민수's file\n    at Row (https://acme.koyo.example/_akan/client/chunks/0hyb.js:1:234)\n    at https://acme.koyo.example/_akan/client/a-b.js:12:5`;
    expect(FaultText.framesOf(chrome)).toEqual(["Row 0hyb.js:1:234", "a-b.js:12:5"]);
    const safari = "render@https://koyo.example/_akan/client/a.js:1:2\n@https://koyo.example/_akan/client/b.js:3:4";
    expect(FaultText.framesOf(safari)).toEqual(["render a.js:1:2", "b.js:3:4"]);
    const bun = "Error: x\n    at sendOffer (/app/dist/server.js:10:20)\n    at async notifyDue (/app/server.js:1:2)";
    expect(FaultText.framesOf(bun)).toEqual(["sendOffer server.js:10:20", "notifyDue server.js:1:2"]);
    expect(FaultText.functionOf("sendOffer server.js:10:20")).toBe("sendOffer");
    expect(FaultText.functionOf("server.js:10:20")).toBe("");
  });

  test("a line longer than any frame is passed over, and the frames below it are kept", () => {
    const long = `a${"@".repeat(4_000)}${"a".repeat(3_000)}`;
    const startedAt = performance.now();
    expect(FaultText.framesOf(`${long}\nrender@https://koyo.example/a.js:1:2`)).toEqual(["render a.js:1:2"]);
    expect(FaultText.framesOf(`a${"@".repeat(149)}${"a".repeat(149)}\n`.repeat(26))).toEqual([]);
    expect(performance.now() - startedAt).toBeLessThan(250);
  });

  test("eight stacks made to be slow, as many as one report holds, are read at once", () => {
    const lines = [
      `a${"@".repeat(149)}${"a".repeat(149)}`,
      `a${"@".repeat(140)}${"a".repeat(140)}) c.js:1:2`,
      `${".js".repeat(80)}${"(".repeat(40)} c.js:1:2`,
      `${":1".repeat(90)}${"-".repeat(100)})c.js:1:2`,
    ];
    const startedAt = performance.now();
    for (const line of lines)
      for (let report = 0; report < 8; report++) expect(FaultText.framesOf(`${line}\n`.repeat(26))).toEqual([]);
    expect(performance.now() - startedAt).toBeLessThan(500);
  });

  test("a call through a method, a page's address without a caller and an indented line keep their place", () => {
    const stack = [
      "\tat Object.<anonymous> (/app/a.js:1:2)  ",
      "at async https://app.example/_akan/client/b.mjs:3:4",
      "    at Row.render [as draw] (/app/c.js:5:6)",
      "(https://app.example/d.tsx:7:8)",
    ].join("\n");
    expect(FaultText.framesOf(stack)).toEqual(["Object.<anonymous> a.js:1:2", "b.mjs:3:4", "d.tsx:7:8"]);
  });

  test("a place that is not a route is dropped, whatever a sender puts there", () => {
    expect(FaultText.placeOf("/channel/:channelId?side=memo")).toBe("/channel/:channelId?side=memo");
    expect(FaultText.placeOf("<img src=x>")).toBe("");
    expect(FaultText.placeOf("/김민수")).toBe("");
    expect(FaultText.placeOf("/a".repeat(80))).toBe("");
    expect(FaultText.nameOf("<b>")).toBe("Error");
  });
});
