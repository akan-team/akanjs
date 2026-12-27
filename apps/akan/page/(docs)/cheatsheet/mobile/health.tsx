import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, ExternalLink, NativeMore } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 건강 데이터 | Akan.js" : "Native: Health Data | Akan.js";
    const description =
      lang === "ko"
        ? "iPhone과 Android에서 걸음 수, 심박수, 체중, 수면, 운동을 읽고 쓰는 방법과 스토어가 요구하는 것."
        : "Read and write steps, heart rate, weight, sleep and workouts on iPhone and Android, and what the stores ask.";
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

    const typeRows = [
      { type: "steps", day: "`steps`", sample: "`steps`" },
      { type: "heartRate", day: "`averageBpm`, `minBpm`, `maxBpm`", sample: "`bpm`" },
      { type: "weight", day: "`averageKg`, `minKg`, `maxKg`", sample: "`kg`" },
      { type: "sleep", day: "–", sample: "`stage`" },
      { type: "workouts", day: "–", sample: "`activity`, `meters`" },
    ];

    const readNotes = [
      {
        lead: l.trans({ en: "A refusal looks like no data.", ko: "거절해도 데이터가 없는 것처럼 보입니다." }),
        text: l.trans({
          en: "iOS hides it from the app, so the call answers the same on Android. For an empty list, say where the person can check: the Health app, or Health Connect in the settings.",
          ko: "iOS는 거절을 앱에 알리지 않고, Android에서도 똑같이 답합니다. 목록이 비면 건강 앱이나 설정의 Health Connect에서 확인하도록 안내하세요.",
        }),
      },
      {
        lead: l.trans({
          en: "A day is cut at midnight where the phone is now.",
          ko: "하루는 지금 폰이 있는 곳의 자정을 기준으로 나눕니다.",
        }),
        text: l.trans({
          en: "After a flight the days before it are cut anew too, and their numbers can change. Store a day with the time you read it, and read the last days again.",
          ko: "비행기로 이동하면 그 전의 날도 새 시간대로 다시 나뉘어 값이 달라질 수 있습니다. 저장할 때는 읽은 시각을 함께 두고, 최근 며칠은 다시 읽으세요.",
        }),
      },
      {
        lead: l.trans({
          en: "Take a day's steps from `readDaily`.",
          ko: "하루 걸음 수는 `readDaily`로 읽습니다.",
        }),
        text: l.trans({
          en: "It counts the steps of a phone and a watch once. `readSamples` gives both.",
          ko: "폰과 시계가 같이 센 걸음을 한 번만 셉니다. `readSamples`는 둘 다 돌려줍니다.",
        }),
      },
      {
        lead: l.trans({ en: "Android gives less of the past.", ko: "Android는 지난 기록을 덜 보여 줍니다." }),
        text: l.trans({
          en: "What other apps recorded begins 30 days before the person first allowed yours. Reading works while the app is on the screen. In the background it fails with `NOT_ALLOWED`.",
          ko: "다른 앱의 기록은 처음 허락한 날의 30일 전부터 보입니다. 읽기는 앱이 화면에 있을 때만 되고, 백그라운드에서는 `NOT_ALLOWED`로 실패합니다.",
        }),
      },
    ];

    const storeRows = [
      {
        store: "App Store",
        asks: l.trans({
          en: "A privacy policy, in the app and in App Store Connect, that names the health data you take",
          ko: "어떤 건강 데이터를 가져가는지 밝힌 개인정보 처리방침. 앱과 App Store Connect 양쪽에 둡니다",
        }),
        refuses: l.trans({
          en: "Use for advertising or data mining, invented records, health data in iCloud",
          ko: "광고나 데이터 마이닝에 쓰는 것, 지어낸 기록, iCloud에 저장하는 것",
        }),
      },
      {
        store: "Google Play",
        asks: l.trans({
          en: "The Health apps declaration in the Play Console, with a reason for each type, and a privacy policy",
          ko: "종류마다 필요한 이유를 적은 Play Console의 건강 앱 선언과 개인정보 처리방침",
        }),
        refuses: l.trans({
          en: "Use for advertising, and types the app does not need",
          ko: "광고에 쓰는 것, 앱에 필요 없는 종류를 요청하는 것",
        }),
      },
    ];

    const storeLinks = [
      {
        href: "https://developer.apple.com/app-store/review/guidelines/#health-and-health-research",
        label: l.trans({ en: "Apple: App Review Guidelines, 5.1.3", ko: "Apple: App Review 지침 5.1.3" }),
      },
      {
        href: "https://support.google.com/googleplay/android-developer/answer/14738291",
        label: l.trans({ en: "Google: the Health apps declaration", ko: "Google: 건강 앱 선언" }),
      },
      {
        href: "https://support.google.com/googleplay/android-developer/answer/12991134",
        label: l.trans({ en: "Google: the policy on health permissions", ko: "Google: 건강 권한 정책" }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="read-health-data" title={l.trans({ en: "Read Health Data", ko: "건강 데이터 읽기" })}>
          <Docs.Title>{l.trans({ en: "Read Health Data", ko: "건강 데이터 읽기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The app reads what the phone, a watch or another app recorded: from Health on an iPhone, from Health
                    Connect on Android 14 and newer. Name each type it reads and writes, and the page that says what you
                    do with them:
                  </span>
                ),
                ko: (
                  <span>
                    폰이나 시계, 다른 앱이 남긴 기록을 앱에서 읽습니다. iPhone은 건강 앱, Android 14부터는 Health
                    Connect에 있는 기록입니다. 읽고 쓸 종류와, 그 데이터를 어디에 쓰는지 설명하는 페이지를 적습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  health: {
    read: ["steps", "weight"],
    write: ["weight"],
    page: "/privacy",
  },
},`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    Android opens <code>page</code> from its permission screens, so let it open without a sign-in. For
                    an iPhone, tick <strong>HealthKit</strong> on your App ID and make a new provisioning profile. A
                    type you add later needs a store release.
                  </span>
                ),
                ko: (
                  <span>
                    Android는 권한 화면에서 <code>page</code>를 엽니다. 로그인하지 않아도 열리는 페이지로 정하세요.
                    iPhone은 App ID에서 <strong>HealthKit</strong>을 켜고 프로비저닝 프로파일을 새로 만드세요. 나중에
                    종류를 더하면 스토어에 다시 올려야 합니다.
                  </span>
                ),
              })}
              <ExternalLink
                href="https://developer.apple.com/help/account/identifiers/enable-app-capabilities/"
                label={l.trans({ en: "Enable app capabilities", ko: "App ID에서 기능 켜기" })}
              />
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    <strong>Write your own text for the iPhone's question</strong> in <code>ios.infoPlist</code>, under{" "}
                    <code>NSHealthShareUsageDescription</code> for reading and{" "}
                    <code>NSHealthUpdateUsageDescription</code> for writing. Each needs 12 letters or more.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>iPhone이 물을 때 보일 문구를 직접 쓰려면</strong> <code>ios.infoPlist</code>에 적습니다.
                    읽기는 <code>NSHealthShareUsageDescription</code>, 쓰기는{" "}
                    <code>NSHealthUpdateUsageDescription</code>이고, 띄어쓰기를 빼고 12자 이상이어야 합니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useWeekSteps.tsx"
              code={`"use client";
import { dayjs } from "akanjs/base";
import { health } from "akanjs/client/native/health";

export const useWeekSteps = () => ({
  isSupported: () => health.isSupported("readDaily"),
  read: async () => {
    await health.requestAccess();
    const [from, to] = [dayjs().subtract(6, "day"), dayjs()].map((day) => day.format("YYYY-MM-DD"));
    const { days } = await health.readDaily({ type: "steps", from, to });
    return days;
  },
});`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>requestAccess</code> asks once and then returns at once. Call it when the person reaches for
                    the feature. <code>readDaily</code> adds up a day, <code>readSamples</code> gives each record, and
                    the unit is in the name:
                  </span>
                ),
                ko: (
                  <span>
                    <code>requestAccess</code>는 한 번만 묻고 그다음부터는 바로 끝납니다. 사용자가 이 기능을 쓰려고 할
                    때 부르세요. <code>readDaily</code>는 하루치를, <code>readSamples</code>는 기록을 하나씩 줍니다.
                    이름에 단위가 들어 있습니다:
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "type", label: l.trans({ en: "Type", ko: "종류" }), code: true },
                { key: "day", label: l.trans({ en: "A day", ko: "하루" }) },
                { key: "sample", label: l.trans({ en: "A record", ko: "기록 하나" }) },
              ]}
              rows={typeRows}
            />
            <ul className={bulletList}>
              {readNotes.map((note, idx) => (
                <li key={idx}>
                  <strong>
                    <Docs.CodeText>{note.lead}</Docs.CodeText>
                  </strong>{" "}
                  <Docs.CodeText>{note.text}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A preview: no real phone has tried it yet.</strong> It ran on the iPhone simulator and an
                    Android 17 emulator. Try it on both phones, with a watch, before you ship.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>미리 보기입니다. 아직 실제 폰으로는 확인하지 못했습니다.</strong> iPhone 시뮬레이터와
                    Android 17 에뮬레이터에서 확인했습니다. 배포하기 전에 두 폰에서 시계와 함께 써 보세요.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="write-your-own" title={l.trans({ en: "Write Your Own", ko: "앱의 기록 쓰기" })}>
          <Docs.Title>{l.trans({ en: "Write Your Own", ko: "앱의 기록 쓰기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The app can write weight and workouts. Give each record a <code>key</code>, such as its id on your
                    server. Writing the same <code>key</code> again replaces the record, so a failed call can simply be
                    repeated. What your app wrote comes back with <code>own: true</code> and its <code>key</code>. Skip
                    those, or you count your numbers twice:
                  </span>
                ),
                ko: (
                  <span>
                    앱은 체중과 운동을 쓸 수 있습니다. 기록마다 서버의 id 같은 <code>key</code>를 붙입니다. 같은{" "}
                    <code>key</code>로 다시 쓰면 기록이 바뀌므로, 실패한 호출은 그대로 다시 부르면 됩니다. 앱이 쓴
                    기록은 <code>own: true</code>와 <code>key</code>를 달고 돌아옵니다. 같은 값을 두 번 세지 않도록
                    거르세요:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useWeightSync.tsx"
              code={`"use client";
import { health } from "akanjs/client/native/health";

export const useWeightSync = () => ({
  write: async (id: string, kg: number, at: Date) => {
    await health.writeSamples({ type: "weight", samples: [{ key: id, kg, start: at.getTime() }] });
  },
  readOthers: async (since: Date) => {
    const { samples } = await health.readSamples({ type: "weight", from: since.getTime(), to: Date.now() });
    return samples.filter((sample) => !sample.own);
  },
});`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    A write the person did not allow fails with <code>PERMISSION_DENIED</code>. Only running, walking,
                    hiking, cycling and swimming take <code>meters</code>.
                  </span>
                ),
                ko: (
                  <span>
                    허락받지 않은 쓰기는 <code>PERMISSION_DENIED</code>로 실패합니다. <code>meters</code>는 달리기,
                    걷기, 하이킹, 자전거, 수영에만 적을 수 있습니다.
                  </span>
                ),
              })}
            </div>
            <NativeMore to="device#health" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="what-the-stores-ask" title={l.trans({ en: "What The Stores Ask", ko: "스토어의 요구" })}>
          <Docs.Title>{l.trans({ en: "What The Stores Ask", ko: "스토어의 요구" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Both stores allow this only for health and fitness, and look closely. Have this ready before you submit the app:",
                ko: "두 스토어 모두 건강과 운동을 위한 앱에만 허용하고 꼼꼼히 심사합니다. 제출하기 전에 준비하세요:",
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "store", label: l.trans({ en: "Store", ko: "스토어" }) },
                { key: "asks", label: l.trans({ en: "It asks for", ko: "필요한 것" }) },
                { key: "refuses", label: l.trans({ en: "It refuses", ko: "거절하는 것" }) },
              ]}
              rows={storeRows}
            />
            <ul className={bulletList}>
              {storeLinks.map(({ href, label }) => (
                <li key={href}>
                  <Link
                    className="text-primary underline underline-offset-4 hover:no-underline"
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
            <div>
              {l.trans({
                en: (
                  <span>
                    <strong>Keep the numbers out of your own logs.</strong> The framework hands them to the page alone.
                    Send your server only what the feature needs, and delete it when the person asks.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>건강 데이터를 로그에 남기지 마세요.</strong> 프레임워크는 페이지에만 건네줍니다. 서버에는
                    기능에 필요한 값만 보내고, 사용자가 요청하면 지우세요.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
