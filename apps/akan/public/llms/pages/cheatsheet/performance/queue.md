# Queueing

- Source: /cheatsheet/performance/queue
- Mirror: /llms/pages/cheatsheet/performance/queue.md
- Section: cheatsheet
- Category: Performance
- Priority: P2

## Headings

- Queueing (#overview)
- Queue From Endpoint (#endpoint)
- Run In Process (#process)
- Replica Roles (#replica)
- Failed Jobs (#failed)
- Tips (#tips)

## Content

### Queueing

Some work is too slow to finish inside a request. Put it in a queue and answer right away; a background process picks it up and does the heavy part.

**Good for** backups, exports, report generation, imports, and long AI jobs.

Words used on this page

Term

- process: An internal declared in the signal file. A queued job runs its `exec`.

- job: One queued run of a process: its arguments plus its retry state.

- replica: One server process of the app. Its role is `federation`, `batch` or `all`.

- serverMode: A process option that picks which replica roles run its jobs.

The three steps

**The endpoint records the intent.** It saves `waiting`, queues the job and returns.

**The queue holds the job** until a replica that runs this process takes it.

**The process does the slow work** outside the request path, writing status and progress into the document.

### Queue From Endpoint

Keep the endpoint short. It sets the status to `waiting`, asks the process to run later, and returns.

The endpoint only hands the call to the service:

**apps/myapp/lib/report/report.signal.ts**

```ts
export class ReportEndpoint extends endpoint(srv.report, ({ mutation }) => ({
  queueGenerateReport: mutation(cnst.Report, { guards: [Every] })
    .param("reportId", ID)
    .exec(async function (reportId) {
      return await this.reportService.queueGenerateReport(reportId);
    }),
})) {}
```

The service saves the status, then queues the job:

**apps/myapp/lib/report/report.service.ts**

```ts
export class ReportService extends serve(db.report, ({ signal, plug }) => ({
  reportSignal: signal<sig.Report>(),
  reportWriter: plug(ReportWriter),
})) {
  async queueGenerateReport(reportId: string) {
    const report = await this.reportModel.getReport(reportId);
    await report.set({ status: "waiting" }).save();
    await this.reportSignal.generateReport(report.id);
    return report;
  }
}
```

**`this.reportSignal.generateReport()` queues, it does not run.** It returns once the job is stored, and its arguments follow the process's `.msg()` order.

**Inject it with `signal<sig.Report>()`.** The field must be named `<refName>Signal`, here `reportSignal`.

**Save the status first, then queue.** A job can start at once, and a late `waiting` would overwrite its `running`.

Job options

Pass job options as the last argument of the queueing call:

- delay (number, default 0): Milliseconds to wait before the first run.

- attempts (number, default 1): How many times the job may run in total, counting the first try. — Example: `await this.reportSignal.generateReport(report.id, { attempts: 3, backoff: 10_000 });`

- backoff (number | { type?, delay? }): Milliseconds to wait before a retry.

### Run In Process

The internal process owns the slow work. It updates progress, uploads files, and marks the job `done` or `failed`.

Declare the process in the signal file's Internal class:

**apps/myapp/lib/report/report.signal.ts**

```ts
export class ReportInternal extends internal(srv.report, ({ process }) => ({
  generateReport: process(Boolean)
    .msg("reportId", ID)
    .exec(async function (reportId) {
      await this.reportService.generateReport(reportId);
      return true;
    }),
})) {}
```

**`.msg()` declares what the job carries.** The values passed when queueing arrive in the same order, restored to the declared type.

**The job itself comes last:** `exec(async function (reportId, job) {…})`. It carries `job.id` and `job.attemptsMade`, the number of this run: `1` on the first.

**`process(Boolean)` types the return value of `exec`,** here `true`.

**A server runs one job of a name at a time.** `process(Boolean, { concurrency: 5 })` runs five at once on each server, for jobs that mostly wait. Only at `1`, on one server, do they run in order.

**Give the work a deadline.** A worker runs one job of a name at a time, so one that hangs holds up the rest. `process(Boolean, { timeout: 600_000 })` fails it after ten minutes. The handler is not stopped, so a retry can run beside it.

The work itself lives in a service method:

**apps/myapp/lib/report/report.service.ts**

```ts
async generateReport(reportId: string) {
  const report = await this.reportModel.getReport(reportId);
  await report.set({ status: "running", progress: 10 }).save();
  try {
    const file = await this.reportWriter.makePdf(report);
    await report.set({ status: "done", progress: 100, file }).save();
  } catch (err) {
    await report.set({ status: "failed", errMsg: String(err) }).save();
  }
}
```

**Save at every step.** `running`, then `done` or `failed`, with `progress` in between.

**A killed process spends the attempt.** So does one that hangs or cannot reach Redis for 30 seconds, though that run may still finish. With none left the job fails and goes to `onFailed`, so give it `attempts: 2` if it may run again.

**A deploy waits for the running job** for up to 15 seconds. A longer one starts over on the next server without spending an attempt, so make long work safe to start twice.

**Only a throw retries.** Failed work runs again only when `exec` throws and `attempts` remain. This example catches and records `failed`, so it runs once.

### Replica Roles

Akan runs replicas with roles: `federation` answers users, and `batch` takes background work. Splitting them keeps slow jobs from exhausting the request servers.

Role

Requests

Default job — serverMode: "all"

Batch job — serverMode: "batch"

- `AKAN_REPLICA=<federation>,<batch>,<all>`

  - federation: Answers user requests.

  - batch: Never listens for requests. Runs background work only.

  - all: Does both. The default `0,0,1` is one of these.

runs

does not run

To move the report job off the request servers, declare `serverMode` on the process:

**apps/myapp/lib/report/report.signal.ts**

```ts
generateReport: process(Boolean, { serverMode: "batch" })
  .msg("reportId", ID)
  .exec(async function (reportId) {
    await this.reportService.generateReport(reportId);
    return true;
  }),
```

**Then start a batch replica.** `AKAN_REPLICA=2,1,0` is two federation replicas and one batch replica.

**Something must run it.** With `serverMode: "batch"` and neither a batch nor an all replica, as in `2,0,0`, jobs pile up unrun.

**A batch replica alone does not move the work.** A process without `serverMode` runs on every role, federation included.

Request side: federation replica

User Request

Federation Replica

endpoint

Queue Job

Background side: batch replica

Batch Replica

Run Heavy Work

Update Job Status

User Sees Progress

### Failed Jobs

A job that used up its attempts stays for a week. Look at it in the server's container, and run it again once the cause is mended:

**Terminal**

```bash
bun main.js ops jobs list
bun main.js ops jobs list generateReport
bun main.js ops jobs rerun generateReport <id>
bun main.js ops jobs drop generateReport <id>
```

**Without a name** `list` counts the jobs of every process. With one it shows the 50 that failed last: id, time, runs and error.

**Arguments stay hidden,** as they may be personal. `--args` shows them, `--limit` takes more jobs, and `--json` prints one line for a script.

**`rerun` starts the attempts from zero,** and both it and `drop` take several ids.

### Tips

Always store the job status. These four are enough for the screen to know what to show:

Status

Written by

Meaning

- waiting — queueGenerateReport — The job is in the queue, waiting for its turn.

- running — generateReport — The process is working. Update `progress` along the way.

- done — generateReport — The result, here `file`, is ready.

- failed — generateReport — The work failed. The reason goes into `errMsg`.

**Make jobs idempotent.** Retrying the same job must not corrupt data.

**Save progress when the user needs feedback.** A `progress` field is enough.

**Return quickly from the endpoint.** Do the slow work in the process.

Internal Signals

Every internal type, and the `serverMode` / `operationMode` options.

Scale With AKAN_REPLICA

The three slots of `AKAN_REPLICA` and how a container runs them.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

