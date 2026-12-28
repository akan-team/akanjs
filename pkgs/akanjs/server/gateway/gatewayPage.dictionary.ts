import type { FrameworkText } from "../../common/frameworkText";

export interface GatewayPageTexts {
  heading: FrameworkText;
  detail: FrameworkText;
  note: FrameworkText;
}

const roomNote: FrameworkText = [
  "This page reloads itself as soon as there is room.",
  "여유가 생기면 이 페이지가 저절로 새로고침됩니다.",
];

//? A plain table, as `systemPageTexts` is: the gateway answers when no replica does, and loads no dictionary to do so.
export const gatewayPageTexts = {
  starting: {
    heading: ["Backend is starting", "서버를 시작하고 있습니다"],
    detail: ["No healthy federation child is ready", "아직 요청을 받을 준비가 된 서버가 없습니다."],
    note: [
      "A replica is booting or restarting — this page reloads itself as soon as it answers.",
      "준비가 끝나면 이 페이지가 저절로 새로고침됩니다.",
    ],
  },
  replicaLost: {
    heading: ["Backend dropped the connection", "서버와의 연결이 끊겼습니다"],
    detail: [
      "The replica closed the connection before it finished answering.",
      "서버가 응답을 마치기 전에 연결이 끊겼습니다.",
    ],
    note: [
      "The replica is restarting — this page reloads itself as soon as it answers.",
      "서버를 다시 시작하는 중입니다. 준비가 끝나면 이 페이지가 저절로 새로고침됩니다.",
    ],
  },
  relayFailed: {
    heading: ["Backend did not answer", "서버가 응답하지 않습니다"],
    detail: ["The gateway could not hand the request to a replica.", "요청을 서버에 전달하지 못했습니다."],
    note: ["This page reloads itself as soon as it answers.", "서버가 응답하면 이 페이지가 저절로 새로고침됩니다."],
  },
  limit: {
    heading: ["The server is busy", "서버가 혼잡합니다"],
    detail: [
      "The server has as many requests under way as it takes.",
      "처리 중인 요청이 많아 지금은 더 받을 수 없습니다.",
    ],
    note: roomNote,
  },
  answerLimit: {
    heading: ["The server is busy", "서버가 혼잡합니다"],
    detail: [
      "The server is sending as many long answers as it takes.",
      "큰 파일을 내려받는 요청이 많아 지금은 더 보낼 수 없습니다.",
    ],
    note: roomNote,
  },
  addressLimit: {
    heading: ["The server is busy", "서버가 혼잡합니다"],
    detail: [
      "Too many requests from this address are under way.",
      "이 IP 주소에서 한꺼번에 들어온 요청이 너무 많습니다.",
    ],
    note: roomNote,
  },
} satisfies { [key: string]: GatewayPageTexts };
