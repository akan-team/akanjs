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
    const title = lang === "ko" ? "Development: 백업과 복원 | Akan.js" : "Development: Back Up And Restore | Akan.js";
    const description =
      lang === "ko"
        ? "SQLite 앱의 스냅샷과 업로드 파일 사본을 직접 또는 매일 밤 뜨고, 복원하고, 연습으로 확인하는 방법."
        : "Snapshot a SQLite app and its uploads, by hand or every night, restore them, and run the drill that proves it.";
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

    const notes = (items: Note[]) => (
      <ul className="my-4 list-disc space-y-2 pl-5">
        {items.map((item, idx) => (
          <li key={idx}>
            <strong>
              <Docs.CodeText>{item.lead}</Docs.CodeText>
            </strong>{" "}
            <Docs.CodeText>{item.body}</Docs.CodeText>
          </li>
        ))}
      </ul>
    );

    const dataColumns = [
      { key: "data", label: l.trans({ en: "Data", ko: "데이터" }) },
      { key: "where", label: l.trans({ en: "Where", ko: "위치" }), code: true },
      { key: "how", label: l.trans({ en: "How to save it", ko: "저장하는 방법" }) },
    ];
    const dataRows = [
      {
        data: l.trans({ en: "Database", ko: "데이터베이스" }),
        where: "sqlite/<app>-<env>.db",
        how: l.trans({
          en: "`bun main.js ops snapshot`, while the server runs.",
          ko: "서버가 도는 중에 `bun main.js ops snapshot`.",
        }),
      },
      {
        data: l.trans({ en: "Uploads", ko: "업로드 파일" }),
        where: "local/",
        how: l.trans({
          en: "Copy the folder. A snapshot only lists its files. In object storage, use the bucket's own copies.",
          ko: "폴더를 복사합니다. 스냅샷에는 파일 목록만 들어갑니다. 오브젝트 스토리지라면 버킷의 복제 기능을 씁니다.",
        }),
      },
      {
        data: l.trans({ en: "Cache and queue", ko: "캐시와 큐" }),
        where: "sqlite/<app>-<env>_solid.db",
        how: l.trans({
          en: "`--include-solid` keeps sign-ins and waiting jobs. On a new machine without it, everybody signs in again.",
          ko: "`--include-solid`로 로그인과 기다리는 작업을 남깁니다. 없으면 새 기기에서 모두 다시 로그인합니다.",
        }),
      },
      {
        data: l.trans({ en: "Secrets", ko: "비밀 값" }),
        where: "JWT_SECRET, …",
        how: l.trans({
          en: "Your secret store. The backup key goes there too, never beside the backups.",
          ko: "비밀 저장소에 둡니다. 백업 키도 거기에 두고, 백업 옆에는 두지 않습니다.",
        }),
      },
    ];

    const keyNotes: Note[] = [
      {
        lead: l.trans({ en: "Copy the whole public key.", ko: "공개 키는 끝까지 복사하세요." }),
        body: l.trans({
          en: "Today's `age` makes one of about 2,000 characters, older versions one of about 60. A snapshot takes either and refuses one that is cut off.",
          ko: "최근 `age`의 공개 키는 2,000자쯤, 옛 버전은 60자쯤입니다. 스냅샷은 둘 다 받고, 잘린 키는 거절합니다.",
        }),
      },
      {
        lead: l.trans({ en: "The server gets the public half only.", ko: "서버에는 공개 키만 줍니다." }),
        body: l.trans({
          en: "Whoever takes the machine cannot read its backups. Lose `backup-key.txt` and neither can you.",
          ko: "기기를 가져간 사람도 백업을 읽지 못합니다. `backup-key.txt`를 잃으면 여러분도 읽지 못합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Without a key the command refuses.", ko: "키가 없으면 명령이 거절합니다." }),
        body: l.trans({
          en: "`--allow-plaintext` writes an unencrypted copy instead, for a disk that is encrypted itself.",
          ko: "디스크 자체가 암호화되어 있다면 `--allow-plaintext`로 암호화하지 않은 사본을 만듭니다.",
        }),
      },
    ];

    const snapshotNotes: Note[] = [
      {
        lead: l.trans({
          en: "Never copy the `.db` file of a running server.",
          ko: "실행 중인 서버의 `.db` 파일은 복사하지 마세요.",
        }),
        body: l.trans({
          en: "Its newest rows are still in the `-wal` file beside it. A snapshot is one consistent moment, and says `integrity: ok` when it is sound.",
          ko: "가장 최근의 행은 아직 옆의 `-wal` 파일에 있습니다. 스냅샷은 한 시점을 온전히 담으며, 이상이 없으면 `integrity: ok`라고 답합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Database first, uploads second.", ko: "데이터베이스 먼저, 업로드 파일은 그다음." }),
        body: l.trans({
          en: "A file that arrives in between is then one too many. The other way round, a row would name a file you do not have.",
          ko: "그 사이에 올라온 파일은 하나 남을 뿐입니다. 순서를 바꾸면 사본에 없는 파일을 가리키는 행이 생깁니다.",
        }),
      },
      {
        lead: l.trans({ en: "No uploads yet?", ko: "아직 업로드가 없다면" }),
        body: l.trans({
          en: "Then there is no `local/` folder, and `cp` says so. The snapshot is whole without it; leave the `cp` out of the restore too.",
          ko: "`local/` 폴더가 없어서 `cp`가 오류를 냅니다. 스냅샷은 그대로 온전하며, 복원할 때도 `cp`를 뺍니다.",
        }),
      },
      {
        lead: l.trans({ en: "Take it off the machine.", ko: "다른 곳으로 옮기세요." }),
        body: l.trans({
          en: "A snapshot starts out on the disk of the database it copies. Old ones stay there until you delete them.",
          ko: "스냅샷은 원본 데이터베이스와 같은 디스크에 만들어지고, 지울 때까지 그대로 쌓입니다.",
        }),
      },
      {
        lead: l.trans({ en: "`--uploads` names the files.", ko: "`--uploads`는 파일 이름을 남깁니다." }),
        body: l.trans({
          en: "The snapshot then lists every uploaded file with its hash, sealed like the database, and a restore can say which are missing. The first one reads them all, later ones only what is new.",
          ko: "업로드한 파일마다 이름과 해시를 데이터베이스처럼 암호화해 적어 두므로, 복원할 때 빠진 파일을 알 수 있습니다. 처음에는 모든 파일을 읽고, 그 뒤로는 새 파일만 읽습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Run it before you migrate data.", ko: "데이터를 마이그레이션하기 전에 뜨세요." }),
        body: l.trans({
          en: "What you can lose is what was written since the last one. An id is used once, so a second snapshot on one day needs another. In a script, open with `set -e`.",
          ko: "잃을 수 있는 것은 마지막 백업 뒤에 쓴 데이터입니다. id는 한 번만 쓸 수 있으니 같은 날 두 번째 스냅샷에는 다른 id를 주세요. 스크립트로 만든다면 `set -e`로 시작합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Snapshots are for SQLite.",
          ko: "스냅샷은 SQLite용입니다.",
        }),
        body: l.trans({
          en: "They work in the `single` and `multiple` modes. With `multiple`, put the name `docker ps` shows for any one container in place of `myapp`, and stop them all before a restore. A `cluster` app lives in Postgres: use `pg_dump` or your provider's backups.",
          ko: "`single`과 `multiple` 모드에서 됩니다. `multiple`에서는 `myapp` 자리에 `docker ps`가 보여 주는 컨테이너 이름 하나를 쓰고, 복원 전에는 모두 멈춥니다. `cluster` 앱의 데이터는 Postgres에 있으니 `pg_dump`나 제공 업체의 백업을 씁니다.",
        }),
      },
    ];

    const scheduleNotes: Note[] = [
      {
        lead: l.trans({ en: "The uploads are listed, not copied.", ko: "업로드 파일은 목록만 남습니다." }),
        body: l.trans({
          en: "Keep copying `local/` as above, after the backup. The list is made once the database is safe. It reads new files for ten minutes at most and goes on the next night; `AKAN_BACKUP_HASH_MINUTES` sets that, and with `0` it notes their sizes only.",
          ko: "`local/`은 위에서처럼 백업 뒤에 따로 복사하세요. 목록은 데이터베이스를 안전하게 저장한 다음에 만듭니다. 새 파일을 길어야 10분 읽고 나머지는 다음 날 밤에 이어 읽습니다. `AKAN_BACKUP_HASH_MINUTES`로 이 시간을 바꾸며, `0`이면 크기만 적습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Name another disk, or a bucket.", ko: "다른 디스크나 버킷을 고르세요." }),
        body: l.trans({
          en: "Without a target the backups stay beside the database and go when it goes. A folder that is not there is refused, so a disk nobody mounted does not fill the server's own.",
          ko: "대상을 정하지 않으면 백업이 데이터베이스 옆에 놓여 함께 사라집니다. 없는 폴더는 거절하므로, 마운트하지 않은 디스크 대신 서버의 디스크가 차는 일은 없습니다.",
        }),
      },
      {
        lead: l.trans({ en: "The newest seven stay.", ko: "최근 일곱 개가 남습니다." }),
        body: l.trans({
          en: "`AKAN_BACKUP_KEEP` sets another number. An older one goes only after the new one was read back from the target and matched. One that cannot be read stays, and the log names it. `0` removes none, for a key that may not delete.",
          ko: "`AKAN_BACKUP_KEEP`으로 개수를 바꿉니다. 새 백업을 대상에서 다시 읽어 같은지 확인한 뒤에만 오래된 것을 지웁니다. 읽을 수 없는 것은 남겨 두고 로그에 이름을 적습니다. `0`이면 지우지 않으며, 삭제 권한이 없는 키에 맞습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Servers may share a target.", ko: "여러 서버가 대상을 함께 써도 됩니다." }),
        body: l.trans({
          en: "Each has a folder of its own there, such as `myapp-main-1a2b3c4d`, and removes only what it made. The log names the folder at every start. `AKAN_OPS_INSTANCE=seoul` puts a name you know into it.",
          ko: "서버마다 `myapp-main-1a2b3c4d` 같은 자기 폴더를 쓰고, 자기가 만든 것만 지웁니다. 폴더 이름은 시작할 때마다 로그에 나옵니다. `AKAN_OPS_INSTANCE=seoul`을 주면 알아볼 이름이 들어갑니다.",
        }),
      },
      {
        lead: l.trans({ en: "A failure keeps the old ones.", ko: "실패해도 이전 백업은 남습니다." }),
        body: l.trans({
          en: "A full disk, a damaged database or a bucket that refuses is an error in the log, and reaches `option.setErrorReporter` as `internal:akan:backup`. Watch for it: a backup that fails every night looks like none.",
          ko: "디스크가 차거나, 데이터베이스가 손상됐거나, 버킷이 거절하면 로그에 에러가 남고 `option.setErrorReporter`에도 `internal:akan:backup`으로 전해집니다. 꼭 지켜보세요. 매일 밤 실패하는 백업은 없는 것과 같습니다.",
        }),
      },
      {
        lead: l.trans({ en: "One backup, at the server's time.", ko: "서버 시각에 한 번만 뜹니다." }),
        body: l.trans({
          en: "Of several replicas one takes it. The hour is the app's `i18n.timeZone`, or else the server's `TZ`, Korea's in the image. A server that was off at three, or stopped halfway, makes up for it an hour after its start.",
          ko: "레플리카가 여럿이어도 그중 하나만 뜹니다. 시각은 앱의 `i18n.timeZone`을, 없으면 서버의 `TZ`를 따릅니다(이미지에서는 한국 시간). 세 시에 꺼져 있었거나 도중에 멈춘 서버는 시작하고 한 시간 뒤에 채웁니다.",
        }),
      },
    ];

    const restoreNotes: Note[] = [
      {
        lead: l.trans({ en: "Read the line it prints.", ko: "출력된 줄을 확인하세요." }),
        body: l.trans({
          en: "`restored main → …/myapp-main.db (previous kept at …)` says the app's own database was replaced. Without the bracket there was none at that path. That is right in a new folder. Anywhere else the app still has its old data: look for another folder, volume, `AKAN_PUBLIC_ENV` or `AKAN_SQLITE_DIR`.",
          ko: "`restored main → …/myapp-main.db (previous kept at …)`는 앱이 쓰던 데이터베이스를 바꿨다는 뜻입니다. 괄호가 없으면 그 자리에 데이터베이스가 없었던 것입니다. 새 폴더라면 맞지만, 아니라면 앱에는 옛 데이터가 그대로 있으니 폴더, 볼륨, `AKAN_PUBLIC_ENV`, `AKAN_SQLITE_DIR`이 다른지 확인하세요.",
        }),
      },
      {
        lead: l.trans({ en: "Then read what it says of the uploads.", ko: "업로드 파일에 대한 줄도 보세요." }),
        body: l.trans({
          en: "`uploads: 1204 of 1204 are here` is what you want. If not, it names what is missing. A restore compares sizes only. Once you have brought the files, `bun main.js ops uploads <manifest>` reads every one.",
          ko: "`uploads: 1204 of 1204 are here`가 나와야 합니다. 아니면 빠진 파일을 알려 줍니다. 복원은 크기만 비교하니, 파일을 가져온 뒤 `bun main.js ops uploads <manifest>`로 모두 읽어 비교하세요.",
        }),
      },
      {
        lead: l.trans({ en: "Stop the server first.", ko: "서버를 먼저 멈추세요." }),
        body: l.trans({
          en: "The command refuses while an app answers on `PORT`, so give it the `PORT` your server uses. From another container it cannot see the server at all.",
          ko: "`PORT`에서 앱이 응답하면 명령이 거절하므로, 서버가 쓰는 `PORT`를 함께 주세요. 다른 컨테이너에서는 서버가 아예 보이지 않습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Name the mode if the build has several.",
          ko: "빌드에 모드가 여럿이면 모드를 알려 주세요.",
        }),
        body: l.trans({
          en: "Set `AKAN_DATABASE_MODE` to the one your server runs in, with Docker as `-e AKAN_DATABASE_MODE=single`. Without it the command cannot tell whether your data is in SQLite, and refuses.",
          ko: "`AKAN_DATABASE_MODE`에 서버가 쓰는 모드를 넣으세요. Docker에서는 `-e AKAN_DATABASE_MODE=single`입니다. 없으면 데이터가 SQLite에 있는지 알 수 없어 명령이 거절합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A backup of a newer release is refused.",
          ko: "더 새로운 릴리스의 백업은 거절합니다.",
        }),
        body: l.trans({
          en: "Its migrations ran after your release was built, so your pages would show those rows as empty. Restore with the build named in the `from …` line. `--allow-newer` restores it all the same: undo the migrations afterwards with `ops migrate rollback <id>`, newest first.",
          ko: "내 릴리스를 빌드한 뒤에 마이그레이션이 적용된 백업이라, 페이지에서 그 행이 비어 보이게 됩니다. `from …` 줄에 나온 빌드로 복원하세요. `--allow-newer`를 주면 그대로 복원하니, 그 뒤 `ops migrate rollback <id>`로 최신 것부터 되돌립니다.",
        }),
      },
      {
        lead: l.trans({ en: "The old database is kept.", ko: "이전 데이터베이스는 남습니다." }),
        body: l.trans({
          en: "It stays beside the new one as `<db>.pre-restore-<time>`, and the command says how many such copies there are and how large they are. Delete them once you are sure. A restore that was cut short can simply be run again, which also removes the unfinished file it left.",
          ko: "새 파일 옆에 `<db>.pre-restore-<time>`으로 남고, 이렇게 남은 사본이 몇 개이고 얼마나 큰지 명령이 알려 줍니다. 문제가 없으면 지우세요. 중간에 끊긴 복원은 다시 실행하면 되고, 그때 남은 미완성 파일도 지워집니다.",
        }),
      },
      {
        lead: l.trans({ en: "The queue stays as it is.", ko: "큐는 그대로 남습니다." }),
        body: l.trans({
          en: "Without `--include-solid` a restore leaves today's jobs waiting, and one may name a row that is gone.",
          ko: "`--include-solid` 없이 뜬 백업을 복원하면 지금 기다리는 작업이 남고, 그중에는 사라진 행을 가리키는 것이 있을 수 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "The next backups go to a new folder.", ko: "다음 백업은 새 폴더로 갑니다." }),
        body: l.trans({
          en: "The restore names the old one, if this server had any. What is in there may be newer than the data you brought back, so nothing removes it: delete it yourself once you are sure.",
          ko: "이 서버가 뜬 백업이 있었다면 복원이 이전 폴더를 알려 줍니다. 그 안의 백업이 되돌린 데이터보다 새것일 수 있어 아무도 지우지 않습니다. 필요 없다고 확인한 뒤 직접 지우세요.",
        }),
      },
      {
        lead: l.trans({ en: "`ops restore: …` is a refusal.", ko: "`ops restore: …`는 거절했다는 뜻입니다." }),
        body: l.trans({
          en: "Every file is checked before the database is replaced, so the app keeps what it had. On a full disk the line says how much room it needs. `EACCES` from the container means uid 1000 may not read the backup or the key: `sudo chown -R 1000 backup backup-key.txt`.",
          ko: "데이터베이스를 바꾸기 전에 모든 파일을 확인하므로 앱의 데이터는 그대로입니다. 디스크가 차면 얼마나 필요한지 그 줄에 나옵니다. 컨테이너에서 `EACCES`가 나오면 uid 1000이 백업이나 키를 읽지 못하는 것이니 `sudo chown -R 1000 backup backup-key.txt`를 실행하세요.",
        }),
      },
    ];

    const drillNotes: Note[] = [
      {
        lead: l.trans({ en: "Look at something real.", ko: "실제 데이터를 확인하세요." }),
        body: l.trans({
          en: "Open `http://localhost:8383` in Chrome, which keeps the session cookie on plain `localhost`. Sign in with an account you know and look at an uploaded file: that proves the rows, the files and the key at once.",
          ko: "HTTP인 `localhost`에서도 세션 쿠키를 지키는 Chrome으로 `http://localhost:8383`을 엽니다. 아는 계정으로 로그인해 업로드한 파일을 보면 행과 파일, 키를 한꺼번에 확인합니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A copy does what the original does.",
          ko: "사본도 원본이 하는 일을 합니다.",
        }),
        body: l.trans({
          en: "`AKAN_PREVIEW=1` stops the scheduled backups and the mail, texts and push of `libs/util`, and `AKAN_REPLICA=1,0,0` leaves out jobs pinned to `batch`. Other jobs run, so give the drill no real keys.",
          ko: "`AKAN_PREVIEW=1`은 예약된 백업과 `libs/util`의 메일, 문자, 푸시를 막고 `AKAN_REPLICA=1,0,0`은 `batch`로 고정한 작업을 뺍니다. 나머지 작업은 실행되니 실제 키를 주지 마세요.",
        }),
      },
      {
        lead: l.trans({ en: "Every secret needs a value.", ko: "비밀 값은 모두 채워야 합니다." }),
        body: l.trans({
          en: "The server names any that is missing, and a made-up one will do here.",
          ko: "빠진 값이 있으면 서버가 이름을 알려 주며, 여기서는 아무 값이나 됩니다.",
        }),
      },
      {
        lead: l.trans({ en: "Delete the `drill` folder afterwards.", ko: "끝나면 `drill` 폴더를 지우세요." }),
        body: l.trans({
          en: "Its database is not encrypted, and the next drill starts from an empty folder. Close the terminal too, since the `export` line holds for whatever starts there next.",
          ko: "그 안의 데이터베이스는 암호화되어 있지 않고, 다음 연습은 빈 폴더에서 시작합니다. `export`한 값이 그 터미널에 남으니 터미널도 닫으세요.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Back Up And Restore", ko: "백업과 복원" })}>
          <Docs.Title>{l.trans({ en: "Back Up And Restore", ko: "백업과 복원" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A backup of an app is two things taken together: a snapshot of the database and a copy of the uploads. The server takes the first every night once you name a time and a place. The second, and whether both can be restored, is yours to see to.",
                ko: "앱의 백업은 두 가지를 함께 뜬 것입니다. 데이터베이스의 스냅샷과 업로드 파일의 사본입니다. 스냅샷은 시각과 장소만 정하면 서버가 매일 밤 뜹니다. 업로드 파일의 사본, 그리고 둘 다 정말 복원되는지는 직접 챙겨야 합니다.",
              })}
            </div>
            <Docs.Table columns={dataColumns} rows={dataRows} stacked />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The commands run in the folder that holds `main.js`: `/workspace` in the image, or wherever you copied `dist/apps/myapp`.",
                  ko: "명령은 `main.js`가 있는 폴더에서 실행합니다. 이미지에서는 `/workspace`이고, 아니면 `dist/apps/myapp`을 복사해 둔 곳입니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="key" title={l.trans({ en: "Make A Key Once", ko: "키는 한 번만 만들기" })}>
          <Docs.Title>{l.trans({ en: "Make A Key Once", ko: "키는 한 번만 만들기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A snapshot leaves the machine, so it is encrypted for a key of yours. Make one on your own computer with `age` (`brew install age`, `apt install age`):",
                  ko: "스냅샷은 기기 밖으로 나가므로 여러분의 키로 암호화합니다. 내 컴퓨터에서 `age`로 만듭니다(`brew install age`, `apt install age`):",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`age-keygen -o backup-key.txt
# Public key: age1pq1…`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Give the server that public key as `AKAN_BACKUP_RECIPIENT`, and put the file away.",
                  ko: "출력된 공개 키를 서버에 `AKAN_BACKUP_RECIPIENT`로 주고, 파일은 따로 보관합니다.",
                })}
              </Docs.CodeText>
            </div>
            {notes(keyNotes)}
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="snapshot" title={l.trans({ en: "Take A Backup", ko: "백업 뜨기" })}>
          <Docs.Title>{l.trans({ en: "Take A Backup", ko: "백업 뜨기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The server may go on running. Start in the folder that holds `myapp`; the backup lands beside it. The snapshot comes first, then the uploads:",
                  ko: "서버는 켜 둔 채로 해도 됩니다. `myapp`이 들어 있는 폴더에서 시작하며, 백업은 그 옆에 놓입니다. 스냅샷을 먼저 뜨고 업로드 파일을 복사합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`cd myapp
export AKAN_BACKUP_RECIPIENT=age1…
id=$(date +%Y-%m-%d)

bun main.js ops snapshot --id "$id" --uploads
mkdir -p ../backup
cp -R "sqlite/snapshots/$id" ../backup/
cp -R local "../backup/$id/local"`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "The same from a container called myapp:",
                ko: "이름이 myapp인 컨테이너라면 다음과 같습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`id=$(date +%Y-%m-%d)

docker exec -e AKAN_BACKUP_RECIPIENT=age1… myapp bun main.js ops snapshot --id "$id" --uploads
mkdir -p backup
docker cp "myapp:/workspace/sqlite/snapshots/$id" backup/
docker cp myapp:/workspace/local "backup/$id/local"`}
          />
          <Docs.Description>{notes(snapshotNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="schedule" title={l.trans({ en: "Every Night By Itself", ko: "매일 밤 저절로" })}>
          <Docs.Title>{l.trans({ en: "Every Night By Itself", ko: "매일 밤 저절로" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "With these in its environment the server takes the snapshot itself, here at three each night, and puts it into a folder of another disk, which a container needs mounted there:",
                  ko: "환경 변수를 이렇게 주면 서버가 스스로 스냅샷을 뜹니다. 여기서는 매일 밤 세 시에 떠서 다른 디스크의 폴더에 둡니다. 컨테이너라면 그 폴더를 마운트해 두세요:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title=".env"
            language="bash"
            showLineNumbers={false}
            code={`AKAN_BACKUP_SCHEDULE="0 3 * * *"
AKAN_BACKUP_RECIPIENT=age1…
AKAN_BACKUP_TARGET=/backup`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The target may also be an S3 bucket, at R2, MinIO or AWS. For AWS, set `AKAN_BACKUP_S3_REGION` instead of the endpoint. Give the key rights to this bucket only:",
                  ko: "대상은 R2, MinIO, AWS 같은 S3 버킷이어도 됩니다. AWS라면 endpoint 대신 `AKAN_BACKUP_S3_REGION`을 줍니다. 키에는 이 버킷의 권한만 주세요:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title=".env"
            language="bash"
            showLineNumbers={false}
            code={`AKAN_BACKUP_TARGET=s3://my-backups/nightly
AKAN_BACKUP_S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
AKAN_BACKUP_S3_ACCESS_KEY_ID=…
AKAN_BACKUP_S3_SECRET_ACCESS_KEY=…`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Do not wait for the night to learn whether it works. `bun main.js ops backup` takes one now, with the same settings, and says where it is. In the chart's pod the variables go into the Secret that `app.secretName` names. A restore takes the `backup-<time>/manifest.json` in there, or in a copy of it that you downloaded.",
                  ko: "되는지 보려고 밤까지 기다리지 마세요. `bun main.js ops backup`은 같은 설정으로 지금 하나를 뜨고 어디에 두었는지 알려 줍니다. 차트의 파드에서는 `app.secretName`이 가리키는 Secret에 변수를 넣습니다. 복원할 때는 그 폴더나 버킷에서 내려받은 사본의 `backup-<time>/manifest.json`을 씁니다.",
                })}
              </Docs.CodeText>
            </div>
            {notes(scheduleNotes)}
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="restore" title={l.trans({ en: "Restore It", ko: "복원하기" })}>
          <Docs.Title>{l.trans({ en: "Restore It", ko: "복원하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Bring the key back beside `backup/`. On the same machine or a new one, `myapp` is the folder that holds the build:",
                  ko: "키를 다시 `backup/` 옆에 둡니다. 같은 기기든 새 기기든, `myapp`은 빌드가 있는 폴더입니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`cd myapp

cp -R ../backup/2026-12-25/local .
PORT=8282 bun main.js ops restore ../backup/2026-12-25/manifest.json --identity ../backup-key.txt`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "With Docker, stop `myapp` and do the same in a passing container. `--volumes-from myapp` gives it the app's own volumes, whatever Compose or you named them. On a new machine there is no `myapp` yet, so start it once first:",
                  ko: "Docker에서는 `myapp`을 멈추고 일회용 컨테이너에서 똑같이 합니다. `--volumes-from myapp`은 Compose나 여러분이 어떤 이름을 붙였든 앱이 쓰는 바로 그 볼륨을 붙입니다. 새 기기에는 아직 `myapp`이 없으니 먼저 한 번 시작하세요:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`docker stop myapp

docker run --rm --volumes-from myapp \\
  -v "$PWD/backup:/backup:ro" -v "$PWD/backup-key.txt:/backup-key.txt:ro" \\
  registry.mydomain.com/myorg/myapp:latest \\
  sh -c 'cp -R /backup/2026-12-25/local /workspace/ &&
    bun main.js ops restore /backup/2026-12-25/manifest.json --identity /backup-key.txt'

docker start myapp`}
          />
          <Docs.Description>{notes(restoreNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="drill" title={l.trans({ en: "The Drill", ko: "복원 연습" })}>
          <Docs.Title>{l.trans({ en: "The Drill", ko: "복원 연습" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A backup nobody has restored is a guess. Once after you set it up, and now and then after that, bring it to life beside the real server, which never notices. In the folder that holds `myapp`, copy the build into a folder of its own and start it on another port:",
                  ko: "한 번도 복원해 보지 않은 백업은 추측일 뿐입니다. 처음 마련했을 때 한 번, 그 뒤로도 이따금 진짜 서버 옆에서 되살려 보세요. 진짜 서버에는 영향이 없습니다. `myapp`이 들어 있는 폴더에서 빌드를 따로 복사해 다른 포트로 띄웁니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`mkdir drill && cd drill
tar -C ../myapp --exclude ./sqlite --exclude ./local --exclude ./runtime -cf - . | tar -xf -

export PORT=8383 AKAN_PREVIEW=1 AKAN_REPLICA=1,0,0 JWT_SECRET=drill
cp -R ../backup/2026-12-25/local . &&
  bun main.js ops restore ../backup/2026-12-25/manifest.json --identity ../backup-key.txt &&
  bun main.js`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "With Docker, a container without volumes does it, and its copy is gone once you press Ctrl+C. Either way the restore names no previous database here; one that does has reached the real one.",
                  ko: "Docker에서는 볼륨이 없는 컨테이너로 하며, Ctrl+C를 누르면 사본도 함께 사라집니다. 어느 쪽이든 여기서는 이전 데이터베이스가 출력되지 않아야 합니다. 출력된다면 진짜 데이터베이스를 건드린 것입니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`docker run --rm -it -p 8383:8282 \\
  -e AKAN_PREVIEW=1 -e AKAN_REPLICA=1,0,0 -e JWT_SECRET=drill \\
  -v "$PWD/backup:/backup:ro" -v "$PWD/backup-key.txt:/backup-key.txt:ro" \\
  registry.mydomain.com/myorg/myapp:latest \\
  sh -c 'cp -R /backup/2026-12-25/local /workspace/ &&
    bun main.js ops restore /backup/2026-12-25/manifest.json --identity /backup-key.txt && bun main.js'`}
          />
          <Docs.Description>
            {notes(drillNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/dev/docker#image",
                  title: l.trans({ en: "Docker", ko: "Docker" }),
                  desc: l.trans({
                    en: "The image, its two volumes and the folder that runs without Docker.",
                    ko: "이미지와 볼륨 두 개, 그리고 Docker 없이 실행하는 폴더.",
                  }),
                },
                {
                  href: "/references/cli/application#db-export",
                  title: l.trans({ en: "Move Data Between Modes", ko: "모드 사이에 데이터 옮기기" }),
                  desc: l.trans({
                    en: "`db-export` and `db-import`, for moving to another database rather than keeping a copy.",
                    ko: "사본 보관이 아니라 다른 데이터베이스로 옮길 때 쓰는 `db-export`와 `db-import`.",
                  }),
                },
                {
                  href: "/cheatsheet/dev/migration",
                  title: l.trans({ en: "Migration", ko: "마이그레이션" }),
                  desc: l.trans({
                    en: "The change a backup is most often taken before.",
                    ko: "백업을 뜨게 되는 가장 흔한 이유.",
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
