import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

interface Note {
  lead: string;
  body: string;
}

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "인터페이스: 서버 에이전트 루프 | Akan.js" : "Interface: Server Agent Loop | Akan.js";
    const description =
      lang === "ko"
        ? "agentService.loop: 호출 형태와 이벤트, 툴과 toolkit, 원격 MCP 서버, 클라이언트 툴, 툴 예산과 검색, 메시지 저장, LLM 어댑터 작성."
        : "agentService.loop: the call and its events, tools and toolkits, remote MCP servers, client tools, the tool budget and search, storing messages, and writing an LLM adaptor.";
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
    const notes = (items: Note[]) => (
      <ul className={bulletList}>
        {items.map((item, idx) => (
          <li key={idx}>
            <strong>{item.lead}</strong> <Docs.CodeText>{item.body}</Docs.CodeText>
          </li>
        ))}
      </ul>
    );

    const termRows = [
      {
        name: l.trans({ en: "run", ko: "run" }),
        desc: l.trans({
          en: "One call of `agentService.loop`: the model is asked, its tool calls run, and it is asked again until it answers.",
          ko: "`agentService.loop` 한 번의 호출입니다. 모델에 묻고, 툴 호출을 실행하고, 답할 때까지 다시 묻습니다.",
        }),
      },
      {
        name: l.trans({ en: "round", ko: "round" }),
        desc: l.trans({
          en: "One model call inside a run, with the tool calls it wrote.",
          ko: "run 안의 모델 호출 한 번과, 그 호출이 쓴 툴 호출들입니다.",
        }),
      },
      {
        name: l.trans({ en: "tainted", ko: "tainted" }),
        desc: l.trans({
          en: "The run has read text someone other than the app or the member may have written, so a write needs approval.",
          ko: "앱이나 사용자가 아닌 누군가가 썼을 수 있는 텍스트를 run이 읽은 상태입니다. 이후의 쓰기는 승인이 필요합니다.",
        }),
      },
      {
        name: l.trans({ en: "resume", ko: "resume" }),
        desc: l.trans({
          en: "Calling `loop` again with the stored messages, after a run stopped to wait for a person.",
          ko: "run이 사람을 기다리며 멈춘 뒤, 저장해 둔 메시지로 `loop`를 다시 부르는 것입니다.",
        }),
      },
    ];

    const eventColumns = [
      { key: "type", label: "type", code: true },
      { key: "carries", label: l.trans({ en: "Fields", ko: "필드" }), code: true },
      { key: "means", label: l.trans({ en: "Meaning", ko: "의미" }) },
    ];
    const eventRows = [
      {
        type: "text",
        carries: "delta, round",
        means: l.trans({ en: "A piece of the model's answer.", ko: "모델 답변의 한 조각." }),
      },
      {
        type: "toolCall",
        carries: "call, round",
        means: l.trans({ en: "The model asked for a tool.", ko: "모델이 툴을 요청했습니다." }),
      },
      {
        type: "toolResult",
        carries: "result, round, view?",
        means: l.trans({
          en: "A call's answer, a refusal included. `view` is a remote's screen for that result.",
          ko: "호출의 응답으로, 거절도 포함합니다. `view`는 그 결과를 그릴 원격 서버의 화면입니다.",
        }),
      },
      {
        type: "usage",
        carries: "usage, estimated?, model?, round",
        means: l.trans({
          en: "Token counts of one model call, `estimated` where the provider sent none.",
          ko: "모델 호출 한 번의 토큰 수입니다. provider가 보내지 않으면 추정값이며 `estimated`가 붙습니다.",
        }),
      },
      {
        type: "compacted",
        carries: "replaced, summary",
        means: l.trans({
          en: "The first `replaced` stored messages are now the one `summary` message.",
          ko: "저장된 메시지 중 앞의 `replaced`개가 `summary` 메시지 하나로 바뀌었습니다.",
        }),
      },
      {
        type: "awaiting",
        carries: "call, client?, question?, connect?, claimed?",
        means: l.trans({
          en: "The run parked on this call and waits for a person, a page or another run.",
          ko: "run이 이 호출에서 멈추고 사람, 페이지, 또는 다른 run을 기다립니다.",
        }),
      },
      {
        type: "done",
        carries: "stop, rounds, noAnswer?",
        means: l.trans({
          en: "The last event of a run that ended: `stop` says why. With `noAnswer`, tell the person the model said nothing.",
          ko: "끝난 run의 마지막 이벤트입니다. `stop`이 이유를 알려 줍니다. `noAnswer`가 있으면 모델이 답하지 않았다고 알려 주세요.",
        }),
      },
      {
        type: "error",
        carries: "message, error",
        means: l.trans({
          en: "The last event of a run that failed, in place of `done`.",
          ko: "실패한 run의 마지막 이벤트로, `done` 대신 옵니다.",
        }),
      },
    ];

    const stopColumns = [
      { key: "stop", label: "stop", code: true },
      { key: "why", label: l.trans({ en: "Why the run ended", ko: "run이 끝난 이유" }) },
    ];
    const stopRows = [
      {
        stop: "end",
        why: l.trans({
          en: "The model answered with no tool call, or wrote nothing at all (`noAnswer`).",
          ko: "모델이 툴 호출 없이 답했거나, 아무것도 쓰지 않았습니다(`noAnswer`).",
        }),
      },
      {
        stop: "awaiting",
        why: l.trans({
          en: "A call waits for an approval, a page's result, an answer, a connection or another run.",
          ko: "호출 하나가 승인, 페이지의 결과, 답변, 연결, 다른 run 중 하나를 기다립니다.",
        }),
      },
      {
        stop: "maxRounds",
        why: l.trans({
          en: "`maxRounds` model calls were made (12).",
          ko: "모델 호출이 `maxRounds`(12)에 닿았습니다.",
        }),
      },
      {
        stop: "budget",
        why: l.trans({
          en: "`budget.tokens`, `budget.toolCalls` or `budget.wallMs` ran out.",
          ko: "`budget.tokens`, `budget.toolCalls`, `budget.wallMs` 중 하나를 다 썼습니다.",
        }),
      },
      { stop: "aborted", why: l.trans({ en: "`signal` was aborted.", ko: "`signal`이 abort됐습니다." }) },
      {
        stop: "length",
        why: l.trans({
          en: "The provider cut the answer: at its ceiling, in a full context, or by a filter.",
          ko: "provider가 답변을 잘랐습니다. 상한에 닿았거나, 컨텍스트가 찼거나, 필터에 걸린 경우입니다.",
        }),
      },
      {
        stop: "quota",
        why: l.trans({
          en: "`option.setAgentQuota` refused a model call.",
          ko: "`option.setAgentQuota`가 모델 호출을 거절했습니다.",
        }),
      },
      {
        stop: "unauthorized",
        why: l.trans({
          en: "No account, or the `principal` no longer resolves to one.",
          ko: "account가 없거나, `principal`이 더는 account로 풀리지 않습니다.",
        }),
      },
    ];

    const callRows = [
      {
        key: "account",
        type: "unknown",
        tags: ["required"],
        desc: l.trans({
          en: "Who the run acts as: an account the server resolved, never client input. Or pass `principal`.",
          ko: "run이 누구로 행동하는지입니다. 서버가 확인한 account이며, 클라이언트 입력을 쓰지 않습니다. 대신 `principal`을 줄 수 있습니다.",
        }),
      },
      {
        key: "principal",
        type: "string",
        desc: l.trans({
          en: "A stored id that `option.setAgentAccountResolver` turns into the account before every round.",
          ko: "저장해 둔 id입니다. `option.setAgentAccountResolver`가 round마다 account로 바꿉니다.",
        }),
      },
      {
        key: "allow",
        type: "string[]",
        tags: ["required"],
        desc: l.trans({
          en: 'Tool names the run may use. It sees only those the account could call on `/mcp`, plus `mcp: "agent"` ones.',
          ko: 'run이 쓸 수 있는 툴 이름입니다. 그 account가 `/mcp`에서 부를 수 있는 것과 `mcp: "agent"` 엔드포인트만 보입니다.',
        }),
      },
      {
        key: "messages",
        type: "AgentWireMessage[]",
        tags: ["required"],
        desc: l.trans({
          en: "The transcript: your own user messages and what `onMessage` handed over. Never a client's copy.",
          ko: "대화 기록입니다. 직접 만든 user 메시지와 `onMessage`가 넘긴 것만 넣고, 클라이언트가 보낸 사본은 쓰지 않습니다.",
        }),
      },
      {
        key: "instructions, preamble",
        type: "string",
        desc: l.trans({
          en: "The system prompt, `preamble` first. With neither, a short neutral prompt stands in.",
          ko: "시스템 프롬프트이며 `preamble`이 앞에 옵니다. 둘 다 없으면 짧은 중립 프롬프트가 들어갑니다.",
        }),
      },
      {
        key: "context",
        type: "AgentWireContext[]",
        desc: l.trans({
          en: "Data sent in a user turn, never in the system prompt. A block marked `untrusted: true` taints the run.",
          ko: "user 턴에 실어 보내는 데이터로, 시스템 프롬프트에는 들어가지 않습니다. `untrusted: true` 블록은 run을 taint합니다.",
        }),
      },
      {
        key: "model",
        type: "string",
        desc: l.trans({
          en: "This run's model, in place of `setLlm`'s.",
          ko: "`setLlm`의 모델 대신 이 run에 쓸 모델.",
        }),
      },
      {
        key: "onMessage",
        type: "(message) => void | Promise<void>",
        desc: l.trans({
          en: "Awaited for each message the run appends, before it acts on it. Store every one.",
          ko: "run이 메시지를 덧붙일 때마다, 그 메시지로 동작하기 전에 await합니다. 모두 저장하세요.",
        }),
      },
      {
        key: "maxRounds, budget, signal",
        type: "number, { tokens?, toolCalls?, wallMs? }, AbortSignal",
        desc: l.trans({
          en: "The run's limits. `wallMs` and `signal` also end a run that waits for its turn, a tool or a hook.",
          ko: "run의 한도입니다. `wallMs`와 `signal`은 차례나 툴, 훅을 기다리는 run도 끝냅니다.",
        }),
      },
      {
        key: "claim",
        type: "(call, { tool }) => boolean | Promise<boolean>",
        desc: l.trans({
          en: "Awaited right before each call runs, and only `true` runs it. See Resuming Once below.",
          ko: "호출마다 실행 직전에 await하며, `true`일 때만 실행합니다. 아래의 한 번만 이어 실행하기를 보세요.",
        }),
      },
      {
        key: "ip, headers",
        type: "string | null, HeadersInit",
        desc: l.trans({
          en: "Of the request that started the run. Without `ip`, a `rateLimit` by address counts the run by its account.",
          ko: "run을 시작한 요청의 값입니다. `ip`가 없으면 주소별 `rateLimit`은 run을 account로 셉니다.",
        }),
      },
      {
        key: "compact",
        type: "{ at: number; keep?: number }",
        desc: l.trans({
          en: "Summarizes all but the last `keep` messages (6) once a round's request is estimated at `at` tokens.",
          ko: "한 round의 요청이 `at` 토큰으로 추정되면 마지막 `keep`개(6)를 뺀 메시지를 요약합니다.",
        }),
      },
      {
        key: "meta",
        type: "Record<string, string>",
        desc: l.trans({
          en: "Copied onto every model call's metering record, so it can key billing.",
          ko: "모든 모델 호출의 계량 기록에 복사되어, 과금의 키로 쓸 수 있습니다.",
        }),
      },
    ];

    const toolkitRows = [
      {
        key: "toolkits",
        type: "Record<string, { description, tools, instructions?, asked? }>",
        desc: l.trans({
          en: "Named groups of `allow`. The model adds one with `openToolkit({ name })`; a tool in no toolkit is always listed.",
          ko: "`allow`를 이름 붙여 묶은 그룹입니다. 모델이 `openToolkit({ name })`으로 엽니다. 어느 toolkit에도 없는 툴은 항상 보입니다.",
        }),
      },
      {
        key: "toolkits.<name>.instructions",
        type: "string",
        desc: l.trans({
          en: "Guidance returned with the tools when the toolkit opens. It is the run's own text and taints nothing.",
          ko: "toolkit이 열릴 때 툴과 함께 돌려주는 안내문입니다. run 자신의 텍스트라 taint하지 않습니다.",
        }),
      },
      {
        key: "toolkits.<name>.asked",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "Sends the open itself to `approve`, so a run can park before it opens. With no `approve` it is refused.",
          ko: "여는 행위 자체를 `approve`에 묻게 해, 열기 전에 run이 멈출 수 있습니다. `approve`가 없으면 거절됩니다.",
        }),
      },
      {
        key: "listed",
        type: "string[]",
        desc: l.trans({
          en: "Toolkits and tools listed from the first round on, and never taken off the list.",
          ko: "첫 round부터 보이는 toolkit과 툴입니다. 목록에서 빠지지 않습니다.",
        }),
      },
      {
        key: "search",
        type: "{ limit?, keywords?, rank? }",
        desc: l.trans({
          en: "Lists `findTools({ query })` for tools of closed toolkits. `limit` is 5; `keywords` adds the words members use.",
          ko: "닫힌 toolkit의 툴을 찾는 `findTools({ query })`를 보여 줍니다. `limit`은 5이고, `keywords`로 사용자가 쓰는 말을 더합니다.",
        }),
      },
      {
        key: "toolBudget",
        type: "number",
        desc: l.trans({
          en: "Characters of tool definitions that opened toolkits and `findTools` may keep listed.",
          ko: "열린 toolkit과 `findTools`가 목록에 남겨 둘 수 있는 툴 정의의 글자 수입니다.",
        }),
      },
    ];
    const toolkitNotes: Note[] = [
      {
        lead: l.trans({ en: "An open shows next round.", ko: "연 toolkit은 다음 round에 보입니다." }),
        body: l.trans({
          en: "`openToolkit` and `findTools` are answered by the run itself: neither reaches `approve`, counts as a tool call or taints.",
          ko: "`openToolkit`과 `findTools`는 run이 직접 답합니다. `approve`를 거치지 않고, 툴 호출로 세지 않으며, taint하지도 않습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Past the budget, the stalest go.", ko: "예산을 넘으면 오래된 것부터 빠집니다." }),
        body: l.trans({
          en: "The tools least recently called or loaded leave the list, never one the last round used. The model opens or finds them again.",
          ko: "가장 오래전에 부르거나 불러온 툴이 목록에서 빠지며, 직전 round에 쓴 것은 남습니다. 모델이 다시 열거나 찾으면 돌아옵니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A compaction closes what it no longer needs.",
          ko: "compaction은 쓰지 않는 toolkit을 닫습니다.",
        }),
        body: l.trans({
          en: "A toolkit stays open only while a kept message opened it or called one of its tools. A resume reopens what the stored messages opened.",
          ko: "남은 메시지가 그 toolkit을 열었거나 그 툴을 불렀을 때만 열린 채로 남습니다. resume은 저장된 메시지가 열었던 것을 다시 엽니다.",
        }),
      },
    ];

    const remoteNotes: Note[] = [
      {
        lead: l.trans({ en: "`approve` is required.", ko: "`approve`가 필수입니다." }),
        body: l.trans({
          en: "A call's arguments leave for another server, so a request with `remotes` and no `approve` is refused before any model call. `approve` gets the target as `state.remote`.",
          ko: "호출 인자가 다른 서버로 나가므로, `approve` 없이 `remotes`를 준 요청은 모델을 부르기 전에 거절됩니다. `approve`는 대상을 `state.remote`로 받습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Opening one taints the run.", ko: "여는 순간 run이 taint됩니다." }),
        body: l.trans({
          en: "What a remote lists and returns is another party's text, whatever `untrusted` says.",
          ko: "원격 서버가 나열하고 돌려주는 것은 남이 쓴 텍스트입니다. `untrusted`가 뭐라고 하든 그렇습니다.",
        }),
      },
      {
        lead: l.trans({ en: "No connection parks the run.", ko: "연결이 없으면 run이 멈춥니다." }),
        body: l.trans({
          en: 'It ends `awaiting` with `connect: "<name>"`. Connect, then resume with the stored messages; or answer `{ id, error }` when the member declines.',
          ko: '`connect: "<name>"`와 함께 `awaiting`으로 끝납니다. 연결한 뒤 저장된 메시지로 resume하고, 사용자가 거절하면 `{ id, error }`로 답합니다.',
        }),
      },
      {
        lead: l.trans({ en: "Four at most.", ko: "최대 네 개입니다." }),
        body: l.trans({
          en: "A run keeps four remotes open and takes 120 tools from each. A remote's `name` is `[a-z][A-Za-z0-9]{0,15}` and prefixes its tools as `<name>.<tool>`.",
          ko: "run 하나는 원격 서버를 네 개까지 열고, 서버마다 툴 120개까지 받습니다. `name`은 `[a-z][A-Za-z0-9]{0,15}`이며 툴 이름 앞에 `<name>.<tool>`로 붙습니다.",
        }),
      },
      {
        lead: l.trans({ en: "A call may take two minutes.", ko: "호출 하나는 2분까지입니다." }),
        body: l.trans({
          en: "`remote: { callTimeoutMs }` in the server env changes it. A write that got no answer tells the model that it may have been made.",
          ko: "서버 env의 `remote: { callTimeoutMs }`로 바꿉니다. 응답을 받지 못한 쓰기는 이미 실행됐을 수 있다고 모델에 알립니다.",
        }),
      },
    ];

    const clientNotes: Note[] = [
      {
        lead: l.trans({ en: "The run never runs one.", ko: "run은 클라이언트 툴을 실행하지 않습니다." }),
        body: l.trans({
          en: "`approve` is asked, then the run ends `awaiting` with `client: true`. Have the page `run(call)` and resume with its result as `answer`.",
          ko: "`approve`에 물은 뒤 `client: true`와 함께 `awaiting`으로 끝납니다. 페이지에서 `run(call)`을 실행하고 그 결과를 `answer`로 넣어 resume합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Every one counts as a write.", ko: "모두 쓰기로 취급합니다." }),
        body: l.trans({
          en: "They are client input, so `readOnly` is ignored, a name an endpoint tool holds is dropped, and the answer always taints the run.",
          ko: "클라이언트 입력이므로 `readOnly`는 무시하고, 엔드포인트 툴과 이름이 겹치면 버리며, 그 응답은 항상 run을 taint합니다.",
        }),
      },
      {
        lead: l.trans({ en: "The list is capped.", ko: "목록에는 상한이 있습니다." }),
        body: l.trans({
          en: "Past 128 tools, 200,000 characters of definitions or 64 levels of nesting, the run ends with `agent.error.clientToolsRefused`.",
          ko: "툴 128개, 정의 200,000자, 중첩 64단계를 넘으면 run은 `agent.error.clientToolsRefused`로 끝납니다.",
        }),
      },
      {
        lead: l.trans({ en: "`ask: true` adds a question.", ko: "`ask: true`는 질문을 추가합니다." }),
        body: l.trans({
          en: "The model calls `askUser({ question, choices? })`, the run ends `awaiting` with `question: true`, and the reply comes back as `answer: { id, result }`.",
          ko: "모델이 `askUser({ question, choices? })`를 부르면 run이 `question: true`와 함께 `awaiting`으로 끝나고, 답은 `answer: { id, result }`로 돌아옵니다.",
        }),
      },
      {
        lead: l.trans({ en: "`answer` is the only way in.", ko: "들어오는 길은 `answer`뿐입니다." }),
        body: l.trans({
          en: "It answers the one call the last run parked on. Naming any other call ends the run with `agent.error.answerRefused`.",
          ko: "직전 run이 멈춘 그 호출 하나에만 답합니다. 다른 호출을 가리키면 run은 `agent.error.answerRefused`로 끝납니다.",
        }),
      },
    ];

    const writeColumns = [
      { key: "code", label: l.trans({ en: "Refusal code", ko: "거절 코드" }), code: true },
      { key: "when", label: l.trans({ en: "The write was refused because", ko: "쓰기가 거절된 이유" }) },
    ];
    const writeRows = [
      {
        code: "writeAfterRead",
        when: l.trans({
          en: "A tool result was read earlier in the run, and no `approve` was passed.",
          ko: "run이 앞서 툴 결과를 읽었고, `approve`가 없습니다.",
        }),
      },
      {
        code: "writeAfterPageText",
        when: l.trans({
          en: "A message carries `references` or a context block is `untrusted`, and no `approve` was passed.",
          ko: "메시지에 `references`가 있거나 context 블록이 `untrusted`이고, `approve`가 없습니다.",
        }),
      },
    ];
    const writeNotes: Note[] = [
      {
        lead: l.trans({ en: "`approve` decides each call.", ko: "`approve`가 호출마다 결정합니다." }),
        body: l.trans({
          en: 'It returns `"allow"`, `"defer"` or `{ deny }`, and reads `state.tainted`, `state.tool`, `state.client` and `state.remote`. `"defer"` parks that call as `awaiting`.',
          ko: '`"allow"`, `"defer"`, `{ deny }` 중 하나를 돌려주며 `state.tainted`, `state.tool`, `state.client`, `state.remote`를 봅니다. `"defer"`는 그 호출을 `awaiting`으로 세워 둡니다.',
        }),
      },
      {
        lead: l.trans({ en: "Without it, a destructive tool is refused.", ko: "없으면 파괴적인 툴은 거절됩니다." }),
        body: l.trans({
          en: "A `needsConfirm` tool, such as a `remove…` mutation, never runs, and neither does any write once the run is tainted.",
          ko: "`remove…` mutation 같은 `needsConfirm` 툴은 실행되지 않고, run이 taint된 뒤의 모든 쓰기도 마찬가지입니다.",
        }),
      },
      {
        lead: l.trans({ en: "`untrusted` narrows the taint.", ko: "`untrusted`는 taint 범위를 좁힙니다." }),
        body: l.trans({
          en: "It says which endpoint results carry another party's text. Left out, every result taints; `() => false` trusts them all.",
          ko: "어느 엔드포인트 결과에 남의 텍스트가 담기는지 알려 줍니다. 생략하면 모든 결과가 taint하고, `() => false`는 전부 신뢰합니다.",
        }),
      },
      {
        lead: l.trans({ en: "A batch is judged before it runs.", ko: "batch는 실행 전에 판정합니다." }),
        body: l.trans({
          en: "The model wrote it before reading its results, so with no `approve` a run writes only in the batch written before any result.",
          ko: "모델이 결과를 읽기 전에 쓴 것이므로, `approve`가 없으면 어떤 결과도 읽기 전에 쓴 batch에서만 쓰기가 실행됩니다.",
        }),
      },
    ];

    const fieldRows = [
      {
        key: "tainted",
        type: "boolean",
        desc: l.trans({
          en: "On a summary, tool or assistant message: the run had read tainting text. A summary without it counts as tainted.",
          ko: "summary, tool, assistant 메시지에 붙습니다. run이 taint하는 텍스트를 읽었다는 표시이며, 표시가 없는 summary는 taint된 것으로 봅니다.",
        }),
      },
      {
        key: "cut",
        type: "boolean",
        desc: l.trans({
          en: "On an assistant message: the run was stopped or broke off there. The next ask tells the model so.",
          ko: "assistant 메시지에 붙습니다. run이 거기서 멈췄거나 끊겼다는 표시이며, 다음 질문에서 모델도 알게 됩니다.",
        }),
      },
      {
        key: "providerContent",
        type: "{ dialect, content }",
        desc: l.trans({
          en: "On an assistant message: the model's thinking, which Claude, DeepSeek and Gemini want back unchanged.",
          ko: "assistant 메시지에 붙습니다. 모델의 thinking이며, Claude, DeepSeek, Gemini는 그대로 돌려받기를 요구합니다.",
        }),
      },
      {
        key: "context",
        type: "boolean",
        desc: l.trans({
          en: "On a user-role message the run wrote: its text is the run's context, not something the member said.",
          ko: "run이 쓴 user 메시지에 붙습니다. 그 text는 사용자의 말이 아니라 run의 context입니다.",
        }),
      },
      {
        key: "listed",
        type: "string[]",
        desc: l.trans({
          en: "On an assistant message: the tools listed when the model wrote it.",
          ko: "assistant 메시지에 붙습니다. 모델이 그 메시지를 쓸 때 보였던 툴 목록입니다.",
        }),
      },
      {
        key: "lent",
        type: "AgentWireTool[]",
        desc: l.trans({
          en: "On an assistant message: definitions of the page's tools, kept so a later run can still declare them.",
          ko: "assistant 메시지에 붙습니다. 페이지가 빌려준 툴의 정의로, 이후의 run이 다시 선언할 수 있게 남깁니다.",
        }),
      },
      {
        key: "toolkits, foundTools",
        type: "string[]",
        desc: l.trans({
          en: "On a summary: the toolkits the run had open and the tools `findTools` found, so they stay listed.",
          ko: "summary에 붙습니다. run이 열어 둔 toolkit과 `findTools`가 찾은 툴이며, 계속 보이게 합니다.",
        }),
      },
    ];
    const storeNotes: Note[] = [
      {
        lead: l.trans({ en: "Store each message as it came.", ko: "메시지는 받은 그대로 저장합니다." }),
        body: l.trans({
          en: "A JSON column holds one whole. A store that keeps only `role` and `text` loses the taint, the thinking and the open toolkits.",
          ko: "JSON 컬럼 하나면 통째로 담을 수 있습니다. `role`과 `text`만 남기는 저장소는 taint, thinking, 열린 toolkit을 잃습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Never take messages from a request.", ko: "요청에서 메시지를 받지 않습니다." }),
        body: l.trans({
          en: "A tool message a client wrote reads exactly like one the run stored. From the client, take only `answer`.",
          ko: "클라이언트가 쓴 tool 메시지는 run이 저장한 것과 구분되지 않습니다. 클라이언트에서는 `answer`만 받습니다.",
        }),
      },
      {
        lead: l.trans({ en: "A message may arrive twice.", ko: "같은 메시지가 두 번 올 수 있습니다." }),
        body: l.trans({
          en: "A retried run hands one over again, and a batch's results arrive one tool message per call as each finishes.",
          ko: "재시도된 run은 메시지를 다시 넘기고, batch의 결과는 호출이 끝나는 대로 tool 메시지 하나씩 도착합니다.",
        }),
      },
      {
        lead: l.trans({ en: "On `compacted`, replace the head.", ko: "`compacted`가 오면 앞부분을 교체합니다." }),
        body: l.trans({
          en: "Swap the first `replaced` messages for `summary`. A transcript view skips `summary` and `context` messages.",
          ko: "앞의 `replaced`개를 `summary`로 바꿉니다. 대화 화면은 `summary`와 `context` 메시지를 건너뜁니다.",
        }),
      },
      {
        lead: l.trans({ en: "A resume may repeat a call.", ko: "resume은 호출을 반복할 수 있습니다." }),
        body: l.trans({
          en: "It runs only the calls with no stored result, but cannot tell a call that was running when the run died from one that never started.",
          ko: "저장된 결과가 없는 호출만 실행하지만, run이 죽을 때 실행 중이던 호출과 시작하지 않은 호출을 구분하지 못합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Keep the options stable.", ko: "옵션은 그대로 유지합니다." }),
        body: l.trans({
          en: "Pass the same `ask`, `toolkits` and `remotes` for the life of a transcript.",
          ko: "한 대화가 이어지는 동안 `ask`, `toolkits`, `remotes`를 같게 넘깁니다.",
        }),
      },
    ];

    const claimNotes: Note[] = [
      {
        lead: l.trans({ en: "The second run stops there.", ko: "두 번째 run은 거기서 멈춥니다." }),
        body: l.trans({
          en: "It ends as `awaiting`, with `claimed: true` on the event. The first run stores the result and carries on.",
          ko: "`awaiting`으로 끝나고 이벤트에 `claimed: true`가 붙습니다. 첫 번째 run이 결과를 저장하고 이어서 진행합니다.",
        }),
      },
      {
        lead: l.trans({ en: "A run that died leaves its row.", ko: "죽은 run은 행을 남깁니다." }),
        body: l.trans({
          en: "The call may have run. Once the row is older than any call takes, have `approve` answer `{ deny }` for it, and the conversation goes on.",
          ko: "그 호출은 실행됐을 수도 있습니다. 행이 어떤 호출보다도 오래됐다면 `approve`가 `{ deny }`로 답하게 하세요. 대화는 이어집니다.",
        }),
      },
      {
        lead: l.trans({ en: "An `answer` is not claimed.", ko: "`answer`는 claim하지 않습니다." }),
        body: l.trans({
          en: "Sent twice it runs no tool twice, but both runs go on with the conversation. Take it once in your own endpoint.",
          ko: "두 번 보내도 툴이 두 번 실행되지는 않지만, 두 run이 모두 대화를 이어 갑니다. 여러분의 endpoint에서 한 번만 받으세요.",
        }),
      },
    ];

    const adaptorRows = [
      {
        name: "LlmContext.of(context)",
        desc: l.trans({
          en: "The text for `request.context`. Append it to the last user-role content, never to the system prompt.",
          ko: "`request.context`를 담은 텍스트입니다. 마지막 user 콘텐츠 끝에 붙이고, 시스템 프롬프트에는 넣지 않습니다.",
        }),
      },
      {
        name: "LlmContext.summary(text)",
        desc: l.trans({
          en: "A `summary` message's text as user-role content: a compaction summary is history, not a system message.",
          ko: "`summary` 메시지의 text를 user 콘텐츠로 감쌉니다. compaction 요약은 시스템 메시지가 아니라 대화 기록입니다.",
        }),
      },
      {
        name: "OpenaiDialect",
        desc: l.trans({
          en: "The chat-completions mapping, both of the above done. Give `requestBody`, `turnAnswer` and `consumeStream` your `host`.",
          ko: "위의 두 가지를 이미 처리하는 chat-completions 변환입니다. `requestBody`, `turnAnswer`, `consumeStream`에 `host`를 넘깁니다.",
        }),
      },
      {
        name: "AnthropicLlm.of(option)",
        desc: l.trans({
          en: "An Anthropic adaptor with its own settings. `body` edits each request last; beside it, `cache: true` keeps caching on.",
          ko: "`setLlm`과 별개의 설정을 가진 Anthropic 어댑터입니다. `body`는 요청을 마지막에 고치며, 이때 캐시를 유지하려면 `cache: true`를 줍니다.",
        }),
      },
      {
        name: "LlmOverflow.refusal(host, status, reason)",
        desc: l.trans({
          en: "The error for a refused call: `agent.error.contextOverflow` when the prompt did not fit, else `llmRequestFailed`.",
          ko: "거절된 호출에 던질 오류입니다. 프롬프트가 넘쳤으면 `agent.error.contextOverflow`, 아니면 `llmRequestFailed`입니다.",
        }),
      },
      {
        name: "LlmOverflow.declined(host, category?)",
        desc: l.trans({
          en: "`agent.error.llmDeclined`, for a model that declined on a successful response. The partial answer is dropped.",
          ko: "성공 응답으로 답을 거부한 모델에 쓰는 `agent.error.llmDeclined`입니다. 쓰다 만 답은 버립니다.",
        }),
      },
      {
        name: "LlmOverflow.failed(logger, provider, error)",
        desc: l.trans({
          en: "Logs a failed turn once: silent for the two refusals above, a warning for an overflow, an error for the rest.",
          ko: "실패한 턴을 한 번만 기록합니다. 위의 두 거절은 남기지 않고, overflow는 warn, 나머지는 error로 남깁니다.",
        }),
      },
    ];
    const adaptorNotes: Note[] = [
      {
        lead: l.trans({
          en: "Return `providerContent` as it came.",
          ko: "`providerContent`는 받은 그대로 돌려줍니다.",
        }),
        body: l.trans({
          en: "Whatever your provider must be sent back unchanged goes there, under your own `dialect` name. The run stores and replays it; the page's chat does too with `unbound: true`.",
          ko: "provider에 그대로 되돌려 보내야 하는 것은 자신의 `dialect` 이름으로 여기에 담습니다. run이 저장했다가 다시 보내며, `unbound: true`면 페이지의 채팅도 그렇게 합니다.",
        }),
      },
      {
        lead: l.trans({ en: "`deferred` is optional.", ko: "`deferred`는 선택입니다." }),
        body: l.trans({
          en: "It holds tools the run may list later. A provider that cannot declare a tool ahead sends `tools` alone.",
          ko: "run이 나중에 보여 줄 수 있는 툴입니다. 툴을 미리 선언할 수 없는 provider는 `tools`만 보냅니다.",
        }),
      },
      {
        lead: l.trans({ en: "Resolve `null` only when unconfigured.", ko: "`null`은 설정이 없을 때만 돌려줍니다." }),
        body: l.trans({
          en: "It reads as `agent.error.llmUnavailable`. A refusal the provider explained is thrown.",
          ko: "`null`은 `agent.error.llmUnavailable`로 읽힙니다. provider가 설명한 거절은 throw합니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Server Agent Loop", ko: "서버 에이전트 루프" })}>
          <Docs.Title>{l.trans({ en: "Server Agent Loop", ko: "서버 에이전트 루프" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The in-page agent needs a browser with the screen open. A queued task, a nightly digest or a reply to a mention has none. `agentService.loop` runs the model on the server over the tools your app already serves on `/mcp`, as one account, until it answers.",
                  ko: "인페이지 에이전트에는 화면을 띄운 브라우저가 필요합니다. 큐에 쌓인 작업, 야간 요약, 멘션에 대한 답장에는 브라우저가 없습니다. `agentService.loop`는 앱이 이미 `/mcp`로 제공하는 툴을 가지고, 한 account로, 모델이 답할 때까지 서버에서 실행합니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Words used on this page", ko: "이 페이지의 용어" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="call" title={l.trans({ en: "The Call", ko: "호출 형태" })}>
          <Docs.Title>{l.trans({ en: "The Call", ko: "호출 형태" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Inject `AgentService` into a service and iterate what `loop` returns. It yields events as the run goes and waits for you at each one. The run ends with exactly one `done` or `error`.",
                  ko: "service에 `AgentService`를 주입하고 `loop`가 돌려주는 것을 순회합니다. run이 진행되는 대로 이벤트를 내보내고, 이벤트마다 소비를 기다립니다. run은 정확히 하나의 `done`이나 `error`로 끝납니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/_digest/digest.service.ts"
            code={`import type { AgentService, AgentWireMessage } from "akanjs/service";
import { serve } from "akanjs/service";

export class DigestService extends serve("digest" as const, ({ service }) => ({
  agentService: service<AgentService>(),
})) {
  async summarizeOrders(account: unknown) {
    const messages: AgentWireMessage[] = [{ role: "user", text: "Summarize today's orders in three lines." }];
    let answer = "";
    const run = this.agentService.loop({
      account,
      allow: ["icecreamOrderListInSelf", "icecreamOrder"],
      messages,
      instructions: "You write a daily digest for a shop owner.",
      maxRounds: 6,
      onMessage: (message) => void messages.push(message), // [!code highlight]
    });
    for await (const event of run) {
      if (event.type === "text") answer += event.delta;
      if (event.type === "error") throw event.error;
      if (event.type === "done") this.logger.info(\`digest ended as \${event.stop} in \${event.rounds} rounds\`);
    }
    return answer;
  }
}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The model is configured once, with `option.setLlm`, as for the in-page agent. An endpoint gets its caller's account with `.with(CallerAccount)`. Call `loop` from a request, a job or a schedule, never from `onInit`: the tools do not exist yet.",
                  ko: "모델은 인페이지 에이전트와 마찬가지로 `option.setLlm`으로 한 번 설정합니다. 엔드포인트는 `.with(CallerAccount)`로 호출자의 account를 받습니다. `loop`는 요청, job, 스케줄에서 부르고 `onInit`에서는 부르지 않습니다. 그때는 아직 툴이 없습니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "What you pass", ko: "넘기는 값" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={callRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Events", ko: "이벤트" })}</Docs.SubSubTitle>
            <Docs.Table columns={eventColumns} rows={eventRows} stacked />
            <Docs.SubSubTitle>{l.trans({ en: "Why a run ends", ko: "run이 끝나는 이유" })}</Docs.SubSubTitle>
            <Docs.Table columns={stopColumns} rows={stopRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="toolkits" title={l.trans({ en: "Tools And Toolkits", ko: "툴과 toolkit" })}>
          <Docs.Title>{l.trans({ en: "Tools And Toolkits", ko: "툴과 toolkit" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`allow` names every tool the run may use, and each listed tool's schema rides every round. Past a few dozen, group them: a toolkit costs one line until the model opens it, and `search` finds a single tool without opening its group.",
                  ko: "`allow`는 run이 쓸 수 있는 모든 툴의 이름이고, 보이는 툴의 스키마는 round마다 함께 전송됩니다. 수십 개를 넘으면 묶으세요. toolkit은 모델이 열기 전까지 한 줄만 차지하고, `search`는 그룹을 열지 않고 툴 하나를 찾아 줍니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/_digest/digest.service.ts"
            code={`const run = this.agentService.loop({
  account,
  allow: ["icecreamOrderListInSelf", "icecreamOrder", "refundIcecreamOrder", "createCoupon", "couponListInSelf"],
  messages,
  toolkits: {
    refunds: {
      description: "Refund an order.",
      tools: ["refundIcecreamOrder"],
      instructions: "Read the order before refunding it.",
      asked: true,
    },
    coupons: { description: "Create and list coupons.", tools: ["createCoupon", "couponListInSelf"] },
  },
  listed: ["coupons"],
  search: { keywords: { refundIcecreamOrder: ["money back", "환불"] } },
  toolBudget: 40_000,
  approve: (call, { tainted }) => (tainted ? "defer" : "allow"),
  onMessage,
});`}
          />
          <Docs.Description>
            <Docs.OptionTable items={toolkitRows} />
            {notes(toolkitNotes)}
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="remotes" title={l.trans({ en: "Remote MCP Servers", ko: "원격 MCP 서버" })}>
          <Docs.Title>{l.trans({ en: "Remote MCP Servers", ko: "원격 MCP 서버" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`remotes` lets the run call another server's `/mcp` as the same person. Each remote is a toolkit named after it: nothing is listed or contacted until the model opens it. The `remote` service of `libs/shared` holds each user's connection, their own OAuth grant at that server.",
                  ko: "`remotes`를 주면 run이 같은 사람의 자격으로 다른 서버의 `/mcp`를 부릅니다. 원격 서버 하나가 그 이름의 toolkit 하나이며, 모델이 열기 전에는 나열하지도 접속하지도 않습니다. `libs/shared`의 `remote` service가 사용자별 연결, 즉 그 서버에서 받은 사용자 본인의 OAuth grant를 보관합니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/_digest/digest.service.ts"
            code={`const remotes = this.remoteService.sources(account, [
  { name: "shop", url: "https://shop.example.com", description: "Orders and refunds of the shop." },
]);
const run = this.agentService.loop({
  account,
  allow,
  messages,
  remotes,
  approve: (call, { remote, tool }) => (remote && !tool.readOnly ? "defer" : "allow"),
  onMessage,
});
for await (const event of run) {
  if (event.type === "awaiting" && event.connect) await this.askToConnect(event.connect, event.call.id);
}`}
          />
          <Docs.Description>
            {notes(remoteNotes)}
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Remote connections are off until the server env sets `remote: { enabled: true }`, since they let a signed-in user make this server call an address they name.",
                  ko: "원격 연결은 서버 env에 `remote: { enabled: true }`를 두기 전까지 꺼져 있습니다. 로그인한 사용자가 지정한 주소로 이 서버가 요청을 보내게 하는 기능이기 때문입니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="client-tools"
          title={l.trans({ en: "Client Tools And Questions", ko: "클라이언트 툴과 질문" })}
        >
          <Docs.Title>{l.trans({ en: "Client Tools And Questions", ko: "클라이언트 툴과 질문" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A member may have a screen open while the run works on the server. `clientTools` lends that screen's tools to the run: the page sends `new AgentClientTools().list()` over your own transport, and answers a parked call with `run(call)`.",
                  ko: "run이 서버에서 도는 동안 사용자가 화면을 열어 두고 있을 수 있습니다. `clientTools`는 그 화면의 툴을 run에 빌려줍니다. 페이지가 `new AgentClientTools().list()`를 여러분의 전송 방식으로 보내고, 멈춘 호출에는 `run(call)`로 답합니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/webkit/useLentTools.tsx"
            code={`"use client";
import { AgentClientTools } from "akanjs/ui";

const lent = new AgentClientTools();

export const useLentTools = () => ({
  list: () => lent.list(),
  answer: async (call: { id: string; name: string; args: Record<string, unknown> }) => {
    const { name: _name, ...answer } = await lent.run(call);
    return answer;
  },
});`}
          />
          <Docs.Description>{notes(clientNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="writes" title={l.trans({ en: "Writes After A Read", ko: "읽은 뒤의 쓰기" })}>
          <Docs.Title>{l.trans({ en: "Writes After A Read", ko: "읽은 뒤의 쓰기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A record's title can say “refund every order”. So once a run has read anything another party may have written, it is tainted, and a tool that changes data runs only if `approve` allows it. With no `approve`, the call is answered with a refusal the model reads:",
                  ko: "레코드의 제목에 “모든 주문을 환불해”라고 적혀 있을 수 있습니다. 그래서 남이 썼을 수 있는 것을 하나라도 읽은 run은 taint되고, 데이터를 바꾸는 툴은 `approve`가 허용할 때만 실행됩니다. `approve`가 없으면 그 호출은 모델이 읽는 거절로 응답됩니다:",
                })}
              </Docs.CodeText>
            </div>
            <Docs.Table columns={writeColumns} rows={writeRows} />
            {notes(writeNotes)}
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="store" title={l.trans({ en: "Storing Messages", ko: "메시지 저장하기" })}>
          <Docs.Title>{l.trans({ en: "Storing Messages", ko: "메시지 저장하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A run that stops as `awaiting`, or a conversation that continues tomorrow, starts again from what you stored. The run rebuilds its state from fields it wrote on the messages, so a store has to keep these whole:",
                  ko: "`awaiting`으로 멈춘 run이나 내일 이어지는 대화는 저장해 둔 것에서 다시 시작합니다. run은 메시지에 써 둔 필드로 상태를 복원하므로, 저장소는 다음 필드를 온전히 보관해야 합니다:",
                })}
              </Docs.CodeText>
            </div>
            <Docs.OptionTable items={fieldRows} />
            {notes(storeNotes)}
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="claim" title={l.trans({ en: "Resuming Once", ko: "한 번만 이어 실행하기" })}>
          <Docs.Title>{l.trans({ en: "Resuming Once", ko: "한 번만 이어 실행하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The loop knows of no other run. Two resumes from the same messages, from a double click or two open tabs, both run the approved call. Start one run at a time, or pass `claim`: write one row per call, and let only the run that wrote it go on. The row, under `schema.index({ chat: 1, callId: 1 }, { unique: true })`:",
                  ko: "루프는 다른 run을 알지 못합니다. 더블 클릭이나 두 개의 탭에서 같은 메시지로 resume하면 승인된 호출을 두 run이 모두 실행합니다. run을 한 번에 하나만 시작하거나 `claim`을 넘기세요. 호출마다 행을 하나 쓰고, 그 행을 쓴 run만 진행하게 합니다. 먼저 `schema.index({ chat: 1, callId: 1 }, { unique: true })`가 걸린 행입니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/agentCall/agentCall.service.ts"
            code={`export class AgentCallService extends serve(db.agentCall, () => ({})) {
  async claim(chat: string, callId: string) {
    try {
      await this.createAgentCall({ chat, callId });
      return true;
    } catch (error) {
      if (await this.existsByCall(chat, callId)) return false;
      throw error;
    }
  }
}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Then the resume that the approval button calls:",
                  ko: "그리고 승인 버튼이 부르는 resume입니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/chat/chat.service.ts"
            code={`const run = this.agentService.loop({
  account,
  allow,
  messages: await this.messagesOf(chat),
  approve: ({ id }) => (id === approvedCallId ? "allow" : "defer"),
  claim: ({ id }) => this.agentCallService.claim(chat, id), // [!code highlight]
  onMessage: (message) => this.storeMessage(chat, message),
});`}
          />
          <Docs.Description>{notes(claimNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="adaptor" title={l.trans({ en: "Writing An LLM Adaptor", ko: "LLM 어댑터 작성하기" })}>
          <Docs.Title>{l.trans({ en: "Writing An LLM Adaptor", ko: "LLM 어댑터 작성하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`OpenaiLlm` and `AnthropicLlm` cover most providers. Write your own when a provider speaks another wire, or when turns must be routed between models. An adaptor is one `chat` method; these helpers from `akanjs/service` keep it in step with the loop:",
                  ko: "대부분의 provider는 `OpenaiLlm`과 `AnthropicLlm`으로 충분합니다. provider의 통신 형식이 다르거나 턴을 여러 모델에 나눠 보내야 할 때 직접 작성합니다. 어댑터는 `chat` method 하나이고, `akanjs/service`의 다음 도구들이 루프와 어긋나지 않게 해 줍니다:",
                })}
              </Docs.CodeText>
            </div>
            <Docs.IntroTable type={l.trans({ en: "Helper", ko: "도구" })} items={adaptorRows} />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/srvkit/RoutedLlm.ts"
            code={`import {
  adapt,
  AnthropicLlm,
  type AnthropicLlmOption,
  type LlmAdaptor,
  type LlmTurnAnswer,
  type LlmTurnRequest,
} from "akanjs/service";

interface RoutedLlmOption extends AnthropicLlmOption {
  smallModel?: string;
}

export class RoutedLlm
  extends adapt("routedLlm" as const, ({ use }) => ({ llmOption: use<RoutedLlmOption>() }))
  implements LlmAdaptor
{
  readonly accepts = { image: true, document: true };
  #small: AnthropicLlm | null = null;
  #large: AnthropicLlm | null = null;

  async chat(
    request: LlmTurnRequest,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal,
  ): Promise<LlmTurnAnswer | null> {
    const { smallModel, ...option } = this.llmOption;
    this.#large ??= AnthropicLlm.of({ ...option, betas: ["files-api-2025-04-14"] }); // [!code highlight]
    this.#small ??= AnthropicLlm.of({ ...option, model: smallModel ?? option.model });
    const llm = request.tools.length ? this.#large : this.#small;
    return await llm.chat(request, onDelta, signal);
  }
}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Install it with `option.applyAdaptor(LlmAdaptorRole, RoutedLlm)`; its settings travel through the same `option.setLlm`. Keep each `AnthropicLlm.of` instance: it remembers what its retries learned about a model and a conversation.",
                  ko: "`option.applyAdaptor(LlmAdaptorRole, RoutedLlm)`으로 설치하며, 설정은 같은 `option.setLlm`으로 전달됩니다. `AnthropicLlm.of` 인스턴스는 계속 유지하세요. 재시도하며 모델과 대화에 대해 알아낸 것을 기억합니다.",
                })}
              </Docs.CodeText>
            </div>
            {notes(adaptorNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/docs/arch/agentic",
                  title: l.trans({ en: "In-Page Agent", ko: "인페이지 에이전트" }),
                  desc: l.trans({
                    en: "The agent that runs in the browser, and the settings every adaptor shares.",
                    ko: "브라우저에서 도는 에이전트와, 모든 어댑터가 공유하는 설정.",
                  }),
                },
                {
                  href: "/cheatsheet/interface/mcp",
                  title: l.trans({ en: "MCP Server", ko: "MCP 서버" }),
                  desc: l.trans({
                    en: "What decides the tools a run can name in `allow`.",
                    ko: "run이 `allow`에 적을 수 있는 툴을 정하는 규칙.",
                  }),
                },
                {
                  href: "/cheatsheet/interface/agent-chat",
                  title: l.trans({ en: "Agent Chat", ko: "에이전트 채팅" }),
                  desc: l.trans({
                    en: "The chat component, and the transcript a browser keeps.",
                    ko: "채팅 컴포넌트와 브라우저가 보관하는 대화 기록.",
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
