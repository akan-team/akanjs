import { scalarDictionary } from "akanjs/dictionary";

import type { FileParts } from "./fileParts.constant";

export const dictionary = scalarDictionary(["en", "ko"])
  .of((t) =>
    t(["File Parts", "파일 조각"]).desc([
      "What the server keeps about a file that arrives in parts",
      "나누어 도착하는 파일에 대해 서버가 기억하는 것",
    ]),
  )
  .model<FileParts>((t) => ({
    keyHash: t(["Key Hash", "키 해시"]).desc(["Hash of the upload key", "업로드 키의 해시"]),
    sessionId: t(["Session Id", "세션 Id"]).desc(["Session that asked for the key", "키를 요청한 세션"]),
    partSize: t(["Part Size", "조각 크기"]).desc(["Bytes of a part", "조각의 바이트 수"]),
    path: t(["Path", "경로"]).desc(["Where the file goes in storage", "스토리지에서 파일이 놓일 곳"]),
    tries: t(["Tries", "시도 횟수"]).desc([
      "How often the server began to put the parts together",
      "서버가 조각을 합치기 시작한 횟수",
    ]),
  }));
