import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc, type MatrixGroup } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = "akanjs/dictionary | Akan.js";
    const description =
      lang === "ko"
        ? "modelDictionary, scalarDictionary, serviceDictionary의 단계와 Err, msg, translate, DictionaryLookup."
        : "The stages of modelDictionary, scalarDictionary and serviceDictionary, and Err, msg, translate and DictionaryLookup.";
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

    const exportLabel = l.trans({ en: "Export", ko: "export" });

    const exportRows = [
      {
        name: ["modelDictionary", "scalarDictionary", "serviceDictionary"],
        href: ["#builders", "#builders", "#builders"],
        desc: l.trans({
          en: "Start the dictionary of a model, a scalar or a service.",
          ko: "모델, 스칼라, 서비스의 사전을 시작합니다.",
        }),
      },
      {
        name: "Err",
        href: "#Err",
        desc: l.trans({
          en: "An error whose message is a dictionary key.",
          ko: "메시지가 사전 key인 에러입니다.",
        }),
      },
      {
        name: "msg",
        href: "#msg",
        desc: l.trans({ en: "Shows a toast by key.", ko: "key로 toast를 띄웁니다." }),
      },
      {
        name: ["translate", "DictionaryLookup", "getDictionary", "getAllDictionary"],
        href: ["#lookup", "#lookup", "#lookup", "#lookup"],
        desc: l.trans({
          en: "Read text outside a component, as in a mail or a push message.",
          ko: "메일이나 푸시 메시지처럼 컴포넌트 밖에서 텍스트를 읽습니다.",
        }),
      },
      {
        name: ["makeDictionary", "makeTrans", "registerModelTrans"],
        href: ["#generated", "#generated", "#generated"],
        desc: l.trans({
          en: "What the generated `lib/dict.ts` is made of.",
          ko: "자동 생성되는 `lib/dict.ts`를 이루는 함수입니다.",
        }),
      },
    ];

    const relatedLinks = [
      {
        href: "/conventions/module/dictionary",
        title: l.trans({ en: "The Dictionary File", ko: "dictionary 파일" }),
        desc: l.trans({
          en: "A complete file, the key each stage writes, and the rules for wording.",
          ko: "완성된 파일, 단계마다 생기는 key, 문구 규칙입니다.",
        }),
      },
      {
        href: "/conventions/service/dictionary",
        title: l.trans({ en: "Service Dictionary", ko: "서비스 사전" }),
        desc: l.trans({
          en: "The dictionary of a module with no stored model.",
          ko: "저장하는 모델이 없는 모듈의 사전입니다.",
        }),
      },
      {
        href: "/cheatsheet/observability/error",
        title: l.trans({ en: "Error Handling", ko: "에러 처리" }),
        desc: l.trans({
          en: "Throwing `Err`, showing it, and telling failures apart.",
          ko: "`Err`를 던지고, 보여 주고, 실패를 구분하는 방법입니다.",
        }),
      },
      {
        href: "/references/akanjs/client#usePage-msg-Err",
        title: "usePage / msg / Err",
        desc: l.trans({
          en: "Reading labels on screen with `l()`, and toasts in a store.",
          ko: "화면에서 `l()`로 라벨을 읽고, store에서 toast를 띄웁니다.",
        }),
      },
    ];

    const stageColumns = [
      { key: "model", label: "model" },
      { key: "scalar", label: "scalar" },
      { key: "service", label: "service" },
    ];
    const stageGroups: MatrixGroup[] = [
      {
        label: l.trans({ en: "Labels, in this order", ko: "라벨, 이 순서대로" }),
        rows: [
          {
            name: ".of((t) => …)",
            desc: l.trans({ en: "The name of the module itself.", ko: "모듈 자체의 이름입니다." }),
            marks: { model: true, scalar: true },
          },
          {
            name: ".model<M>((t) => ({ … }))",
            desc: l.trans({ en: "Every field.", ko: "모든 필드입니다." }),
            marks: { model: true, scalar: true },
          },
          {
            name: ".insight<I>((t) => ({ … }))",
            desc: l.trans({ en: "Every insight field.", ko: "모든 insight 필드입니다." }),
            marks: { model: true },
          },
          {
            name: ".query<F>((fn) => ({ … }))",
            desc: l.trans({ en: "Every filter query, with its arguments.", ko: "모든 필터 쿼리와 그 인자입니다." }),
            marks: { model: true },
          },
          {
            name: ".sort<F>((t) => ({ … }))",
            desc: l.trans({ en: "Every sort order.", ko: "모든 정렬 순서입니다." }),
            marks: { model: true },
          },
          {
            name: ".enum<E>(name, (t) => ({ … }))",
            desc: l.trans({
              en: "Every value of one enum. Repeat it per enum.",
              ko: "enum 하나의 모든 값입니다. enum마다 씁니다.",
            }),
            marks: { model: true, scalar: true },
          },
          {
            name: ".slice<S>((fn) => ({ … }))",
            desc: l.trans({ en: "Every named slice.", ko: "이름 있는 모든 slice입니다." }),
            marks: { model: true },
          },
          {
            name: ".endpoint<E>((fn) => ({ … }))",
            desc: l.trans({ en: "Every endpoint of your own.", ko: "직접 만든 모든 엔드포인트입니다." }),
            marks: { model: true, service: true },
          },
        ],
      },
      {
        label: l.trans({ en: "Plain text", ko: "일반 텍스트" }),
        rows: [
          {
            name: ".error({ … })",
            desc: l.trans({
              en: "Messages of the module's `Err` keys.",
              ko: "모듈의 `Err` key가 보여 줄 메시지입니다.",
            }),
            marks: { model: true, scalar: true, service: true },
          },
          {
            name: ".translate({ … })",
            desc: l.trans({ en: "Any other phrase of the module.", ko: "모듈의 나머지 문구입니다." }),
            marks: { model: true, scalar: true, service: true },
          },
        ],
      },
    ];

    const labelRows = [
      {
        name: "t([en, ko])",
        desc: l.trans({
          en: "One label, with a text per language in the builder's order.",
          ko: "라벨 하나입니다. 빌더에 적은 언어 순서대로 텍스트를 적습니다.",
        }),
        example: 't(["Title", "제목"])',
      },
      {
        name: ".desc([en, ko])",
        desc: l.trans({
          en: "A longer explanation, read by form tooltips and the agent.",
          ko: "더 긴 설명입니다. 폼의 툴팁과 agent가 읽습니다.",
        }),
      },
      {
        name: "fn([en, ko]).arg((t) => ({ … }))",
        desc: l.trans({
          en: "A label for something called with arguments, each labelled in `arg`.",
          ko: "인자를 받아 호출하는 것의 라벨입니다. 인자는 `arg`에서 하나씩 적습니다.",
        }),
      },
    ];

    const errRows = [
      {
        name: "new Err(key, data?)",
        desc: l.trans({
          en: "Status 400. `data` fills the `{name}` placeholders of the message.",
          ko: "상태 코드는 400입니다. `data`는 메시지의 `{name}` 자리를 채웁니다.",
        }),
        example: 'throw new Err("ticket.error.tooMany", { limit: 5 });',
      },
      {
        name: ["Err.BadRequest", "Err.Unauthorized", "Err.Forbidden", "Err.NotFound", "Err.Conflict"],
        desc: l.trans({
          en: "The same with status 400, 401, 403, 404 or 409.",
          ko: "같은 에러를 상태 코드 400, 401, 403, 404, 409로 만듭니다.",
        }),
        example: 'throw new Err.NotFound("ticket.error.noTicket");',
      },
      {
        name: "Err.is(error, ...keys)",
        desc: l.trans({
          en: "Whether an error carries one of these keys. Use it, not `instanceof`, on what `fetch` threw.",
          ko: "에러의 key가 이 중 하나인지 확인합니다. `fetch`가 던진 에러에는 `instanceof` 대신 쓰세요.",
        }),
        example: 'if (Err.is(error, "ticket.error.tooMany")) setFull(true);',
      },
      {
        name: "Err.fromJSON(payload)",
        desc: l.trans({
          en: "Rebuilds an error from its response body.",
          ko: "응답 본문에서 에러를 다시 만듭니다.",
        }),
      },
      {
        name: ["error", "statusCode", "data"],
        desc: l.trans({
          en: "On the error itself: the key, the HTTP status and the values passed in.",
          ko: "에러에 들어 있는 key, HTTP 상태 코드, 넘긴 값입니다.",
        }),
      },
    ];

    const lookupRows = [
      {
        name: "translate(lang, key, data?)",
        desc: l.trans({
          en: "The text of a key. Falls back to the default language, then to the key itself.",
          ko: "key의 텍스트입니다. 없으면 기본 언어, 그래도 없으면 key를 그대로 돌려줍니다.",
        }),
      },
      {
        name: "new DictionaryLookup(language?)",
        desc: l.trans({
          en: "Reads one language of the whole app, for code in a library that knows no app keys.",
          ko: "앱 전체 사전에서 언어 하나를 읽습니다. 앱의 key를 모르는 라이브러리 코드에 씁니다.",
        }),
      },
      {
        name: [".text(key)", ".language"],
        desc: l.trans({
          en: "Its text, `undefined` when there is none, and the language it settled on.",
          ko: "텍스트와, 실제로 고른 언어입니다. 텍스트가 없으면 `undefined`입니다.",
        }),
      },
      {
        name: ["getDictionary(lang)", "getAllDictionary()"],
        desc: l.trans({
          en: "The whole tree of one language, or of all.",
          ko: "언어 하나, 또는 모든 언어의 사전 전체입니다.",
        }),
      },
    ];

    const generatedRows = [
      {
        name: ["registerModelTrans", "registerScalarTrans", "registerServiceTrans"],
        desc: l.trans({
          en: "Tie one dictionary to its module's name and types.",
          ko: "사전 하나를 모듈의 이름과 타입에 묶습니다.",
        }),
      },
      {
        name: "makeDictionary(...dictionaries)",
        desc: l.trans({
          en: "Merges the app's dictionaries with those of its libraries.",
          ko: "앱의 사전과 라이브러리의 사전을 합칩니다.",
        }),
      },
      {
        name: "makeTrans(dictionary)",
        desc: l.trans({
          en: "Makes `Err`, `msg`, `translate` and the rest, typed with every key.",
          ko: "모든 key로 타입을 갖춘 `Err`, `msg`, `translate` 등을 만듭니다.",
        }),
      },
      {
        name: "dictionary",
        desc: l.trans({
          en: "The framework's own texts: `base`, `agent` and `agentTurn`.",
          ko: "프레임워크가 가진 문구입니다: `base`, `agent`, `agentTurn`.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="akanjs-dictionary" title="akanjs/dictionary">
          <Docs.Title>akanjs/dictionary</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/dictionary` gives every name a user reads its text in each language. A module writes one `*.dictionary.ts` with a builder from this entry; Akan merges them into the app's `lib/dict.ts`, whose helpers accept only keys that exist.",
                ko: "`akanjs/dictionary`는 사용자가 읽는 모든 이름에 언어별 텍스트를 붙입니다. 모듈마다 이 엔트리의 빌더로 `*.dictionary.ts`를 하나 쓰면, Akan이 앱의 `lib/dict.ts`로 합칩니다. 거기서 나오는 헬퍼는 존재하는 key만 받습니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "What It Exports", ko: "내보내는 것" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={exportLabel} items={exportRows} />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      Import <code>Err</code>, <code>msg</code> and <code>translate</code> from your app,
                    </strong>{" "}
                    not from this entry, whose own know only the framework's keys: <code>../dict</code> in server files,{" "}
                    <code>../useClient</code> in a store.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>Err</code>, <code>msg</code>, <code>translate</code>는 앱에서 가져오세요.
                    </strong>{" "}
                    이 엔트리의 것은 프레임워크의 key만 압니다. 서버 파일에서는 <code>../dict</code>, store에서는{" "}
                    <code>../useClient</code>입니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.LinkGrid items={relatedLinks} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="builders" title={l.trans({ en: "Dictionary Builders", ko: "사전 빌더" })}>
          <Docs.Title>{l.trans({ en: "Dictionary Builders", ko: "사전 빌더" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: 'Each takes the languages first, as in `modelDictionary(["en", "ko"])`, and `["en"]` when left out. To extend a library\'s model, pass its dictionary after them. The stages each builder has:',
                ko: '모두 `modelDictionary(["en", "ko"])`처럼 언어를 먼저 받고, 생략하면 `["en"]`입니다. 라이브러리의 모델을 확장할 때는 그 사전을 이어서 넘깁니다. 빌더마다 있는 단계는 다음과 같습니다:',
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Stage", ko: "단계" })}
              columns={stageColumns}
              groups={stageGroups}
              markLabel={l.trans({ en: "available", ko: "있음" })}
              emptyLabel={l.trans({ en: "not available", ko: "없음" })}
            />
            <Docs.SubSubTitle>{l.trans({ en: "Writing A Label", ko: "라벨 쓰기" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Call", ko: "호출" })} items={labelRows} />
            <div>
              {l.trans({
                en: "`.error()` and `.translate()` take plain language tuples, without `t`.",
                ko: "`.error()`와 `.translate()`는 `t` 없이 언어별 텍스트를 그대로 적습니다.",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/_weather/weather.dictionary.ts"
            language="typescript"
            code={`import { serviceDictionary } from "akanjs/dictionary";

import type { WeatherEndpoint } from "./weather.signal";

export const dictionary = serviceDictionary(["en", "ko"])
  .endpoint<WeatherEndpoint>((fn) => ({
    forecast: fn(["Forecast", "예보"])
      .desc(["Reads tomorrow's weather for a city", "도시의 내일 날씨를 읽습니다"])
      .arg((t) => ({
        city: t(["City", "도시"]).desc(["City to look up", "조회할 도시"]),
      })),
  }))
  .error({
    noCity: ["There is no city called {city}.", "{city}라는 도시가 없습니다."],
  })
  .translate({
    refresh: ["Refresh", "새로고침"],
  });`}
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="Err" title="Err">
          <Docs.Title>Err</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Err` carries a key across the wire, and the reader's side translates it. Its keys are those of every `.error()` stage.",
                ko: "`Err`는 key를 담아 전송되고, 읽는 쪽에서 번역합니다. key는 모든 `.error()` 단계에서 옵니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={errRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="msg" title="msg">
          <Docs.Title>msg</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`msg.info`, `success`, `error`, `warning` and `loading` show a toast in the browser: `msg.success(key, { key, duration, data })`. `duration` is in seconds, `data` fills the placeholders, and a toast replaces an earlier one with the same `key`. A call made while the page is still rendering shows nothing and logs a warning, so call it from an action or an event handler.",
                ko: "`msg.info`, `success`, `error`, `warning`, `loading`은 브라우저에서 toast를 띄웁니다: `msg.success(key, { key, duration, data })`. `duration`은 초 단위이고, `data`는 자리표시를 채우며, `key`가 같은 앞선 toast는 새 것으로 바뀝니다. 페이지를 아직 렌더하는 중에 부르면 아무것도 뜨지 않고 경고만 남으니, 액션이나 이벤트 핸들러에서 부르세요.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="lookup" title={l.trans({ en: "Reading Text In Code", ko: "코드에서 텍스트 읽기" })}>
          <Docs.Title>{l.trans({ en: "Reading Text In Code", ko: "코드에서 텍스트 읽기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A component reads text with `l()` from `usePage()`. Elsewhere, where the language comes from a stored user or a request:",
                ko: "컴포넌트는 `usePage()`의 `l()`로 텍스트를 읽습니다. 저장된 사용자나 요청에서 언어를 알아내는 그 밖의 코드에서는 다음을 씁니다:",
              })}
            </div>
            <Docs.IntroTable type={exportLabel} items={lookupRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="generated" title={l.trans({ en: "Used By Generated Code", ko: "자동 생성 코드가 쓰는 것" })}>
          <Docs.Title>{l.trans({ en: "Used By Generated Code", ko: "자동 생성 코드가 쓰는 것" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`lib/dict.ts` calls these; an app does not. They are listed so that the file can be read.",
                ko: "`lib/dict.ts`가 부르며, 앱이 직접 부를 일은 없습니다. 그 파일을 읽을 때 참고하세요.",
              })}
            </div>
            <Docs.IntroTable type={exportLabel} items={generatedRows} />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
