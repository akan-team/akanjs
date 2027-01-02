import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Performance: 큐 | Akan.js" : "Performance: Queueing | Akan.js";
    const description =
      lang === "ko"
        ? "바로 응답하고 느린 부분은 백그라운드 process가 처리합니다. replica 역할까지."
        : "Answer now and leave the slow part to a background process, with replica roles.";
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

    const termRows = [
      {
        name: "process",
        desc: l.trans({
          en: "An internal declared in the signal file. A queued job runs its `exec`.",
          ko: "signal 파일에 선언하는 internal입니다. 큐에 들어간 job이 이것의 `exec`을 실행합니다.",
        }),
      },
      {
        name: "job",
        desc: l.trans({
          en: "One queued run of a process: its arguments plus its retry state.",
          ko: "process를 한 번 실행하도록 큐에 넣은 단위입니다. 인자와 재시도 상태를 담습니다.",
        }),
      },
      {
        name: "replica",
        desc: l.trans({
          en: "One server process of the app. Its role is `federation`, `batch` or `all`.",
          ko: "앱을 실행하는 서버 프로세스 하나입니다. 역할은 `federation`, `batch`, `all` 중 하나입니다.",
        }),
      },
      {
        name: "serverMode",
        desc: l.trans({
          en: "A process option that picks which replica roles run its jobs.",
          ko: "어느 역할의 replica가 job을 실행할지 고르는 process 옵션입니다.",
        }),
      },
    ];

    const jobOptionRows = [
      {
        key: "delay",
        type: "number",
        default: "0",
        desc: l.trans({
          en: "Milliseconds to wait before the first run.",
          ko: "첫 실행까지 기다릴 시간(ms)입니다.",
        }),
      },
      {
        key: "attempts",
        type: "number",
        default: "1",
        desc: l.trans({
          en: "How many times the job may run in total, counting the first try.",
          ko: "첫 시도를 포함해 job이 실행될 수 있는 최대 횟수입니다.",
        }),
        example: "await this.reportSignal.generateReport(report.id, { attempts: 3, backoff: 10_000 });",
      },
      {
        key: "backoff",
        type: "number | { type?, delay? }",
        desc: l.trans({
          en: "Milliseconds to wait before a retry.",
          ko: "재시도하기 전에 기다릴 시간(ms)입니다.",
        }),
      },
    ];

    const roleColumns = [
      { key: "requests", label: l.trans({ en: "Requests", ko: "요청" }) },
      { key: "anyJob", label: l.trans({ en: "Default job", ko: "기본 job" }), caption: 'serverMode: "all"' },
      { key: "batchJob", label: l.trans({ en: "Batch job", ko: "batch job" }), caption: 'serverMode: "batch"' },
    ];

    const roleGroups = [
      {
        label: "`AKAN_REPLICA=<federation>,<batch>,<all>`",
        rows: [
          {
            name: "federation",
            desc: l.trans({
              en: "Answers user requests.",
              ko: "사용자 요청을 받습니다.",
            }),
            marks: { requests: true, anyJob: true },
          },
          {
            name: "batch",
            desc: l.trans({
              en: "Never listens for requests. Runs background work only.",
              ko: "요청을 받지 않고 백그라운드 작업만 합니다.",
            }),
            marks: { anyJob: true, batchJob: true },
          },
          {
            name: "all",
            desc: l.trans({
              en: "Does both. The default `0,0,1` is one of these.",
              ko: "둘 다 합니다. 기본값 `0,0,1`이 이 replica 하나입니다.",
            }),
            marks: { requests: true, anyJob: true, batchJob: true },
          },
        ],
      },
    ];

    const statusRows = [
      {
        status: "waiting",
        setBy: "queueGenerateReport",
        meaning: l.trans({
          en: "The job is in the queue, waiting for its turn.",
          ko: "job이 큐에서 차례를 기다립니다.",
        }),
      },
      {
        status: "running",
        setBy: "generateReport",
        meaning: l.trans({
          en: "The process is working. Update `progress` along the way.",
          ko: "process가 작업 중입니다. 도중에 `progress`를 갱신합니다.",
        }),
      },
      {
        status: "done",
        setBy: "generateReport",
        meaning: l.trans({
          en: "The result, here `file`, is ready.",
          ko: "결과(여기서는 `file`)가 준비됐습니다.",
        }),
      },
      {
        status: "failed",
        setBy: "generateReport",
        meaning: l.trans({
          en: "The work failed. The reason goes into `errMsg`.",
          ko: "작업이 실패했습니다. 원인은 `errMsg`에 남깁니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Queueing", ko: "큐 작업" })}>
          <Docs.Title>{l.trans({ en: "Queueing", ko: "큐 작업" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Some work is too slow to finish inside a request. Put it in a queue and answer right away; a background process picks it up and does the heavy part.",
                ko: "요청 안에서 끝내기엔 너무 오래 걸리는 일이 있습니다. 이런 일은 큐에 넣고 바로 응답합니다. 무거운 부분은 백그라운드 process가 이어받아 처리합니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    <strong>Good for</strong> backups, exports, report generation, imports, and long AI jobs.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>이럴 때 씁니다.</strong> 백업, 내보내기, 리포트 생성, 가져오기, 오래 걸리는 AI 작업.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words used on this page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
            <Docs.SubSubTitle>{l.trans({ en: "The three steps", ko: "세 단계" })}</Docs.SubSubTitle>
            <ol className="my-4 list-decimal space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The endpoint records the intent.</strong> It saves <code>waiting</code>, queues the job
                      and returns.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>엔드포인트가 사용자의 의도를 기록합니다.</strong> 상태를 <code>waiting</code>으로 저장하고
                      job을 큐에 넣은 뒤 바로 돌아옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The queue holds the job</strong> until a replica that runs this process takes it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>큐가 job을 보관합니다.</strong> 이 process를 실행하는 replica가 가져갈 때까지입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The process does the slow work</strong> outside the request path, writing status and
                      progress into the document.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>process가 느린 작업을 합니다.</strong> 요청 경로 밖에서 실행하며, 상태와 진행률을 문서에
                      기록합니다.
                    </span>
                  ),
                })}
              </li>
            </ol>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="endpoint" title={l.trans({ en: "Queue From Endpoint", ko: "엔드포인트에서 큐에 넣기" })}>
          <Docs.Title>{l.trans({ en: "Queue From Endpoint", ko: "엔드포인트에서 큐에 넣기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Keep the endpoint short. It sets the status to <code>waiting</code>, asks the process to run later,
                    and returns.
                  </span>
                ),
                ko: (
                  <span>
                    엔드포인트는 짧게 둡니다. 상태를 <code>waiting</code>으로 바꾸고, process에게 나중에 실행해 달라고
                    요청한 뒤 돌아옵니다.
                  </span>
                ),
              })}
            </div>
            <div>
              {l.trans({
                en: "The endpoint only hands the call to the service:",
                ko: "엔드포인트는 호출을 service에 넘기기만 합니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/report/report.signal.ts"
            code={`export class ReportEndpoint extends endpoint(srv.report, ({ mutation }) => ({
  queueGenerateReport: mutation(cnst.Report, { guards: [Every] })
    .param("reportId", ID)
    .exec(async function (reportId) {
      return await this.reportService.queueGenerateReport(reportId);
    }),
})) {}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "The service saves the status, then queues the job:",
                ko: "service가 상태를 저장한 다음 job을 큐에 넣습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/report/report.service.ts"
            code={`export class ReportService extends serve(db.report, ({ signal, plug }) => ({
  reportSignal: signal<sig.Report>(),
  reportWriter: plug(ReportWriter),
})) {
  async queueGenerateReport(reportId: string) {
    const report = await this.reportModel.getReport(reportId);
    await report.set({ status: "waiting" }).save();
    await this.reportSignal.generateReport(report.id);
    return report;
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>this.reportSignal.generateReport()</code> queues, it does not run.
                      </strong>{" "}
                      It returns once the job is stored, and its arguments follow the process's <code>.msg()</code>{" "}
                      order.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>this.reportSignal.generateReport()</code>는 실행이 아니라 등록입니다.
                      </strong>{" "}
                      job이 저장되면 바로 돌아오고, 인자는 process의 <code>.msg()</code> 순서를 따릅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Pass ids, not secrets.</strong> The arguments are stored with the job until it has run,
                      and for a week if it failed. Keep a password or a key in its own place and read it in the process.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>비밀 값 대신 id를 넘깁니다.</strong> 인자는 실행이 끝날 때까지, 실패한 job이면 일주일 동안
                      job과 함께 저장됩니다. 비밀번호나 키는 원래 두는 곳에 두고 process에서 읽습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Inject it with <code>signal&lt;sig.Report&gt;()</code>.
                      </strong>{" "}
                      The field must be named <code>&lt;refName&gt;Signal</code>, here <code>reportSignal</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>signal&lt;sig.Report&gt;()</code>로 주입합니다.
                      </strong>{" "}
                      필드 이름은 <code>&lt;refName&gt;Signal</code>, 여기서는 <code>reportSignal</code>이어야 합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Save the status first, then queue.</strong> A job can start at once, and a late{" "}
                      <code>waiting</code> would overwrite its <code>running</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>상태를 먼저 저장하고 큐에 넣습니다.</strong> job은 곧바로 시작될 수 있어서, 늦게 쓴{" "}
                      <code>waiting</code>이 process가 쓴 <code>running</code>을 덮어쓸 수 있습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "Job options", ko: "job 옵션" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Pass job options as the last argument of the queueing call:",
                ko: "등록 호출의 마지막 인자로 job 옵션을 넘깁니다:",
              })}
            </div>
            <Docs.OptionTable items={jobOptionRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="process" title={l.trans({ en: "Run In Process", ko: "process에서 실행" })}>
          <Docs.Title>{l.trans({ en: "Run In Process", ko: "process에서 실행" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The internal process owns the slow work. It updates progress, uploads files, and marks the job{" "}
                    <code>done</code> or <code>failed</code>.
                  </span>
                ),
                ko: (
                  <span>
                    느린 작업은 internal process가 맡습니다. 진행률을 갱신하고, 파일을 업로드하고, job을{" "}
                    <code>done</code> 또는 <code>failed</code>로 표시합니다.
                  </span>
                ),
              })}
            </div>
            <div>
              {l.trans({
                en: "Declare the process in the signal file's Internal class:",
                ko: "process는 signal 파일의 Internal 클래스에 선언합니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/report/report.signal.ts"
            code={`export class ReportInternal extends internal(srv.report, ({ process }) => ({
  generateReport: process(Boolean)
    .msg("reportId", ID)
    .exec(async function (reportId) {
      await this.reportService.generateReport(reportId);
      return true;
    }),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>.msg()</code> declares what the job carries.
                      </strong>{" "}
                      The values passed when queueing arrive in the same order, restored to the declared type.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>.msg()</code>가 job에 실을 인자를 정합니다.
                      </strong>{" "}
                      등록할 때 넘긴 값이 선언한 타입으로 복원되어 같은 순서로 들어옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The job itself comes last:</strong>{" "}
                      <code>exec(async function (reportId, job) {"{…}"})</code>. It carries <code>job.id</code> and{" "}
                      <code>job.attemptsMade</code>, the number of this run: <code>1</code> on the first.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>job 자체는 마지막 인자로 옵니다.</strong>{" "}
                      <code>exec(async function (reportId, job) {"{…}"})</code>처럼 받고, <code>job.id</code>와 몇 번째
                      실행인지 알려 주는 <code>job.attemptsMade</code>(첫 실행이 <code>1</code>)를 담고 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>process(Boolean)</code> types the return value of <code>exec</code>,
                      </strong>{" "}
                      here <code>true</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>process(Boolean)</code>가 <code>exec</code>의 반환 타입을 정합니다.
                      </strong>{" "}
                      여기서는 <code>true</code>를 돌려줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A server runs one job of a name at a time.</strong>{" "}
                      <code>process(Boolean, {"{ concurrency: 5 }"})</code> runs five at once on each server, for jobs
                      that mostly wait. Only at <code>1</code>, on one server, do they run in order.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>서버 하나는 같은 이름의 job을 한 번에 하나씩 실행합니다.</strong> 주로 기다리는 job이라면{" "}
                      <code>process(Boolean, {"{ concurrency: 5 }"})</code>로 서버마다 다섯 개씩 실행하세요. 순서는 서버
                      하나에서 <code>1</code>로 돌 때만 지켜집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Give the work a deadline.</strong> A worker runs one job of a name at a time, so one that
                      hangs holds up the rest. <code>{"process(Boolean, { timeout: 600_000 })"}</code> fails it after
                      ten minutes. The handler is not stopped, so a retry can run beside it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>작업에 제한 시간을 둡니다.</strong> worker는 같은 이름의 job을 한 번에 하나씩 실행하므로,
                      멈춘 job 하나가 뒤의 job을 모두 막습니다. <code>{"process(Boolean, { timeout: 600_000 })"}</code>
                      이면 10분 뒤 실패로 처리합니다. handler는 멈추지 않으므로 재시도와 겹쳐 돌 수 있습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <div>
              {l.trans({
                en: "The work itself lives in a service method:",
                ko: "실제 작업은 service 메서드에 둡니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/report/report.service.ts"
            code={`async generateReport(reportId: string) {
  const report = await this.reportModel.getReport(reportId);
  await report.set({ status: "running", progress: 10 }).save();
  try {
    const file = await this.reportWriter.makePdf(report);
    await report.set({ status: "done", progress: 100, file }).save();
  } catch (err) {
    await report.set({ status: "failed", errMsg: String(err) }).save();
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Save at every step.</strong> <code>running</code>, then <code>done</code> or{" "}
                      <code>failed</code>, with <code>progress</code> in between.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>단계마다 저장합니다.</strong> <code>running</code>을 거쳐 <code>done</code> 또는{" "}
                      <code>failed</code>로 끝나고, 그 사이에 <code>progress</code>를 갱신합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A killed process spends the attempt.</strong> So does one that hangs or cannot reach Redis
                      for 30 seconds, though that run may still finish. With none left the job fails and goes to{" "}
                      <code>onFailed</code>, so give it <code>attempts: 2</code> if it may run again.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>프로세스가 강제로 죽어도 한 번 실행한 것으로 셉니다.</strong> 30초 동안 멈춰 있거나
                      Redis에 닿지 못해도 마찬가지이며, 이때는 하던 실행이 나중에 끝날 수도 있습니다. 남은 횟수가 없으면
                      job은 실패하고 <code>onFailed</code>로 넘어갑니다. 다시 실행해도 되는 job에는{" "}
                      <code>attempts: 2</code>를 주세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A deploy waits for the running job</strong> for up to 15 seconds. A longer one starts over
                      on the next server without spending an attempt, so make long work safe to start twice.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>배포는 실행 중인 job을 최대 15초 기다립니다.</strong> 더 오래 걸리는 job은 횟수를 쓰지
                      않고 다음 서버에서 처음부터 다시 시작하므로, 오래 걸리는 작업은 두 번 시작해도 안전하게 만드세요.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Only a throw retries.</strong> Failed work runs again only when <code>exec</code> throws and{" "}
                    <code>attempts</code> remain. This example catches and records <code>failed</code>, so it runs once.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>에러를 던져야 재시도됩니다.</strong> <code>exec</code>이 에러를 던지고 <code>attempts</code>
                    가 남아 있을 때만 job이 다시 실행됩니다. 이 예제는 catch해서 <code>failed</code>로 기록하므로 한
                    번에 끝납니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="replica" title={l.trans({ en: "Replica Roles", ko: "replica 역할" })}>
          <Docs.Title>{l.trans({ en: "Replica Roles", ko: "replica 역할" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Akan runs replicas with roles: <code>federation</code> answers users, and <code>batch</code> takes
                    background work. Splitting them keeps slow jobs from exhausting the request servers.
                  </span>
                ),
                ko: (
                  <span>
                    Akan은 역할이 있는 replica를 실행합니다. <code>federation</code>은 사용자 요청을 받고,{" "}
                    <code>batch</code>는 백그라운드 작업을 맡습니다. 둘을 나누면 느린 job이 요청 서버의 자원을 다 쓰지
                    못합니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Role", ko: "역할" })}
              columns={roleColumns}
              groups={roleGroups}
              markLabel={l.trans({ en: "runs", ko: "실행함" })}
              emptyLabel={l.trans({ en: "does not run", ko: "실행 안 함" })}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    To move the report job off the request servers, declare <code>serverMode</code> on the process:
                  </span>
                ),
                ko: (
                  <span>
                    리포트 job을 요청 서버에서 빼려면 process에 <code>serverMode</code>를 선언합니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/report/report.signal.ts"
            code={`generateReport: process(Boolean, { serverMode: "batch" })
  .msg("reportId", ID)
  .exec(async function (reportId) {
    await this.reportService.generateReport(reportId);
    return true;
  }),`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Then start a batch replica.</strong> <code>AKAN_REPLICA=2,1,0</code> is two federation
                      replicas and one batch replica.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>그다음 batch replica를 띄웁니다.</strong> <code>AKAN_REPLICA=2,1,0</code>은 federation
                      replica 2개와 batch replica 1개입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Something must run it.</strong> With <code>serverMode: "batch"</code> and neither a batch
                      nor an all replica, as in <code>2,0,0</code>, jobs pile up unrun.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실행할 replica가 있어야 합니다.</strong> <code>serverMode: "batch"</code>인데{" "}
                      <code>2,0,0</code>처럼 batch도 all도 없으면 job이 실행되지 않고 쌓입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A batch replica alone does not move the work.</strong> A process without{" "}
                    <code>serverMode</code> runs on every role, federation included.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>batch replica를 띄우는 것만으로는 작업이 옮겨 가지 않습니다.</strong>{" "}
                    <code>serverMode</code>를 선언하지 않은 process는 federation을 포함한 모든 역할에서 실행됩니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
          <Docs.Flow
            title={l.trans({ en: "Request side: federation replica", ko: "요청 쪽: federation replica" })}
            nodes={{
              user: { label: l.trans({ en: "User Request", ko: "사용자 요청" }) },
              federation: {
                label: l.trans({ en: "Federation Replica", ko: "federation replica" }),
                lines: [l.trans({ en: "endpoint", ko: "엔드포인트" })],
              },
              queue: { label: l.trans({ en: "Queue Job", ko: "job을 큐에 넣기" }) },
            }}
            edges={[
              ["user", "federation"],
              ["federation", "queue"],
            ]}
          />
          <Docs.Flow
            title={l.trans({ en: "Background side: batch replica", ko: "백그라운드 쪽: batch replica" })}
            nodes={{
              batch: {
                label: l.trans({ en: "Batch Replica", ko: "batch replica" }),
                lines: ["process"],
              },
              work: { label: l.trans({ en: "Run Heavy Work", ko: "무거운 작업 실행" }) },
              status: { label: l.trans({ en: "Update Job Status", ko: "job 상태 갱신" }) },
              userView: { label: l.trans({ en: "User Sees Progress", ko: "사용자가 진행 상황 확인" }) },
            }}
            edges={[
              ["batch", "work"],
              ["work", "status"],
              ["status", "userView"],
            ]}
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="failed" title={l.trans({ en: "Failed Jobs", ko: "실패한 job" })}>
          <Docs.Title>{l.trans({ en: "Failed Jobs", ko: "실패한 job" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A job that used up its attempts stays for a week. Look at it in the server's container, and run it again once the cause is mended:",
                ko: "실행 횟수를 다 쓴 job은 일주일 동안 남습니다. 서버 컨테이너 안에서 살펴보고, 원인을 고친 뒤 다시 실행하세요:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            code={`bun main.js ops jobs list
bun main.js ops jobs list generateReport
bun main.js ops jobs rerun generateReport <id>
bun main.js ops jobs drop generateReport <id>`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The log tells both.</strong> A job that failed for good is an <code>error</code> with its
                      stack. A run that failed and is tried again is a <code>warn</code>, once a minute for each
                      process.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>로그에는 둘 다 남습니다.</strong> 완전히 실패한 job은 stack과 함께 <code>error</code>로,
                      실패했지만 다시 시도할 실행은 <code>warn</code>으로 process마다 1분에 한 번 남습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Without a name</strong> <code>list</code> counts the jobs of every process. With one it
                      shows the 50 that failed last: id, time, runs and error.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>이름 없이 쓰면</strong> <code>list</code>가 process마다 job 수를 보여 줍니다. 이름을 주면
                      최근에 실패한 50개의 id, 시각, 실행 횟수, 에러를 보여 줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Arguments stay hidden,</strong> as they may be personal. <code>--args</code> shows them,{" "}
                      <code>--limit</code> takes more jobs, and <code>--json</code> prints one line for a script.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>인자는 숨깁니다.</strong> 개인정보일 수 있기 때문입니다. <code>--args</code>를 주면 함께
                      보여 주고, <code>--limit</code>으로 개수를 늘리며, <code>--json</code>은 스크립트용으로 한 줄에
                      출력합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>rerun</code> starts the attempts from zero,
                      </strong>{" "}
                      and both it and <code>drop</code> take several ids.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>rerun</code>은 실행 횟수를 처음부터 다시 셉니다.
                      </strong>{" "}
                      <code>rerun</code>과 <code>drop</code>에는 id를 여러 개 줄 수 있습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="once" title={l.trans({ en: "A Call That Costs Money", ko: "돈이 나가는 호출" })}>
          <Docs.Title>{l.trans({ en: "A Call That Costs Money", ko: "돈이 나가는 호출" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A job runs again after an error, a timeout or a kill, and a card must not be charged again with it. Store the charge before you ask for it, and send its id as the provider's idempotency key:",
                ko: "job은 에러나 timeout이 나거나 강제로 종료되면 다시 실행됩니다. 그때 카드까지 다시 결제되면 안 됩니다. 요청하기 전에 결제 행을 저장하고, 그 id를 결제사의 멱등 키로 보내세요:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/charge/charge.service.ts"
            code={`async collect(invoiceId: string) {
  const charge = await this.begin(invoiceId);
  if (!charge) return;
  const { id, amount } = charge;
  await this.settle(id, await this.paymentApi.charge({ key: id, amount }));
}
async begin(invoiceId: string) {
  return await this.transaction(async () => {
    const invoice = await this.invoiceService.changeInvoice(invoiceId, (invoice) => invoice);
    if (invoice.status !== "open") return null;
    const asked = await this.findAskedOf(invoice.id);
    return asked ?? (await this.createCharge({ invoice: invoice.id, amount: invoice.total, status: "asked" }));
  });
}
async settle(chargeId: string, status: "paid" | "refused") {
  await this.transaction(async () => {
    if (!(await this.chargeModel.settle(chargeId, status))) return;
    const { invoice } = await this.getCharge(chargeId);
    if (status === "paid") await this.invoiceService.markPaid(invoice);
  });
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A timeout is no refusal.</strong> The card may have been charged. Leave the row at{" "}
                      <code>asked</code> and throw: the next run sends the same key, and the provider answers with what
                      it did.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>timeout은 거절이 아닙니다.</strong> 이미 결제됐을 수 있습니다. 행을 <code>asked</code>로
                      둔 채 에러를 던지세요. 다음 실행이 같은 키를 보내면 결제사는 처음에 한 일을 답합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Same key, same body.</strong> Providers refuse a key that comes back with another amount
                      or card. Only a refused charge is followed by a new row, with a new id.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>키가 같으면 내용도 같아야 합니다.</strong> 금액이나 카드가 달라진 채 같은 키가 오면
                      결제사는 거절합니다. 새 행과 새 id는 앞의 결제가 거절된 뒤에만 만듭니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Call outside the transaction.</strong> Inside, a failed call takes the stored row back
                      with it, and the invoice is held for as long as the provider takes.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>호출은 트랜잭션 밖에서 합니다.</strong> 안에서 하면 호출이 실패할 때 저장한 행도 함께
                      사라지고, 결제사가 답할 때까지 청구서를 잡고 있게 됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The answer and the webhook bring the same news.</strong> <code>settle</code> of the model
                      is one write, <code>{'updateOne({ id, status: "asked" }, { status })'}</code>, so the second to
                      come changes nothing.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>응답과 webhook은 같은 소식입니다.</strong> model의 <code>settle</code>은 쓰기 하나,{" "}
                      <code>{'updateOne({ id, status: "asked" }, { status })'}</code>입니다. 나중에 온 쪽은 아무것도
                      바꾸지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Let a <code>cron</code> ask again
                      </strong>{" "}
                      for what has been <code>asked</code> for ten minutes: its job used up its attempts.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>cron</code>이 다시 묻게 합니다.
                      </strong>{" "}
                      10분이 넘도록 <code>asked</code>인 행은 job이 실행 횟수를 다 쓴 것입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A mail needs a mark too.</strong> What <code>afterCommit</code> starts is lost if the
                      server stops right then. Keep a <code>mailedAt</code> on the invoice, and let a <code>cron</code>{" "}
                      send those without one.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>메일에도 표시가 필요합니다.</strong> 바로 그때 서버가 멈추면 <code>afterCommit</code>이
                      시작한 일은 사라집니다. 청구서에 <code>mailedAt</code>을 두고, 비어 있는 것은 <code>cron</code>이
                      보내게 하세요.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="thousands" title={l.trans({ en: "Tell Thousands", ko: "수천 명에게 알리기" })}>
          <Docs.Title>{l.trans({ en: "Tell Thousands", ko: "수천 명에게 알리기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Somebody with 5,000 followers writes a post. One job tells 500 of them and queues the next, so no
                    run is long, and one that dies starts over with its own 500:
                  </span>
                ),
                ko: (
                  <span>
                    팔로워가 5,000명인 사람이 글을 씁니다. job 하나가 500명에게 알리고 다음 job을 넣습니다. 그래서 한
                    번의 실행이 길지 않고, 중간에 죽은 job은 자기 몫 500명만 다시 합니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/notice/notice.service.ts"
            code={`async announce(postId: string, afterId: string | null) {
  const post = await this.postService.loadPost(postId);
  if (!post) return;
  const follows = await this.followService.listAfter(post.author, afterId, 500);
  const last = follows.at(-1);
  if (!last) return;
  const userIds = follows.map(({ follower }) => follower);
  const told = new Set((await this.listOfPost(postId, userIds)).map(({ user }) => user));
  await this.createNoticeMany(
    userIds.filter((userId) => !told.has(userId)).map((user) => ({ user, post: postId })),
  );
  await this.noticeSignal.announce(postId, last.id, { attempts: 5, backoff: 1000 });
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Go on by id, not by page.</strong> <code>listAfter</code> reads the follows with a greater{" "}
                      <code>id</code>, sorted by it. With <code>skip</code>, one person who unfollows meanwhile would
                      have another left out.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>페이지가 아니라 id로 이어 갑니다.</strong> <code>listAfter</code>는 <code>id</code>가 더
                      큰 팔로우를 <code>id</code> 순서로 읽습니다. <code>skip</code>으로 읽으면 그사이 한 명이 팔로우를
                      끊을 때 다른 한 명이 빠집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Ask who was told.</strong> A batch that failed half way runs again. A <code>unique</code>{" "}
                      index on <code>user</code> and <code>post</code> refuses what two runs would save at once.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>이미 알린 사람을 먼저 찾습니다.</strong> 중간에 실패한 묶음은 다시 실행됩니다.{" "}
                      <code>user</code>와 <code>post</code>의 <code>unique</code> 인덱스는 두 실행이 동시에 저장하는
                      것을 막습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A batch that fails for good ends the row,</strong> as it is the last thing it does to
                      queue the next. <code>rerun</code> above goes on from there.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>끝내 실패한 묶음에서 줄이 멈춥니다.</strong> 다음 job은 맨 마지막에 넣기 때문입니다. 위의{" "}
                      <code>rerun</code>이 거기서부터 이어 갑니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>What can fail for one person alone</strong> gets a job for each: a push or a mail to a bad
                      address would hold up the other 499.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>한 사람만 실패할 수 있는 일은</strong> 사람마다 job 하나로 나눕니다. 잘못된 주소로 가는
                      푸시나 메일 한 통이 나머지 499명을 막지 않게 합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="tips" title={l.trans({ en: "Tips", ko: "꿀팁" })}>
          <Docs.Title>{l.trans({ en: "Tips", ko: "꿀팁" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Always store the job status. These four are enough for the screen to know what to show:",
                ko: "job 상태는 항상 저장합니다. 이 네 가지면 화면이 무엇을 보여 줄지 정할 수 있습니다:",
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "status", label: l.trans({ en: "Status", ko: "상태" }), code: true },
                { key: "setBy", label: l.trans({ en: "Written by", ko: "쓰는 곳" }), code: true },
                { key: "meaning", label: l.trans({ en: "Meaning", ko: "뜻" }) },
              ]}
              rows={statusRows}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Make jobs idempotent.</strong> Retrying the same job must not corrupt data.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>job은 멱등(idempotent)하게 만듭니다.</strong> 같은 job을 다시 실행해도 데이터가 깨지면 안
                      됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One job per row.</strong> For a night with many rows, let the <code>cron</code> queue an
                      id each. One bad row then fails alone, and a deploy in between loses nothing.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>행마다 job 하나.</strong> 밤마다 많은 행을 처리한다면 <code>cron</code>이 id를 하나씩 큐에
                      넣게 하세요. 잘못된 행 하나는 혼자 실패하고, 중간에 배포해도 잃는 것이 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Save progress when the user needs feedback.</strong> A <code>progress</code> field is
                      enough.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>사용자에게 진행 상황을 보여 줘야 하면 진행률을 저장합니다.</strong> <code>progress</code>{" "}
                      필드 하나면 충분합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Return quickly from the endpoint.</strong> Do the slow work in the process.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>엔드포인트는 빨리 반환합니다.</strong> 느린 작업은 process에서 합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.LinkGrid
              items={[
                {
                  href: "/conventions/module/signal#internal-signal",
                  title: l.trans({ en: "Internal Signals", ko: "internal signal" }),
                  desc: l.trans({
                    en: "Every internal type, and the `serverMode` / `operationMode` options.",
                    ko: "internal의 모든 종류와 `serverMode` / `operationMode` 옵션.",
                  }),
                },
                {
                  href: "/cheatsheet/dev/docker#replica",
                  title: l.trans({ en: "Scale With AKAN_REPLICA", ko: "AKAN_REPLICA로 확장" }),
                  desc: l.trans({
                    en: "The three slots of `AKAN_REPLICA` and how a container runs them.",
                    ko: "`AKAN_REPLICA`의 세 자리와 컨테이너가 그것을 실행하는 방식.",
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
