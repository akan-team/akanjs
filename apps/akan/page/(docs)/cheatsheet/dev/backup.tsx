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
        ? "SQLite 앱의 스냅샷과 업로드 파일 사본을 뜨고, 복원하고, 그 백업이 쓸 만한지 연습으로 확인하는 방법."
        : "Snapshot a SQLite app and its uploads, restore them, and run the drill that proves the backup works.";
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
          en: "Copy the folder. A snapshot does not hold it. In object storage, use the bucket's own copies.",
          ko: "폴더를 복사합니다. 스냅샷에는 들어 있지 않습니다. 오브젝트 스토리지라면 버킷의 복제 기능을 씁니다.",
        }),
      },
      {
        data: l.trans({ en: "Cache and queue", ko: "캐시와 큐" }),
        where: "sqlite/<app>-<env>_solid.db",
        how: l.trans({
          en: "`--include-solid`, only when jobs still waiting in the queue have to survive.",
          ko: "큐에서 기다리는 작업까지 남겨야 할 때만 `--include-solid`를 붙입니다.",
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
          en: "Then there is no `local/` folder, and `cp` says so. The snapshot is whole without it.",
          ko: "`local/` 폴더가 없어서 `cp`가 오류를 냅니다. 스냅샷은 그대로 온전합니다.",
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
        lead: l.trans({ en: "Nothing runs this for you.", ko: "저절로 실행되지 않습니다." }),
        body: l.trans({
          en: "Put the lines in a script and let the host's own scheduler call it every night, and run it before a deploy that migrates data. What you can lose is what was written since the last one. An id is used once, so a second snapshot on one day needs another.",
          ko: "이 명령들을 스크립트로 만들어 호스트의 스케줄러가 매일 밤 부르게 하고, 데이터를 마이그레이션하는 배포 전에도 실행하세요. 잃을 수 있는 것은 마지막 백업 뒤에 쓴 데이터입니다. id는 한 번만 쓸 수 있으니 같은 날 두 번째 스냅샷에는 다른 id를 주세요.",
        }),
      },
      {
        lead: l.trans({
          en: "Snapshots are for SQLite.",
          ko: "스냅샷은 SQLite용입니다.",
        }),
        body: l.trans({
          en: "They work in the `single` and `multiple` modes. With `multiple`, take one from any container, and stop them all before a restore. A `cluster` app lives in Postgres: use `pg_dump` or your provider's backups.",
          ko: "`single`과 `multiple` 모드에서 됩니다. `multiple`에서는 아무 컨테이너에서나 하나만 뜨고, 복원 전에는 모두 멈춥니다. `cluster` 앱의 데이터는 Postgres에 있으니 `pg_dump`나 제공 업체의 백업을 씁니다.",
        }),
      },
    ];

    const restoreNotes: Note[] = [
      {
        lead: l.trans({ en: "Stop the server first.", ko: "서버를 먼저 멈추세요." }),
        body: l.trans({
          en: "The command refuses while an app answers on `PORT`, so give it the `PORT` your server uses. From another container it cannot see the server at all.",
          ko: "`PORT`에서 앱이 응답하면 명령이 거절하므로, 서버가 쓰는 `PORT`를 함께 주세요. 다른 컨테이너에서는 서버가 아예 보이지 않습니다.",
        }),
      },
      {
        lead: l.trans({ en: "The old database is kept.", ko: "이전 데이터베이스는 남습니다." }),
        body: l.trans({
          en: "It stays beside the new one as `<db>.pre-restore-<time>`, and the command names every file it moved. Delete them once you are sure. A restore that was cut short can simply be run again.",
          ko: "새 파일 옆에 `<db>.pre-restore-<time>`으로 남고, 명령이 옮긴 파일을 모두 알려 줍니다. 문제가 없으면 지우세요. 중간에 끊긴 복원은 다시 실행하면 됩니다.",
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
        lead: l.trans({ en: "A damaged copy changes nothing.", ko: "손상된 사본은 아무것도 바꾸지 않습니다." }),
        body: l.trans({
          en: "Every file is checked against the manifest before the database is replaced.",
          ko: "데이터베이스를 바꾸기 전에 모든 파일을 manifest와 맞춰 봅니다.",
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
          en: "`AKAN_PREVIEW=1` stops the mail, texts and push of `libs/util`, and `AKAN_REPLICA=1,0,0` leaves out jobs pinned to `batch`. Other jobs run, so give the drill no real keys.",
          ko: "`AKAN_PREVIEW=1`은 `libs/util`의 메일, 문자, 푸시를 막고 `AKAN_REPLICA=1,0,0`은 `batch`로 고정한 작업을 뺍니다. 나머지 작업은 실행되니 실제 키를 주지 마세요.",
        }),
      },
      {
        lead: l.trans({ en: "Every secret needs a value.", ko: "비밀 값은 모두 채워야 합니다." }),
        body: l.trans({
          en: "The server names any that is missing, and a made-up one will do here.",
          ko: "빠진 값이 있으면 서버가 이름을 알려 주며, 여기서는 아무 값이나 됩니다.",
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
                en: "A backup of an app is two things taken together: a snapshot of the database and a copy of the uploads. Nothing makes them by itself. When they run, where they go and whether they work is yours to arrange, and this page is the shortest way to all three.",
                ko: "앱의 백업은 두 가지를 함께 뜬 것입니다. 데이터베이스의 스냅샷과 업로드 파일의 사본입니다. 저절로 만들어지지는 않습니다. 언제 뜨고, 어디에 두고, 정말 쓸 수 있는지는 직접 챙겨야 하며, 이 페이지가 그 셋을 가장 짧게 안내합니다.",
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
              {l.trans({
                en: "The server may go on running. The snapshot comes first, then the uploads beside it:",
                ko: "서버는 켜 둔 채로 해도 됩니다. 스냅샷을 먼저 뜨고, 그 옆에 업로드 파일을 둡니다:",
              })}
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

bun main.js ops snapshot --id "$id"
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
            code={`docker exec -e AKAN_BACKUP_RECIPIENT=age1… myapp bun main.js ops snapshot --id "$id"
mkdir -p backup
docker cp "myapp:/workspace/sqlite/snapshots/$id" backup/
docker cp myapp:/workspace/local "backup/$id/local"`}
          />
          <Docs.Description>{notes(snapshotNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="restore" title={l.trans({ en: "Restore It", ko: "복원하기" })}>
          <Docs.Title>{l.trans({ en: "Restore It", ko: "복원하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "On the same machine or a new one, in a folder that holds the build:",
                ko: "같은 기기든 새 기기든, 빌드가 있는 폴더에서 실행합니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            showLineNumbers={false}
            code={`cd myapp

PORT=8282 bun main.js ops restore ../backup/2026-12-25/manifest.json --identity ../backup-key.txt
cp -R ../backup/2026-12-25/local .`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "With Docker, stop `myapp` and do the same in a passing container on the same two volumes. The mounted files have to be readable by uid 1000:",
                  ko: "Docker에서는 `myapp`을 멈추고, 같은 볼륨 두 개를 붙인 일회용 컨테이너에서 똑같이 합니다. 마운트한 파일은 uid 1000이 읽을 수 있어야 합니다:",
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

docker run --rm \\
  -v myapp-sqlite:/workspace/sqlite -v myapp-local:/workspace/local \\
  -v "$PWD/backup:/backup:ro" -v "$PWD/backup-key.txt:/backup-key.txt:ro" \\
  registry.mydomain.com/myorg/myapp:latest \\
  sh -c 'bun main.js ops restore /backup/2026-12-25/manifest.json --identity /backup-key.txt &&
    cp -R /backup/2026-12-25/local /workspace/'

docker start myapp`}
          />
          <Docs.Description>{notes(restoreNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="drill" title={l.trans({ en: "The Drill", ko: "복원 연습" })}>
          <Docs.Title>{l.trans({ en: "The Drill", ko: "복원 연습" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A backup nobody has restored is a guess. Once after you set it up, and now and then after that, bring it to life beside the real server: a copy of the build in a folder of its own, on another port. The real one never notices.",
                ko: "한 번도 복원해 보지 않은 백업은 추측일 뿐입니다. 처음 마련했을 때 한 번, 그 뒤로도 이따금 진짜 서버 옆에서 되살려 보세요. 빌드를 따로 폴더에 복사해 다른 포트로 띄우면 되고, 진짜 서버에는 영향이 없습니다.",
              })}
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
bun main.js ops restore ../backup/2026-12-25/manifest.json --identity ../backup-key.txt
cp -R ../backup/2026-12-25/local .
bun main.js`}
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
