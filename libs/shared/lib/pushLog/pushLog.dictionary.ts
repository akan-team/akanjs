import { modelDictionary } from "akanjs/dictionary";

import type { PushLog, PushLogInsight, PushLogStatus } from "./pushLog.constant";
import type { PushLogFilter } from "./pushLog.document";
import type { PushLogEndpoint, PushLogSlice } from "./pushLog.signal";

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) =>
    t(["Notification Log", "알림 기록"]).desc([
      "One push the app addressed to one person: a chat message, a reply or an admin notice. Kept 30 days, each person reads only their own.",
      "앱이 한 사람에게 보낸 알림 한 건. 채팅, 답글, 관리자 공지 같은 것이며 30일 동안 남고 각자 자기 것만 읽는다.",
    ]),
  )
  .model<PushLog>((t) => ({
    user: t(["Recipient", "받는 사람"]).desc(["The person the push was addressed to", "알림을 받은 사람"]),
    title: t(["Title", "제목"]).desc(["The push's title as it was sent", "보낸 그대로의 알림 제목"]),
    content: t(["Content", "내용"]).desc(["The push's body as it was sent", "보낸 그대로의 알림 내용"]),
    url: t(["Link", "링크"]).desc(["Where opening the push leads", "알림을 열면 가는 곳"]),
    tag: t(["Tag", "묶음 키"]).desc([
      "The push's collapse key, naming the conversation or record it is about",
      "알림이 다루는 대화나 기록을 가리키는 묶음 키",
    ]),
    level: t(["Level", "중요도"]).desc(["How important the push was", "알림의 중요도"]),
    status: t(["Status", "상태"]).desc(["Whether its person has read it", "받은 사람이 읽었는지"]),
  }))
  .insight<PushLogInsight>((t) => ({}))
  .query<PushLogFilter>((fn) => ({
    ofUser: fn(["Of User", "한 사람의 알림 기록"])
      .desc(["Every push one person received", "한 사람이 받은 모든 알림"])
      .arg((t) => ({
        userId: t(["User ID", "사용자 아이디"]).desc(["Person to read", "조회할 사람"]),
      })),
    unreadOfUser: fn(["Unread Of User", "한 사람의 안 읽은 알림"])
      .desc(["The pushes one person has not read", "한 사람이 아직 읽지 않은 알림"])
      .arg((t) => ({
        userId: t(["User ID", "사용자 아이디"]).desc(["Person to read", "조회할 사람"]),
      })),
    createdBefore: fn(["Created Before", "기준 시각 이전"])
      .desc(["Pushes older than the cutoff", "기준 시각보다 오래된 알림"])
      .arg((t) => ({
        cutoff: t(["Cutoff", "기준 시각"]).desc(["Rows before this time", "이 시각 이전의 행"]),
      })),
    removedBefore: fn(["Removed Before", "탈퇴 시점 이전"])
      .desc(["Pushes to members who left before a date", "기준 시각 전에 탈퇴한 회원이 받은 알림"])
      .arg((t) => ({
        cutoff: t(["Cutoff", "기준 시각"]).desc(["Members who left before this", "이 시각 이전에 탈퇴한 회원"]),
      })),
  }))
  .sort<PushLogFilter>((t) => ({}))
  .enum<PushLogStatus>("pushLogStatus", (t) => ({
    unread: t(["Unread", "안 읽음"]).desc(["Not opened by its person yet", "받은 사람이 아직 열지 않았다"]),
    read: t(["Read", "읽음"]).desc(["Opened or marked read by its person", "받은 사람이 열었거나 읽음 처리했다"]),
  }))
  .slice<PushLogSlice>((fn) => ({
    inSelf: fn(["My Notification Log", "내 알림 기록"])
      .desc([
        "Every push sent to the signed-in person in the last 30 days, newest first. Unread rows have status unread.",
        "로그인한 사람이 최근 30일 동안 받은 알림을 최신순으로 봅니다. 안 읽은 행은 status 가 unread 다.",
      ])
      .arg((t) => ({
        skip: t(["Skip", "건너뛰기"]).desc(["Rows to skip from the start", "앞에서부터 건너뛸 행 수"]),
        limit: t(["Limit", "개수"]).desc(["Most rows to return", "돌려줄 최대 행 수"]),
        sort: t(["Sort", "정렬"]).desc(["Order of the rows", "행의 정렬 순서"]),
      })),
  }))
  .endpoint<PushLogEndpoint>((fn) => ({
    unreadPushLogNumOfSelf: fn(["My Unread Notifications", "내 안 읽은 알림 수"])
      .desc(["How many pushes the signed-in person has not read", "로그인한 사람이 읽지 않은 알림 수"])
      .arg((t) => ({})),
    readPushLog: fn(["Read Notification", "알림 읽음"])
      .desc([
        "Mark one of the signed-in person's own pushes read",
        "로그인한 사람이 받은 알림 한 건을 읽음으로 표시합니다",
      ])
      .arg((t) => ({
        pushLogId: t(["Notification ID", "알림 아이디"]).desc([
          "From pushLogListInSelf",
          "pushLogListInSelf 가 돌려준 값",
        ]),
      })),
    readAllPushLogOfSelf: fn(["Read All Notifications", "알림 모두 읽음"])
      .desc([
        "Mark every push the signed-in person has not read read",
        "로그인한 사람이 읽지 않은 알림을 모두 읽음으로 표시합니다",
      ])
      .arg((t) => ({})),
  }))
  .error({
    notRecipient: ["This notification was sent to someone else.", "다른 사람이 받은 알림입니다."],
  })
  .translate({
    justNow: ["Just now", "방금"],
    minutesAgo: ["{count}m ago", "{count}분 전"],
    hoursAgo: ["{count}h ago", "{count}시간 전"],
    daysAgo: ["{count}d ago", "{count}일 전"],
    newNum: ["{count} new", "새 알림 {count}"],
  });
