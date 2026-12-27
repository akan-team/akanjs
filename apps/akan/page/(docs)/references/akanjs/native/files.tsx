import { usePage } from "@apps/akan/client";
import { DocsToc, NativeFeature } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "네이티브 기능: 파일과 링크 | Akan.js" : "Native Features: Files and Links | Akan.js";
    const description =
      lang === "ko"
        ? "저장소, 비밀 값, 파일, SQLite, 전송, 공유, 인쇄, 다른 앱 열기처럼 앱이 내용을 주고받는 네이티브 기능."
        : "Native features that keep content and hand it over: storage, secrets, files, SQLite, transfers, sharing, printing and links.";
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

    return (
      <Scroll>
        <NativeFeature
          id="preferences"
          title={l.trans({ en: "Preferences", ko: "간단한 저장" })}
          desc={l.trans({
            en: "Small values the app remembers after it is closed, as text under a key: a chosen tab, a sort order.",
            ko: "앱을 껐다 켜도 남는 작은 값입니다. 고른 탭이나 정렬 순서를 키와 텍스트로 저장합니다.",
          })}
          calls={[
            {
              key: "get({ key })",
              type: "{ value }",
              desc: l.trans({ en: "The stored text, or `null`.", ko: "저장된 텍스트입니다. 없으면 `null`입니다." }),
            },
            {
              key: "set({ key, value })",
              desc: l.trans({
                en: "Stores a text. Turn anything else into JSON yourself.",
                ko: "텍스트를 저장합니다. 다른 값은 직접 JSON으로 바꿉니다.",
              }),
            },
            { key: "remove({ key })", desc: l.trans({ en: "Forgets one key.", ko: "키 하나를 지웁니다." }) },
            {
              key: "keys()",
              type: "{ keys }",
              desc: l.trans({ en: "Every key that is stored.", ko: "저장된 키 전부입니다." }),
            },
            { key: "clear()", desc: l.trans({ en: "Forgets all of them.", ko: "모두 지웁니다." }) },
            {
              key: "usePreference(key)",
              type: "[value, set, ready]",
              desc: l.trans({
                en: "One key as state. `ready` turns true once the stored value is read.",
                ko: "키 하나를 상태로 씁니다. 저장된 값을 읽고 나면 `ready`가 true가 됩니다.",
              }),
            },
          ]}
          code={`import { usePreference } from "akanjs/client/native/preferences";

const [sort, setSort, ready] = usePreference("sort");
const sortByName = async () => {
  await setSort("name");
};`}
          notes={[
            l.trans({
              en: "Nothing here is encrypted. A token or a password belongs in Secure Storage.",
              ko: "암호화되지 않습니다. 토큰이나 비밀번호는 보안 저장소에 둡니다.",
            }),
          ]}
        />
        <NativeFeature
          id="secure-storage"
          title={l.trans({ en: "Secure Storage", ko: "보안 저장소" })}
          desc={l.trans({
            en: "Secrets in the system's own vault, encrypted: a token, a key. A locked secret is handed out only after a face, a finger or the passcode.",
            ko: "토큰이나 키 같은 비밀 값을 시스템의 보관소에 암호화해 둡니다. 잠근 값은 얼굴, 지문, 암호를 확인한 뒤에만 꺼낼 수 있습니다.",
          })}
          calls={[
            {
              key: "get({ key })",
              type: "{ value }",
              desc: l.trans({ en: "The secret, or `null`.", ko: "비밀 값입니다. 없으면 `null`입니다." }),
            },
            { key: "set({ key, value })", desc: l.trans({ en: "Stores a secret.", ko: "비밀 값을 저장합니다." }) },
            {
              key: "remove({ key })",
              desc: l.trans({
                en: "Forgets the key, the locked secret too.",
                ko: "키를 지웁니다. 잠근 값도 함께 지워집니다.",
              }),
            },
            {
              key: "keys()",
              type: "{ keys }",
              desc: l.trans({
                en: "The stored keys, without the locked ones.",
                ko: "저장된 키입니다. 잠근 키는 빠집니다.",
              }),
            },
            { key: "clear()", desc: l.trans({ en: "Forgets everything.", ko: "모두 지웁니다." }) },
            {
              key: "setLocked({ key, value })",
              desc: l.trans({
                en: "Stores a secret behind the person's face, finger or passcode.",
                ko: "얼굴, 지문, 암호로 잠가 저장합니다.",
              }),
            },
            {
              key: "getLocked({ key, reason })",
              type: "{ value }",
              desc: l.trans({
                en: "Asks the person, showing `reason`, and then answers.",
                ko: "`reason`을 보여 주며 본인인지 확인한 뒤에 답합니다.",
              }),
            },
          ]}
          code={`import { secureStorage } from "akanjs/client/native/secure-storage";

await secureStorage.set({ key: "notes-key", value: notesKey });

if (secureStorage.isSupported("setLocked")) {
  await secureStorage.setLocked({ key: "pin", value: pin });
  const { value } = await secureStorage.getLocked({
    key: "pin",
    reason: "Open your vault",
  });
}`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>The locked calls need one thing more.</strong> On phones name `biometric` in `native.plugins`
                  (Android 11 or newer); on a Mac the app needs a provisioning profile.
                </span>
              ),
              ko: (
                <span>
                  <strong>잠그는 호출에는 준비가 하나 더 필요합니다.</strong> 휴대폰에서는 `native.plugins`에
                  `biometric`을 적습니다(Android 11부터). Mac에서는 앱에 프로비저닝 프로필이 있어야 합니다.
                </span>
              ),
            }),
            l.trans({
              en: "An iPhone keeps a secret after the app is deleted; Android does not. A browser has no vault, so never fall back to plain storage there.",
              ko: "iPhone은 앱을 지워도 값을 남기고 Android는 지웁니다. 브라우저에는 보관소가 없으니, 그렇다고 일반 저장소에 두지 않습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="filesystem"
          title={l.trans({ en: "Files", ko: "파일" })}
          desc={l.trans({
            en: "Files in the app's own folders. A path is relative to a base: `data` stays until the app is removed, `cache` and `temp` may be cleared by the system.",
            ko: "앱 자신의 폴더에 있는 파일입니다. 경로는 기준 폴더에서 시작합니다. `data`는 앱을 지울 때까지 남고, `cache`와 `temp`는 시스템이 비울 수 있습니다.",
          })}
          calls={[
            {
              key: "readFile({ base, path, encoding })",
              type: "{ data } | FileRef",
              desc: l.trans({
                en: "`utf8` or `base64` answers the content. Without `encoding` you get a `url` for an image or a video.",
                ko: "`utf8`이나 `base64`면 내용을, `encoding`이 없으면 이미지나 동영상에 쓸 `url`을 답합니다.",
              }),
            },
            {
              key: "writeFile({ base, path, data, recursive })",
              desc: l.trans({
                en: "Writes text, base64, or the file behind a `url`. `append` adds to the end.",
                ko: "텍스트나 base64, 또는 `url`이 가리키는 파일을 씁니다. `append`면 끝에 덧붙입니다.",
              }),
            },
            {
              key: "readDir({ base, path })",
              type: "{ entries }",
              desc: l.trans({ en: "What a folder holds, by name.", ko: "폴더 안의 것을 이름순으로 답합니다." }),
            },
            {
              key: "stat({ base, path })",
              type: "{ type, size, mtime }",
              desc: l.trans({
                en: "Kind, size in bytes and last change.",
                ko: "종류, 바이트 크기, 마지막 수정 시각입니다.",
              }),
            },
            {
              key: "exists({ base, path })",
              type: "{ value }",
              desc: l.trans({ en: "Whether something is there.", ko: "무언가 있는지 답합니다." }),
            },
            {
              key: "mkdir({ base, path, recursive })",
              desc: l.trans({ en: "Makes a folder.", ko: "폴더를 만듭니다." }),
            },
            {
              key: "remove({ base, path, recursive })",
              desc: l.trans({
                en: "Removes a file. A folder that is not empty needs `recursive`.",
                ko: "파일을 지웁니다. 비어 있지 않은 폴더에는 `recursive`가 필요합니다.",
              }),
            },
            {
              key: "rename({ base, from, to, toBase })",
              desc: l.trans({
                en: "Moves or renames, and replaces a file already there.",
                ko: "옮기거나 이름을 바꿉니다. 이미 있는 파일은 덮어씁니다.",
              }),
            },
            {
              key: "copy({ base, from, to, toBase })",
              desc: l.trans({
                en: "Copies a file, or a folder with all of it.",
                ko: "파일이나 폴더 전체를 복사합니다.",
              }),
            },
            {
              key: "paths()",
              type: "{ data, cache, documents, temp }",
              desc: l.trans({
                en: "Where the bases lie on this device.",
                ko: "이 기기에서 기준 폴더가 있는 곳입니다.",
              }),
            },
          ]}
          code={`import { filesystem } from "akanjs/client/native/filesystem";

const note = { base: "data", path: "notes/today.txt" } as const;
await filesystem.writeFile({ ...note, data: "Milk", recursive: true });
const { data } = await filesystem.readFile({ ...note, encoding: "utf8" });`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>The base `documents` opens with `native.documentPaths`.</strong> On a computer it is the
                  person's own folder, so name your part of it: `["My App/**"]`. `["**"]` is all of it. Any other path
                  answers `NOT_ALLOWED`, and so does a name that starts with a dot.
                </span>
              ),
              ko: (
                <span>
                  <strong>기준 폴더 `documents`는 `native.documentPaths`로 엽니다.</strong> 컴퓨터에서는 사용자의 문서
                  폴더이므로 앱이 쓸 곳만 `["My App/**"]`처럼 적습니다. `["**"]`면 전체입니다. 그 밖의 경로와 점으로
                  시작하는 이름은 `NOT_ALLOWED`로 끝납니다.
                </span>
              ),
            }),
            l.trans({
              en: "An iPhone shows that folder in Files once `native.ios.infoPlist` sets `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` to `true`.",
              ko: "iPhone의 파일 앱에 그 폴더를 보이려면 `native.ios.infoPlist`에 `UIFileSharingEnabled`와 `LSSupportsOpeningDocumentsInPlace`를 `true`로 적습니다.",
            }),
            l.trans({
              en: "Leave `encoding` out for a big file: its content then never passes through the page.",
              ko: "큰 파일은 `encoding` 없이 읽습니다. 그러면 내용이 페이지를 거치지 않습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="sqlite"
          title="SQLite"
          desc={l.trans({
            en: "A database in a file of the app, for data that must be there without a network.",
            ko: "앱 파일 속의 데이터베이스입니다. 네트워크 없이도 있어야 하는 데이터를 둡니다.",
          })}
          calls={[
            {
              key: "open({ name })",
              type: "{ db }",
              desc: l.trans({ en: "Opens the file, or makes it.", ko: "파일을 엽니다. 없으면 만듭니다." }),
            },
            {
              key: "execute({ db, sql, params })",
              type: "{ changes, lastInsertId }",
              desc: l.trans({ en: "Runs one statement that writes.", ko: "쓰는 문장 하나를 실행합니다." }),
            },
            {
              key: "query({ db, sql, params })",
              type: "{ columns, rows }",
              desc: l.trans({ en: "Runs one statement that reads.", ko: "읽는 문장 하나를 실행합니다." }),
            },
            { key: "close({ db })", desc: l.trans({ en: "Closes it.", ko: "닫습니다." }) },
          ]}
          code={`import { sqlite } from "akanjs/client/native/sqlite";

const { db } = await sqlite.open({ name: "notes.db" });
await sqlite.execute({
  db,
  sql: "create table if not exists note (id integer primary key, text text)",
});
await sqlite.execute({
  db,
  sql: "insert into note (text) values (?)",
  params: ["Milk"],
});
const { rows } = await sqlite.query({ db, sql: "select * from note" });`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>One statement per call, and one page per connection.</strong> Call `open` again after a page
                  load: an unfinished transaction is rolled back when the page goes.
                </span>
              ),
              ko: (
                <span>
                  <strong>호출마다 문장 하나, 페이지마다 연결 하나입니다.</strong> 페이지를 새로 불러오면 `open`을 다시
                  부릅니다. 끝나지 않은 트랜잭션은 페이지가 사라질 때 되돌려집니다.
                </span>
              ),
            }),
            l.trans({
              en: "The phone's own SQLite decides what SQL there is. Android 10 has version 3.22, without upsert or window functions.",
              ko: "쓸 수 있는 SQL은 휴대폰에 든 SQLite가 정합니다. Android 10은 3.22라 upsert와 윈도 함수가 없습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="file-picker"
          title={l.trans({ en: "File Picker", ko: "파일 고르기" })}
          desc={l.trans({
            en: "The system's windows to open and to save a file. The page gets a copy and a name, never a path.",
            ko: "시스템의 파일 열기·저장 창입니다. 페이지는 복사본과 이름을 받고, 경로는 받지 않습니다.",
          })}
          calls={[
            {
              key: "pickFiles({ types, multiple, keep })",
              type: "{ files }",
              desc: l.trans({
                en: "Each file has `url`, `name`, `mime` and `size`. `types` takes `image/*` or `pdf`. `keep` is for `documents`.",
                ko: "파일마다 `url`, `name`, `mime`, `size`가 있습니다. `types`에는 `image/*`나 `pdf`를 적습니다. `keep`은 `documents`에 씁니다.",
              }),
            },
            {
              key: "saveFile({ name, data, url, mime })",
              type: "{ saved, name }",
              desc: l.trans({
                en: "Saves text, base64 or the file behind a `url` where the person says.",
                ko: "텍스트나 base64, `url`의 파일을 사용자가 고른 곳에 저장합니다.",
              }),
            },
            {
              key: "pickDirectory({ limit })",
              type: "{ name, files, truncated }",
              desc: l.trans({
                en: "Every file in a folder, 1,000 unless you say otherwise.",
                ko: "폴더 안의 모든 파일입니다. 따로 정하지 않으면 1,000개까지입니다.",
              }),
            },
            {
              key: "takeRestored({ restoreKey })",
              type: "{ files }",
              desc: l.trans({
                en: "Files picked in a call with that `restoreKey`, after Android ended the app behind the picker.",
                ko: "고르는 동안 Android가 앱을 끝냈다면, 같은 `restoreKey`로 고른 파일을 돌려받습니다.",
              }),
            },
            {
              key: "useFilePicker()",
              type: "{ pickFiles, saveFile, pending, error }",
              desc: l.trans({
                en: "For a button: answers `null` instead of throwing.",
                ko: "버튼에 쓰는 훅입니다. 예외를 던지지 않고 `null`을 답합니다.",
              }),
            },
          ]}
          code={`import { filePicker } from "akanjs/client/native/file-picker";

const { files } = await filePicker.pickFiles({ types: ["application/pdf"] });
for (const file of files) {
  const content = await (await fetch(file.url)).blob();
}`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Call it straight from a click.</strong> A browser refuses the window after an `await`. Closing
                  it is no error: `files` is empty, `saved` is false.
                </span>
              ),
              ko: (
                <span>
                  <strong>클릭 핸들러에서 바로 부릅니다.</strong> `await` 뒤에는 브라우저가 창을 막습니다. 창을 닫는
                  것은 오류가 아니어서 `files`가 비거나 `saved`가 false입니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="documents"
          title={l.trans({ en: "Documents", ko: "원본 파일" })}
          desc={l.trans({
            en: "Saves into the file the person picked with `keep` or opened with the app, and opens it again later.",
            ko: "사용자가 `keep`으로 고르거나 앱으로 연 바로 그 파일에 저장하고, 나중에 다시 엽니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/incoming#save-in-place",
            label: l.trans({ en: "Save in place", ko: "원본에 저장하기" }),
          }}
          calls={[
            {
              key: "save({ document, data, overwrite })",
              type: "{ saved, document } | { saved, reason }",
              desc: l.trans({
                en: "The next `save` takes the `document` it answers. `reason` is `changed`, `gone`, `refused` or `size`.",
                ko: "다음 `save`에는 이때 받은 `document`를 넣습니다. `reason`은 `changed`, `gone`, `refused`, `size`입니다.",
              }),
            },
            {
              key: "recent()",
              type: "{ documents }",
              desc: l.trans({
                en: "The last 100 of who is signed in, each with `id`, `name`, `writable` and `lasting`.",
                ko: "로그인한 사람의 최근 100개입니다. 저마다 `id`, `name`, `writable`, `lasting`이 있습니다.",
              }),
            },
            {
              key: "open({ id })",
              type: "{ file, reason }",
              desc: l.trans({ en: "Reads one of `recent` again.", ko: "`recent`의 하나를 다시 읽습니다." }),
            },
          ]}
          code={`import { documents } from "akanjs/client/native/documents";

const result = await documents.save({ document: file.document, data: text });
if (!result.saved && result.reason === "changed") setAsksToOverwrite(true);`}
          notes={[
            l.trans({
              en: "The list belongs to who is signed in. Signing out forgets it and leaves the files.",
              ko: "목록은 로그인한 사람의 것입니다. 로그아웃하면 목록만 지워지고 파일은 남습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="transfers"
          title={l.trans({ en: "Transfers", ko: "파일 전송" })}
          desc={l.trans({
            en: "Downloads and uploads that go on when the app leaves the screen.",
            ko: "앱이 화면에서 사라져도 이어지는 다운로드와 업로드입니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/background#background-transfers",
            label: l.trans({ en: "Send files in the background", ko: "백그라운드에서 파일 보내기" }),
          }}
          calls={[
            {
              key: "download({ url, to })",
              type: "{ id }",
              desc: l.trans({
                en: "Starts a download into `data` or `cache`.",
                ko: "`data`나 `cache`로 내려받기 시작합니다.",
              }),
            },
            {
              key: "upload({ url, from })",
              type: "{ id }",
              desc: l.trans({ en: "Starts sending a file.", ko: "파일을 보내기 시작합니다." }),
            },
            {
              key: "list()",
              type: "{ transfers }",
              desc: l.trans({
                en: "What waits, runs, is paused or failed.",
                ko: "기다리거나, 진행 중이거나, 멈췄거나, 실패한 전송입니다.",
              }),
            },
            { key: "pause({ id })", desc: l.trans({ en: "Holds one.", ko: "하나를 잠시 멈춥니다." }) },
            { key: "resume({ id })", desc: l.trans({ en: "Goes on with it.", ko: "이어서 합니다." }) },
            { key: "cancel({ id })", desc: l.trans({ en: "Gives it up.", ko: "그만둡니다." }) },
            {
              key: "progress",
              type: "{ id, bytes, total }",
              desc: l.trans({ en: "How far one has come.", ko: "하나가 얼마나 진행됐는지 알려 줍니다." }),
            },
            {
              key: "end",
              type: "{ id, result, status }",
              desc: l.trans({
                en: "`done`, `failed` or `cancelled`.",
                ko: "`done`, `failed`, `cancelled` 중 하나로 끝났습니다.",
              }),
            },
          ]}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>It reaches the servers your page may call (`native.csp`).</strong> Every `https` one is open,
                  and so is the server a desktop app carries. Any other address answers `NOT_ALLOWED`.
                </span>
              ),
              ko: (
                <span>
                  <strong>페이지가 요청할 수 있는 서버(`native.csp`)에 닿습니다.</strong> 모든 `https` 서버와 데스크톱
                  앱에 든 서버가 열려 있습니다. 그 밖의 주소는 `NOT_ALLOWED`로 끝납니다.
                </span>
              ),
            }),
            l.trans({
              en: 'Name another server or program with its port: `csp: { "connect-src": ["http://192.168.0.20:8080"] }`.',
              ko: '다른 서버나 프로그램은 `csp: { "connect-src": ["http://192.168.0.20:8080"] }`처럼 포트까지 적습니다.',
            }),
          ]}
        />
        <NativeFeature
          id="clipboard"
          title={l.trans({ en: "Clipboard", ko: "클립보드" })}
          desc={l.trans({
            en: "Copies text, and reads what was copied.",
            ko: "텍스트를 복사하고, 복사된 것을 읽습니다.",
          })}
          calls={[
            { key: "writeText({ text })", desc: l.trans({ en: "Copies the text.", ko: "텍스트를 복사합니다." }) },
            {
              key: "readText()",
              type: "{ text }",
              desc: l.trans({
                en: "The copied text, or an empty one.",
                ko: "복사된 텍스트입니다. 없으면 빈 텍스트입니다.",
              }),
            },
            {
              key: "useClipboard({ resetAfter })",
              type: "{ copy, copied, error }",
              desc: l.trans({
                en: "For a copy button: `copied` stays true for a moment.",
                ko: "복사 버튼에 쓰는 훅입니다. `copied`가 잠시 true로 남습니다.",
              }),
            },
          ]}
          code={`import { useClipboard } from "akanjs/client/native/clipboard";

const { copy, copied } = useClipboard();
const copyCode = () => void copy(code);`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Reading asks the person.</strong> An iPhone and most browsers ask before they hand over the
                  text: read it from a button, and take `PERMISSION_DENIED` for an answer.
                </span>
              ),
              ko: (
                <span>
                  <strong>읽을 때는 사용자에게 묻습니다.</strong> iPhone과 대부분의 브라우저가 먼저 허락을 구합니다.
                  버튼에서 읽고, `PERMISSION_DENIED`도 답으로 받아들입니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="share"
          title={l.trans({ en: "Share", ko: "공유" })}
          desc={l.trans({
            en: "The system's share sheet, for a text, a link or files.",
            ko: "텍스트, 링크, 파일을 다른 앱으로 보내는 시스템 공유 창입니다.",
          })}
          calls={[
            {
              key: "share({ title, text, url, files })",
              type: "{ completed, target }",
              desc: l.trans({
                en: "Opens the sheet. `files` takes the `url` of a photo or a picked file.",
                ko: "공유 창을 엽니다. `files`에는 사진이나 고른 파일의 `url`을 넣습니다.",
              }),
            },
            {
              key: "canShare({ files })",
              type: "{ value }",
              desc: l.trans({ en: "Whether `share` would take this.", ko: "이것을 공유할 수 있는지 답합니다." }),
            },
            {
              key: "useShare()",
              type: "{ share, supported, pending, error }",
              desc: l.trans({ en: "For a share button.", ko: "공유 버튼에 쓰는 훅입니다." }),
            },
          ]}
          code={`import { share } from "akanjs/client/native/share";

const { value } = await share.canShare();
if (value) await share.share({ title: "Akan.js", url: "https://akanjs.com" });`}
          notes={[
            l.trans({
              en: "Closing the sheet answers `completed: false`, not an error. A browser opens it only from a click.",
              ko: "창을 닫으면 오류가 아니라 `completed: false`로 답합니다. 브라우저에서는 클릭했을 때만 열립니다.",
            }),
          ]}
        />
        <NativeFeature
          id="incoming"
          title={l.trans({ en: "Incoming Shares", ko: "공유받기" })}
          from={'import { useIncoming } from "akanjs/webkit";'}
          desc={l.trans({
            en: "What another app shares to yours, and the files opened with it. They wait until the page has taken them.",
            ko: "다른 앱이 내 앱으로 공유한 것과 내 앱으로 연 파일입니다. 페이지가 가져갈 때까지 기다립니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/incoming",
            label: l.trans({ en: "Receive shares and files", ko: "공유와 파일 받기" }),
          }}
          calls={[
            {
              key: "useIncoming()",
              type: "{ items, receiving, ready, done }",
              desc: l.trans({
                en: "What waits, oldest first. `done(id)` takes one off the list.",
                ko: "기다리는 것들입니다. 오래된 것이 먼저이고 `done(id)`로 목록에서 뺍니다.",
              }),
            },
            {
              key: "list()",
              type: "{ items, receiving }",
              desc: l.trans({
                en: "All of them, from `incoming` of `akanjs/client/native/incoming`.",
                ko: "전부를 답합니다. `akanjs/client/native/incoming`의 `incoming`입니다.",
              }),
            },
            { key: "done({ id })", desc: l.trans({ en: "Takes one off the list.", ko: "하나를 목록에서 뺍니다." }) },
            {
              key: "setTargets({ targets })",
              desc: l.trans({
                en: "Chats or people the share sheet shows above the apps. The one tapped is the item's `target`.",
                ko: "공유 목록에서 앱보다 위에 보일 대화나 사람입니다. 누른 것이 항목의 `target`으로 옵니다.",
              }),
            },
            {
              key: "changed",
              desc: l.trans({ en: "The list changed: read it again.", ko: "목록이 바뀌었으니 다시 읽습니다." }),
            },
          ]}
          notes={[
            l.trans({
              en: 'An installed web app takes files once its manifest names their types: `shareTarget("/incoming", { files: ["image/*"] })`. They stay in the browser and never reach your server.',
              ko: '설치한 웹 앱은 매니페스트에 타입을 적어야 파일을 받습니다: `shareTarget("/incoming", { files: ["image/*"] })`. 파일은 서버로 가지 않고 브라우저에 남습니다.',
            }),
            l.trans({
              en: "The share sheet of an iPhone and a Mac only saves the item. A Mac app that runs lists it at once, any other the next time it opens.",
              ko: "iPhone과 Mac의 공유 목록은 저장만 합니다. 실행 중인 Mac 앱에는 바로 나타나고, 아니면 다음에 앱을 열 때 나타납니다.",
            }),
            l.trans({
              en: "The targets last until the person signs out. Check a `target` on the server: they may have left that chat.",
              ko: "`setTargets`의 목록은 로그아웃하면 사라집니다. 그 사이 대화에서 나갔을 수 있으니 `target`은 서버에서 확인합니다.",
            }),
          ]}
        />
        <NativeFeature
          id="print"
          title={l.trans({ en: "Print", ko: "인쇄" })}
          desc={l.trans({
            en: "Prints an element of the page or a PDF, with the system's window or straight to a printer.",
            ko: "페이지의 한 부분이나 PDF를 인쇄합니다. 시스템 창을 거치거나 프린터로 바로 보냅니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/setup#native-plugins",
            label: l.trans({ en: "Print receipts and labels", ko: "영수증과 라벨 인쇄하기" }),
          }}
          calls={[
            {
              key: "open({ element, file, title })",
              desc: l.trans({ en: "Opens the print window.", ko: "인쇄 창을 엽니다." }),
            },
            {
              key: "openFile({ file, title })",
              desc: l.trans({
                en: "The same for a PDF. `open` calls it for you.",
                ko: "PDF를 인쇄합니다. `open`이 대신 부릅니다.",
              }),
            },
            {
              key: "printers()",
              type: "{ printers }",
              desc: l.trans({
                en: "Names of the printers, and which is the default.",
                ko: "프린터 이름과 기본 프린터입니다.",
              }),
            },
            {
              key: "send({ element, printer, copies, paper })",
              desc: l.trans({ en: "Prints without a window.", ko: "창 없이 인쇄합니다." }),
            },
            {
              key: "sendFile({ file, printer, copies })",
              desc: l.trans({
                en: "The same for a PDF, once `desktop.print.sendFile` is true in the config. `send` calls it for you.",
                ko: "PDF를 바로 보냅니다. 설정의 `desktop.print.sendFile`이 true여야 합니다. `send`가 대신 부릅니다.",
              }),
            },
            {
              key: "sendRaw({ data, printer })",
              desc: l.trans({
                en: "Bytes in the printer's own language, once `desktop.print.sendRaw` is true in the config.",
                ko: "프린터가 직접 읽는 바이트를 보냅니다. 설정의 `desktop.print.sendRaw`가 true여야 합니다.",
              }),
            },
            {
              key: "toPdf({ element, paper })",
              type: "{ file }",
              desc: l.trans({ en: "Makes a PDF instead of paper.", ko: "종이 대신 PDF를 만듭니다." }),
            },
          ]}
        />
        <NativeFeature
          id="opener"
          title={l.trans({ en: "Open in Another App", ko: "다른 앱으로 열기" })}
          desc={l.trans({
            en: "Hands a link to the app the system picks: a website, a mail, a phone number. It opens the app's settings page too.",
            ko: "웹 주소, 메일, 전화번호를 시스템이 고른 앱으로 넘깁니다. 앱의 설정 화면도 엽니다.",
          })}
          calls={[
            {
              key: "openUrl({ url })",
              desc: l.trans({ en: "Opens the link outside the app.", ko: "링크를 앱 밖에서 엽니다." }),
            },
            {
              key: "canOpenUrl({ url })",
              type: "{ value }",
              desc: l.trans({ en: "Whether an app for it is installed.", ko: "그 링크를 여는 앱이 있는지 답합니다." }),
            },
            {
              key: "openSettings()",
              desc: l.trans({
                en: "The system's settings of this app, for a permission the person refused before.",
                ko: "시스템의 앱 설정입니다. 사용자가 전에 거절한 권한을 바꾸게 할 때 엽니다.",
              }),
            },
          ]}
          code={`import { opener } from "akanjs/client/native/opener";

await opener.openUrl({ url: "tel:+82212345678" });`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Another app's scheme is named in `native.openUrls`.</strong> The list replaces the default, so
                  keep what you still open: `["https://*:*", "mailto:*", "tel:*", "sms:*"]`.
                </span>
              ),
              ko: (
                <span>
                  <strong>다른 앱의 스킴은 `native.openUrls`에 적습니다.</strong> 목록이 기본값을 대신하므로, 계속 열
                  것도 함께 적습니다. 예: `["https://*:*", "mailto:*", "tel:*", "sms:*"]`.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="browser"
          title={l.trans({ en: "In-App Browser", ko: "인앱 브라우저" })}
          desc={l.trans({
            en: "Shows a website over the app, in the system's browser view with its address bar. A desktop opens the person's browser instead.",
            ko: "앱 위에 웹사이트를 띄웁니다. 주소가 보이는 시스템 브라우저입니다. 데스크톱에서는 사용자의 브라우저가 열립니다.",
          })}
          calls={[
            {
              key: "open({ url, toolbarColor })",
              desc: l.trans({
                en: "Shows the page. The color is for Android's toolbar.",
                ko: "페이지를 띄웁니다. 색은 Android 툴바에 쓰입니다.",
              }),
            },
            { key: "close()", desc: l.trans({ en: "Takes it away.", ko: "닫습니다." }) },
            {
              key: "finished",
              desc: l.trans({ en: "The person closed it.", ko: "사용자가 닫았습니다." }),
            },
            {
              key: "useBrowserFinished(handler)",
              desc: l.trans({ en: "`finished` as a hook.", ko: "`finished`를 훅으로 씁니다." }),
            },
          ]}
          code={`import { openExternalUrl } from "akanjs/client/native";

await openExternalUrl("https://akanjs.com/terms");`}
          notes={[
            l.trans({
              en: "`openExternalUrl` picks the right one: this view for a website, another app for `mailto:` or `tel:`, a new tab in a browser.",
              ko: "`openExternalUrl`이 알맞은 쪽을 고릅니다. 웹사이트는 이 화면, `mailto:`와 `tel:`은 다른 앱, 브라우저에서는 새 탭입니다.",
            }),
          ]}
        />
        <NativeFeature
          id="auth-session"
          title={l.trans({ en: "Sign-In Session", ko: "로그인 세션" })}
          desc={l.trans({
            en: "Signs in with another service in the system's browser, and hands the page the address it came back with.",
            ko: "시스템 브라우저에서 다른 서비스로 로그인하고, 돌아온 주소를 페이지에 건네줍니다.",
          })}
          calls={[
            {
              key: "start({ url, callbackScheme, ephemeral })",
              type: "{ url }",
              desc: l.trans({
                en: "Opens the service's page and waits. The answer holds the `code` or the `error` in its query.",
                ko: "서비스의 페이지를 열고 기다립니다. 답으로 온 주소의 쿼리에 `code`나 `error`가 있습니다.",
              }),
            },
          ]}
          code={`import { authSession } from "akanjs/client/native/auth-session";

const { url } = await authSession.start({
  url: signInUrl,
  callbackScheme: "myapp",
});
const code = new URL(url).searchParams.get("code");`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>The scheme must be the app's own.</strong> Write it in `native.deepLinks.schemes`. The person
                  who closes the page ends the call with `CANCELLED`.
                </span>
              ),
              ko: (
                <span>
                  <strong>스킴은 앱의 것이어야 합니다.</strong> `native.deepLinks.schemes`에 적습니다. 사용자가 페이지를
                  닫으면 호출은 `CANCELLED`로 끝납니다.
                </span>
              ),
            }),
            l.trans({
              en: "Check the `state` you sent, and exchange the code on your server. In a browser, redirect the page itself instead.",
              ko: "보낸 `state`가 맞는지 확인하고 코드는 서버에서 교환합니다. 브라우저에서는 페이지 자체를 이동시킵니다.",
            }),
          ]}
        />
        <NativeFeature
          id="http"
          title="HTTP"
          desc={l.trans({
            en: "A request the app sends instead of the page, for a server that refuses a page's `fetch`. It reaches the servers your page may call (`native.csp`): every `https` one, unless you say otherwise.",
            ko: "페이지 대신 앱이 보내는 요청입니다. 페이지의 `fetch`를 받지 않는 서버에 씁니다. 페이지가 요청할 수 있는 서버(`native.csp`)에 닿으며, 따로 정하지 않으면 모든 `https` 서버입니다.",
          })}
          calls={[
            {
              key: "request({ url, method, headers, body, responseType })",
              type: "{ status, headers, data }",
              desc: l.trans({
                en: "Answers any status, 404 too. `responseType` is `text`, `json` or `base64`.",
                ko: "404를 포함해 어떤 상태든 답합니다. `responseType`은 `text`, `json`, `base64`입니다.",
              }),
            },
            {
              key: "fetch(url, options)",
              desc: l.trans({
                en: "The same in the shape of the page's `fetch`.",
                ko: "페이지의 `fetch`와 같은 모양으로 씁니다.",
              }),
            },
          ]}
          code={`import { http } from "akanjs/client/native/http";

const { status, data } = await http.request({
  url: "https://printer.example/status",
  responseType: "json",
});`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>The page can read every answer of those servers.</strong> No CORS rule holds it back, and
                  `csp: false` opens every address. To allow fewer, write the whole policy as a string in `native.csp`.
                </span>
              ),
              ko: (
                <span>
                  <strong>페이지는 그 서버들의 답을 모두 읽을 수 있습니다.</strong> CORS가 막아 주지 않으며, `csp:
                  false`면 모든 주소가 열립니다. 서버를 줄이려면 `native.csp`에 정책 전체를 문자열로 적습니다.
                </span>
              ),
            }),
            l.trans({
              en: 'A server without `https` is named: `csp: { "connect-src": ["http://192.168.0.20:8080"] }`. By default a phone refuses plain `http`, with `PERMISSION_DENIED`.',
              ko: '`https`가 아닌 서버는 `csp: { "connect-src": ["http://192.168.0.20:8080"] }`처럼 적습니다. 폰은 기본으로 `http`를 막아 `PERMISSION_DENIED`로 끝냅니다.',
            }),
            l.trans({
              en: "It keeps no cookies, and a redirect to a server that is not listed answers `NOT_ALLOWED` too. Call the server a desktop app carries with `fetch`.",
              ko: "쿠키를 간직하지 않습니다. 목록에 없는 서버로 가는 리다이렉트도 `NOT_ALLOWED`로 끝납니다. 데스크톱 앱에 든 서버는 `fetch`로 부릅니다.",
            }),
          ]}
        />
        <DocsToc />
      </Scroll>
    );
  });
