import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "인터페이스: 채팅 | Akan.js" : "Interface: Chat | Akan.js";
    const description =
      lang === "ko"
        ? "live 목록에 채팅이 더 필요로 하는 것: 읽던 자리, 바로 보이는 내 메시지, 안 읽은 수, 읽은 사람, 입력 중과 접속자."
        : "What a chat needs around a live list: the place you read at, your own message at once, unread, read by, typing.";
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
      </>
    );
  })
  .render(() => {
    const { l } = usePage();

    const bulletList = "my-4 list-disc space-y-2 pl-5";

    const partColumns = [
      { key: "part", label: l.trans({ en: "Part", ko: "기능" }) },
      { key: "tool", label: l.trans({ en: "Made with", ko: "만드는 도구" }) },
      { key: "place", label: l.trans({ en: "Kept in", ko: "두는 곳" }) },
    ];
    const partRows = [
      {
        part: l.trans({ en: "Messages", ko: "메시지" }),
        tool: l.trans({ en: "A `.live()` slice", ko: "`.live()` slice" }),
        place: l.trans({ en: "The database", ko: "데이터베이스" }),
      },
      {
        part: l.trans({ en: "Your own message, at once", ko: "바로 보이는 내 메시지" }),
        tool: l.trans({ en: "State of the store", ko: "store의 상태" }),
        place: l.trans({ en: "The page, until it is stored", ko: "저장될 때까지 페이지" }),
      },
      {
        part: l.trans({ en: "Unread and read by", ko: "안 읽은 수와 읽은 사람" }),
        tool: l.trans({ en: "A `Seat` for each member of a chat", ko: "채팅 멤버마다 하나인 `Seat`" }),
        place: l.trans({ en: "The database", ko: "데이터베이스" }),
      },
      {
        part: l.trans({ en: "Typing", ko: "입력 중" }),
        tool: l.trans({ en: "A `message` and a `pubsub`", ko: "`message`와 `pubsub`" }),
        place: l.trans({ en: "Nowhere", ko: "두지 않음" }),
      },
      {
        part: l.trans({ en: "Who is online", ko: "접속한 사람" }),
        tool: l.trans({ en: "A `pubsub` that cleans up", ko: "정리 작업이 있는 `pubsub`" }),
        place: l.trans({ en: "`memory`, shared by the servers", ko: "서버들이 함께 쓰는 `memory`" }),
      },
    ];

    const listNotes = [
      l.trans({
        en: (
          <span>
            <strong>
              <code>reverse</code> loads older messages above and keeps the place.
            </strong>{" "}
            The slice stays newest first, and only the page turns it round.
          </span>
        ),
        ko: (
          <span>
            <strong>
              <code>reverse</code>는 이전 메시지를 위에 붙이고 읽던 자리를 지킵니다.
            </strong>{" "}
            slice는 최신순 그대로 두고, 화면에서만 뒤집습니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>Only somebody at the end is taken along.</strong> A new message moves nobody who reads further up.
          </span>
        ),
        ko: (
          <span>
            <strong>맨 아래에 있는 사람만 따라 내려갑니다.</strong> 위쪽을 읽는 사람의 화면은 새 메시지가 와도 움직이지
            않습니다.
          </span>
        ),
      }),
    ];

    const pendingNotes = [
      l.trans({
        en: (
          <span>
            <strong>
              <code>clientKey</code> tells the page its own message.
            </strong>{" "}
            Declare <code>clientKey: field(String).optional()</code> on the Input and name it in the Light model. The
            waiting row goes as the stored one comes, whichever of answer and live list is first.
          </span>
        ),
        ko: (
          <span>
            <strong>
              <code>clientKey</code>로 내가 보낸 메시지를 알아봅니다.
            </strong>{" "}
            Input에 <code>clientKey: field(String).optional()</code>을 선언하고 Light 모델에도 넣습니다. 응답과 live
            목록 중 무엇이 먼저 오든, 저장된 행이 나타날 때 대기 행이 사라집니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>
              <code>idempotencyKey</code> makes a second try safe.
            </strong>{" "}
            A message that was stored while its answer got lost is not stored twice.
          </span>
        ),
        ko: (
          <span>
            <strong>
              <code>idempotencyKey</code>가 있으면 다시 보내도 안전합니다.
            </strong>{" "}
            저장은 됐는데 응답만 사라진 메시지가 두 번 저장되지 않습니다.
          </span>
        ),
      }),
    ];

    const unreadNotes = [
      l.trans({
        en: (
          <span>
            <strong>Save the chat last.</strong> <code>addUnread</code> writes by query, which no live list hears.
            Saving <code>lastText</code> on the chat brings every member's list the new count.
          </span>
        ),
        ko: (
          <span>
            <strong>채팅은 마지막에 저장합니다.</strong> <code>addUnread</code>는 쿼리 단위 쓰기라서 live 목록에 닿지
            않습니다. 채팅의 <code>lastText</code>를 저장해야 멤버마다 목록에 새 숫자가 옵니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>
              <code>unread</code> belongs to the person who asks.
            </strong>{" "}
            Name it with <code>resolve(Int)</code> in the Light model of the chat. The loader reads the seats of a whole
            list in one statement.
          </span>
        ),
        ko: (
          <span>
            <strong>
              <code>unread</code>는 묻는 사람마다 다릅니다.
            </strong>{" "}
            채팅의 Light 모델에 <code>resolve(Int)</code>로 적습니다. loader를 쓰면 목록 전체의 seat을 쿼리 한 번으로
            읽습니다.
          </span>
        ),
      }),
    ];

    const readNotes = [
      l.trans({
        en: (
          <span>
            <strong>Reading needs a pubsub of its own.</strong> It saves the seat and not the chat, so without{" "}
            <code>chatRead</code> the person's other tabs and the app keep the old number until a reload.
          </span>
        ),
        ko: (
          <span>
            <strong>읽음에는 pubsub이 따로 필요합니다.</strong> 채팅이 아니라 seat을 저장하므로, <code>chatRead</code>가
            없으면 같은 사람의 다른 탭과 앱에는 새로고침할 때까지 이전 숫자가 남습니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>
              <code>IsTheUser</code> is a guard you write.
            </strong>{" "}
            It lets a person into the room of their own <code>userId</code> only, as <code>CanReadChat</code> lets
            members into a chat.
          </span>
        ),
        ko: (
          <span>
            <strong>
              <code>IsTheUser</code>는 직접 만드는 가드입니다.
            </strong>{" "}
            <code>CanReadChat</code>이 멤버만 채팅에 들이듯, 자기 <code>userId</code>의 room에만 들어가게 합니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>A hidden tab has read nothing.</strong> <code>MarkRead</code> waits until the page is on screen, and
            counts what came meanwhile as read when the person returns.
          </span>
        ),
        ko: (
          <span>
            <strong>가려진 탭은 읽은 것이 아닙니다.</strong> <code>MarkRead</code>는 화면에 보일 때까지 기다렸다가,
            돌아온 순간 그사이 온 메시지를 읽음으로 바꿉니다.
          </span>
        ),
      }),
    ];

    const presenceNotes = [
      l.trans({
        en: (
          <span>
            <strong>
              <code>onJoined</code> reads the list once.
            </strong>{" "}
            <code>markHere</code> publishes before the page is in the room, so whoever just came misses that event.
          </span>
        ),
        ko: (
          <span>
            <strong>
              <code>onJoined</code>에서 한 번 읽습니다.
            </strong>{" "}
            <code>markHere</code>는 페이지가 room에 들어가기 전에 publish하므로, 막 들어온 사람은 그 이벤트를 받지
            못합니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>Count people, not sockets.</strong> Each tab has a socket of its own, and <code>listOnline</code>{" "}
            names a person once.
          </span>
        ),
        ko: (
          <span>
            <strong>소켓이 아니라 사람을 셉니다.</strong> 탭마다 소켓이 따로 있으므로, <code>listOnline</code>은 한
            사람을 한 번만 돌려줍니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>
              <code>ttl</code> is for a server that died.
            </strong>{" "}
            It ran no cleanup, so its people look online until then.
          </span>
        ),
        ko: (
          <span>
            <strong>
              <code>ttl</code>은 갑자기 죽은 서버를 위한 값입니다.
            </strong>{" "}
            정리 작업이 돌지 않으므로, 그때까지는 접속 중으로 보입니다.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>Tell typing seldom and forget it soon.</strong> Send{" "}
            <code>{"fetch.tellTyping(chatId, { keepsReads: true })"}</code> at most every 2 seconds. The page that hears
            it skips its own id and takes a name away after 4, so a closed tab needs no word.
          </span>
        ),
        ko: (
          <span>
            <strong>입력 중은 드물게 알리고 금방 지웁니다.</strong>{" "}
            <code>{"fetch.tellTyping(chatId, { keepsReads: true })"}</code>를 2초에 한 번까지만 보냅니다. 받는 쪽은 자기
            id를 건너뛰고 이름을 4초 뒤에 지우므로, 탭이 닫혀도 따로 알릴 것이 없습니다.
          </span>
        ),
      }),
    ];

    const aroundNotes = [
      l.trans({
        en: (
          <span>
            <strong>Send once every file is active.</strong> A live list hears of the message and not of its file, so a
            message sent too soon shows everybody a file still <code>uploading</code>. Disable the send button while{" "}
            <code>{'files.some(({ status }) => status !== "active")'}</code>.
          </span>
        ),
        ko: (
          <span>
            <strong>모든 파일이 active가 된 뒤에 보냅니다.</strong> live 목록은 메시지의 변경만 받고 파일의 변경은 받지
            않습니다. 너무 일찍 보내면 모두에게 <code>uploading</code>인 파일이 보이니,{" "}
            <code>{'files.some(({ status }) => status !== "active")'}</code>인 동안 보내기 버튼을 막으세요.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>Open a new form for each chat.</strong> The page has one <code>chatMessageForm</code>, so a file
            picked in one chat waits in the next too. Call{" "}
            <code>{"st.do.newChatMessage({ chat: chatId }, { setDefault: false })"}</code> as the chat changes.
          </span>
        ),
        ko: (
          <span>
            <strong>채팅마다 폼을 새로 엽니다.</strong> <code>chatMessageForm</code>은 페이지에 하나뿐이라, 한 채팅에서
            고른 파일이 다음 채팅에도 남습니다. 채팅이 바뀔 때{" "}
            <code>{"st.do.newChatMessage({ chat: chatId }, { setDefault: false })"}</code>를 부르세요.
          </span>
        ),
      }),
      l.trans({
        en: (
          <span>
            <strong>A notice from another chat needs no event.</strong> The live list of chats already brings{" "}
            <code>lastText</code> and <code>lastAt</code>: show a <code>msg.info</code> where <code>lastAt</code> moved
            on.
          </span>
        ),
        ko: (
          <span>
            <strong>다른 채팅의 알림에는 이벤트가 필요 없습니다.</strong> 채팅의 live 목록이 이미 <code>lastText</code>
            와 <code>lastAt</code>을 가져옵니다. <code>lastAt</code>이 더 최근으로 바뀐 채팅에 <code>msg.info</code>를
            띄우면 됩니다.
          </span>
        ),
      }),
    ];

    const notes = (list: ReturnType<typeof l.trans>[]) => (
      <ul className={bulletList}>
        {list.map((note, idx) => (
          <li key={idx}>{note}</li>
        ))}
      </ul>
    );

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Chat", ko: "채팅" })}>
          <Docs.Title>{l.trans({ en: "Chat", ko: "채팅" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A chat between people is a live list with a few small things around it. The Realtime page makes the list; this one adds what people expect of a chat.",
                ko: "사람 사이의 채팅은 live 목록에 작은 기능 몇 가지를 더한 것입니다. 목록은 실시간 페이지에서 만들고, 여기서는 채팅에 기대하는 나머지를 더합니다.",
              })}
            </div>
            <Docs.Table columns={partColumns} rows={partRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="list" title={l.trans({ en: "Keep The Reader's Place", ko: "읽던 자리 지키기" })}>
          <Docs.Title>{l.trans({ en: "Keep The Reader's Place", ko: "읽던 자리 지키기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The list opens at the newest message and loads older ones upward. <code>InfiniteScroll</code> does
                    the second with <code>reverse</code>; the first is one line that follows the end:
                  </span>
                ),
                ko: (
                  <span>
                    목록은 최신 메시지에서 열리고, 위로 올리면 이전 메시지를 불러옵니다. 위쪽은{" "}
                    <code>InfiniteScroll</code>의 <code>reverse</code>가 맡고, 맨 아래를 따라가는 일은 한 줄이면 됩니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chatMessage/ChatMessage.Zone.tsx"
            code={`"use client";
import { ChatMessage, type cnst, st } from "@apps/myapp/client";
import { cn } from "akanjs/client";
import type { ClientInit } from "akanjs/fetch";
import { InfiniteScroll, Load } from "akanjs/ui";
import { useRef } from "react";

interface TalkProps {
  className?: string;
  chatId: string;
  init: ClientInit<"chatMessage", cnst.LightChatMessage>;
}
export const Talk = ({ className, chatId, init }: TalkProps) => {
  const hasMore = st.use.hasMoreOfChatMessageInChat();
  const box = useRef<HTMLDivElement>(null);
  const isAtEnd = useRef(true);
  const followEnd = () => {
    if (isAtEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  };
  return (
    <div
      ref={box}
      className={cn("h-96 overflow-y-auto", className)}
      onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => {
        isAtEnd.current = scrollHeight - scrollTop - clientHeight < 40;
      }}
    >
      <InfiniteScroll reverse hasMore={hasMore} onLoadMore={async () => await st.do.loadMoreOfChatMessageInChat()}>
        <Load.Units
          noDiv
          init={init}
          pagination={false}
          renderList={(chatMessageList) =>
            [...chatMessageList]
              .reverse()
              .map((chatMessage) => <ChatMessage.Unit.Bubble key={chatMessage.id} chatMessage={chatMessage} />)
          }
          renderEmpty={() => null}
        />
        <ChatMessage.Util.Waiting chatId={chatId} onDrawn={followEnd} />
      </InfiniteScroll>
    </div>
  );
};`}
          />
          <Docs.Description>{notes(listNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="pending" title={l.trans({ en: "Show Your Own At Once", ko: "내 메시지 바로 보이기" })}>
          <Docs.Title>{l.trans({ en: "Show Your Own At Once", ko: "내 메시지 바로 보이기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A person sees what they sent before the server answered. The store keeps it until the stored message is in the list:",
                ko: "보낸 사람은 서버가 응답하기 전에 자기 메시지를 봅니다. 저장된 메시지가 목록에 나타날 때까지 store가 들고 있습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chatMessage/chatMessage.store.ts"
            code={`import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export interface PendingMessage {
  key: string;
  chatId: string;
  text: string;
  isFailed: boolean;
}

export class ChatMessageStore extends store(sig.chatMessage, () => ({
  // state
  pendingMessages: [] as PendingMessage[],
})) {
  // action
  async sayInChat(chatId: string, text: string) {
    const pending = { key: crypto.randomUUID(), chatId, text, isFailed: false };
    this.set({ pendingMessages: [...this.get().pendingMessages, pending] });
    await this.sendPending(pending);
  }
  async sendPending({ key, chatId, text }: PendingMessage) {
    this.markPending(key, false);
    try {
      await fetch.sendChatMessage(chatId, { text, clientKey: key }, { idempotencyKey: key });
    } catch {
      this.markPending(key, true);
    }
  }
  markPending(key: string, isFailed: boolean) {
    const { pendingMessages } = this.get();
    this.set({ pendingMessages: pendingMessages.map((held) => (held.key === key ? { ...held, isFailed } : held)) });
  }
  dropPending(keys: string[]) {
    const { pendingMessages } = this.get();
    this.set({ pendingMessages: pendingMessages.filter(({ key }) => !keys.includes(key)) });
  }
}`}
          />
          <Docs.Description>
            {l.trans({
              en: "The waiting rows stand under the list, with a second try for one that failed:",
              ko: "대기 중인 행은 목록 아래에 두고, 실패한 행에는 다시 보내기를 답니다:",
            })}
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chatMessage/ChatMessage.Util.tsx"
            code={`"use client";
import { st, usePage } from "@apps/myapp/client";
import { useEffect, useLayoutEffect } from "react";

interface WaitingProps {
  className?: string;
  chatId: string;
  onDrawn: () => void;
}
export const Waiting = ({ className, chatId, onDrawn }: WaitingProps) => {
  const { l } = usePage();
  const chatMessages = st.use.chatMessageListInChat();
  const pendingMessages = st.use.pendingMessages();
  const newestId = chatMessages.at(0)?.id;
  const arrived = chatMessages.map(({ clientKey }) => clientKey ?? "");
  const waiting = pendingMessages.filter((pending) => pending.chatId === chatId && !arrived.includes(pending.key));
  useLayoutEffect(onDrawn, [chatMessages, waiting.length]);
  useEffect(() => {
    st.do.dropPending(arrived);
  }, [newestId]);
  return (
    <div className={className}>
      {waiting.map((pending) => (
        <div key={pending.key} className="py-1 text-right opacity-60">
          {pending.text}
          {pending.isFailed ? (
            <button type="button" className="ml-2 text-destructive" onClick={() => void st.do.sendPending(pending)}>
              {l("chatMessage.sendAgain")}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
};`}
          />
          <Docs.Description>{notes(pendingNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="unread" title={l.trans({ en: "Count The Unread", ko: "안 읽은 수 세기" })}>
          <Docs.Title>{l.trans({ en: "Count The Unread", ko: "안 읽은 수 세기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A <code>Seat</code> is one member in one chat, with <code>unread</code> and <code>readAt</code>.
                    Make it a module of its own, so that two people never write the same row. A message raises the count
                    of everybody but its sender:
                  </span>
                ),
                ko: (
                  <span>
                    <code>Seat</code>은 한 채팅의 한 멤버이며 <code>unread</code>와 <code>readAt</code>을 가집니다.
                    모듈을 따로 두면 두 사람이 같은 행을 쓰는 일이 없습니다. 메시지 하나가 보낸 사람을 뺀 모두의 숫자를
                    올립니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chatMessage/chatMessage.service.ts"
            code={`async sendTo(chatId: string, data: db.ChatMessageInput, senderId: string) {
  const chatMessage = await this.createChatMessage({ ...data, chat: chatId, sender: senderId });
  await this.seatService.addUnread(chatId, senderId);
  await this.chatService.hear(chatId, chatMessage.text, chatMessage.createdAt); // saves lastText and lastAt
  return chatMessage;
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/seat/seat.document.ts"
            code={`export class SeatModel extends into(Seat, SeatFilter, cnst.seat, ({ byQuery }) => ({
  seatLoader: byQuery(["chat", "user"] as const),
})) {
  async addUnread(chatId: string, senderId: string) {
    await this.Seat.updateMany({ chat: chatId, user: q.ne(senderId) }, ({ inc }) => ({ unread: inc(1) }));
  }
  async unreadOf(chat: string, user: string) {
    return (await this.seatLoader.load({ chat, user }))?.unread ?? 0;
  }
  static override _onSchema(schema: SchemaOf<SeatModel, Seat>) {
    schema.index({ removedAt: 1, chat: 1, user: 1 });
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/chat.signal.ts"
            code={`export class ChatInternal extends internal(srv.chat.with(srv.seat), ({ resolveField }) => ({
  unread: resolveField(Int)
    .with(Self, { nullable: true })
    .exec(async function (chat, self) {
      return self ? await this.seatService.unreadOf(chat.id, self.id) : 0;
    }),
})) {}`}
          />
          <Docs.Description>
            {notes(unreadNotes)}
            <Docs.SubSubTitle>
              {l.trans({ en: "Read Here, Read Everywhere", ko: "한 곳에서 읽으면 모든 곳에서 읽음" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Reading sets the seat to zero and tells the other pages of the same person:",
                ko: "읽으면 seat을 0으로 만들고, 같은 사람의 다른 페이지에 알립니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/seat/seat.signal.ts"
            code={`export class SeatEndpoint extends endpoint(srv.seat, ({ message, pubsub }) => ({
  readChat: message(Boolean, { guards: [User, CanReadChat] })
    .msg("chatId", ID)
    .with(Self)
    .exec(async function (chatId, self) {
      return await this.seatService.readChat(chatId, self.id);
    }),
  chatRead: pubsub(ID, { guards: [User, IsTheUser] }).room("userId", ID), // [!code highlight]
})) {}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/seat/seat.service.ts"
            code={`export class SeatService extends serve(db.seat, ({ signal }) => ({
  seatSignal: signal<sig.Seat>(),
})) {
  async readChat(chatId: string, userId: string) {
    const seat = await this.findHeld(chatId, userId);
    if (!seat) return false;
    await this.changeSeat(seat.id, (doc) => doc.read()); // unread = 0, readAt = dayjs()
    await this.seatSignal.chatRead(userId, chatId); // [!code highlight]
    return true;
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/chat.store.ts"
            code={`export class ChatStore extends store(sig.chat, () => ({
  // state
})) {
  // action
  readChatNow(chatId: string) {
    fetch.readChat(chatId);
    this.clearUnread(chatId);
  }
  clearUnread(chatId: string) {
    const { chatListInSelf } = this.get();
    const chat = chatListInSelf.get(chatId);
    if (!chat?.unread) return;
    chat.unread = 0;
    this.set({ chatListInSelf: chatListInSelf.set(chat).save() });
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/seat/Seat.Util.tsx"
            code={`"use client";
import { fetch, st } from "@apps/myapp/client";
import { usePageFocusEffect } from "akanjs/webkit";
import { useEffect } from "react";

interface FollowReadsProps {
  userId: string;
}
export const FollowReads = ({ userId }: FollowReadsProps) => {
  useEffect(() => fetch.subscribeChatRead(userId, (chatId) => st.do.clearUnread(chatId)), [userId]);
  return null;
};

interface MarkReadProps {
  chatId: string;
}
export const MarkRead = ({ chatId }: MarkReadProps) => {
  const newestId = st.use.chatMessageListInChat().at(0)?.id;
  usePageFocusEffect(() => {
    const read = () => {
      if (document.visibilityState === "visible") st.do.readChatNow(chatId);
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [chatId, newestId]);
  return null;
};`}
          />
          <Docs.Description>{notes(readNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="read-by" title={l.trans({ en: "Show Who Has Read", ko: "읽은 사람 보이기" })}>
          <Docs.Title>{l.trans({ en: "Show Who Has Read", ko: "읽은 사람 보이기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A <code>.live()</code> slice over the seats of the chat tells every page how far each member has
                    read:
                  </span>
                ),
                ko: (
                  <span>
                    채팅의 seat에 <code>.live()</code> slice를 두면, 멤버마다 어디까지 읽었는지 모든 페이지가 압니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/seat/Seat.Util.tsx"
            code={`export const ReadBy = ({ className }: ReadByProps) => {
  const { l } = usePage();
  const newest = st.use.chatMessageListInChat().at(0);
  const seats = st.use.seatListInChat();
  if (!newest) return null;
  const { sender, createdAt } = newest;
  const count = seats.filter(({ user, readAt }) => user.id !== sender.id && !readAt.isBefore(createdAt)).length;
  return <span className={className}>{l("seat.readBy", { count })}</span>;
};`}
          />
          <Docs.Description>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>It costs readers times members.</strong> In a chat of 50 where everybody reads each message,
                    one message sent 126 KB over all sockets without this list and 1,712 KB with it (SQLite, one run
                    each). Keep it to small chats, and ask with a <code>query</code> on a tap in large ones.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>비용은 읽는 사람 수와 멤버 수의 곱입니다.</strong> 50명이 모두 바로 읽는 채팅에서 메시지
                    하나가 모든 소켓에 보낸 양은 이 목록이 없을 때 126KB, 있을 때 1,712KB였습니다(SQLite, 각 한 번
                    측정). 작은 채팅에만 쓰고, 큰 채팅에서는 눌렀을 때 <code>query</code>로 물어보세요.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="presence" title={l.trans({ en: "Typing And Online", ko: "입력 중과 접속자" })}>
          <Docs.Title>{l.trans({ en: "Typing And Online", ko: "입력 중과 접속자" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Neither is stored. Typing passes through, and who is online follows the open sockets:",
                ko: "둘 다 저장하지 않습니다. 입력 중은 지나갈 뿐이고, 접속자는 열린 소켓을 따라갑니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/chat.signal.ts"
            code={`export class ChatEndpoint extends endpoint(srv.chat, ({ query, message, pubsub }) => ({
  tellTyping: message(Boolean, { guards: [User, CanReadChat] })
    .msg("chatId", ID)
    .with(Self)
    .exec(async function (chatId, self) {
      return await this.chatService.tellTyping(chatId, self.id);
    }),
  typingIn: pubsub(ID, { guards: [User, CanReadChat] }).room("chatId", ID),
  onlineUsers: query([ID], { guards: [User, CanReadChat] })
    .param("chatId", ID)
    .exec(async function (chatId) {
      return await this.chatService.listOnline(chatId);
    }),
  onlineIn: pubsub([ID], { guards: [User, CanReadChat] })
    .room("chatId", ID)
    .with(Self)
    .exec(async function (chatId, self, ws) {
      const markAway = () => this.chatService.markAway(chatId, ws.socketId);
      ws.on("unsubscribe", markAway);
      ws.on("disconnect", markAway);
      await this.chatService.markHere(chatId, ws.socketId, self.id);
    }),
})) {}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/chat.service.ts"
            code={`export class ChatService extends serve(db.chat, ({ signal, memory }) => ({
  chatSignal: signal<sig.Chat>(),
  sockets: memory(Map, { of: ID, ttl: 24 * 60 * 60 * 1000 }),
})) {
  async tellTyping(chatId: string, userId: string) {
    await this.chatSignal.typingIn(chatId, userId);
    return true;
  }
  async markHere(chatId: string, socketId: string, userId: string) {
    await this.sockets.set(\`\${chatId}/\${socketId}\`, userId);
    await this.chatSignal.onlineIn(chatId, await this.listOnline(chatId));
  }
  async markAway(chatId: string, socketId: string) {
    await this.sockets.delete(\`\${chatId}/\${socketId}\`);
    await this.chatSignal.onlineIn(chatId, await this.listOnline(chatId));
  }
  async listOnline(chatId: string) {
    const users = new Set<string>();
    for (const [key, userId] of await this.sockets.entries()) if (key.startsWith(\`\${chatId}/\`)) users.add(userId);
    return [...users];
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/Chat.Util.tsx"
            code={`export const Online = ({ className, chatId }: OnlineProps) => {
  const [userIds, setUserIds] = useState<string[]>([]);
  useEffect(() => {
    const readNow = () => void fetch.onlineUsers(chatId).then(setUserIds);
    return fetch.subscribeOnlineIn(chatId, setUserIds, { onJoined: readNow, onResync: readNow });
  }, [chatId]);
  return <span className={className}>{userIds.length}</span>;
};`}
          />
          <Docs.Description>{notes(presenceNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="around" title={l.trans({ en: "Files And Notices", ko: "파일과 알림" })}>
          <Docs.Title>{l.trans({ en: "Files And Notices", ko: "파일과 알림" })}</Docs.Title>
          <Docs.Description>
            {notes(aroundNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/performance/realtime",
                  title: l.trans({ en: "Realtime", ko: "실시간" }),
                  desc: l.trans({
                    en: "The live list itself, and the line that ends a chat for somebody taken out of it.",
                    ko: "live 목록 자체와, 채팅에서 나간 사람에게 전송을 끊는 한 줄.",
                  }),
                },
                {
                  href: "/cheatsheet/general/file",
                  title: l.trans({ en: "File Management", ko: "파일 관리" }),
                  desc: l.trans({
                    en: "Uploads into a form, and large files sent in parts.",
                    ko: "폼으로 올리는 파일과, 나누어 보내는 큰 파일.",
                  }),
                },
                {
                  href: "/cheatsheet/general/auth",
                  title: l.trans({ en: "Authorization", ko: "인증과 권한" }),
                  desc: l.trans({
                    en: "Writing a guard such as `CanReadChat`.",
                    ko: "`CanReadChat` 같은 가드 만들기.",
                  }),
                },
                {
                  href: "/cheatsheet/general/search",
                  title: l.trans({ en: "Text Search", ko: "텍스트 검색" }),
                  desc: l.trans({
                    en: "Finding a message by its words.",
                    ko: "단어로 메시지 찾기.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
