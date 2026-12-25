import { scalarDictionary } from "akanjs/dictionary";

import type { FileUploadKey } from "./fileUploadKey.constant";

export const dictionary = scalarDictionary(["en", "ko"])
  .of((t) =>
    t(["File Upload Key", "파일 업로드 키"]).desc([
      "The credential that sends one file in parts, without a session",
      "세션 없이 파일 하나를 나누어 보내는 자격 증명",
    ]),
  )
  .model<FileUploadKey>((t) => ({
    fileId: t(["File Id", "파일 Id"]).desc(["The file the parts make", "조각들이 이루는 파일"]),
    key: t(["Key", "키"]).desc(["Sent with every part", "조각마다 함께 보낸다"]),
    partSize: t(["Part Size", "조각 크기"]).desc([
      "Bytes of every part but the last",
      "마지막을 뺀 모든 조각의 바이트 수",
    ]),
    expiresAt: t(["Expires At", "만료 시각"]).desc([
      "No part is taken after this time",
      "이 시각이 지나면 조각을 받지 않는다",
    ]),
  }));
