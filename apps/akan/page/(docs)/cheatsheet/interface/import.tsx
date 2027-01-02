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
    const title = lang === "ko" ? "Interface: 파일 가져오기 | Akan.js" : "Interface: Import A File | Akan.js";
    const description =
      lang === "ko"
        ? "엑셀에서 저장한 CSV를 읽고, 저장하기 전에 틀린 줄을 보여 주고, 서버가 멈춰도 이어서 10만 행을 쓰기."
        : "Read a CSV saved by Excel, show the wrong lines before anything is stored, and write 100,000 rows that go on after a stopped server.";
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

    const shapeColumns = [
      { key: "fact", label: l.trans({ en: "What Excel saves", ko: "엑셀이 저장하는 모양" }) },
      { key: "duty", label: l.trans({ en: "What the reader does", ko: "읽는 쪽이 하는 일" }) },
    ];
    const shapeRows = [
      {
        fact: l.trans({
          en: "CP949 on a Korean PC, UTF-16 as “Unicode text”.",
          ko: "한국어 PC에서는 CP949, “유니코드 텍스트”는 UTF-16.",
        }),
        duty: l.trans({
          en: "Tells them by the first bytes, and by what is no UTF-8.",
          ko: "첫 바이트와, UTF-8이 아닌지로 구분합니다.",
        }),
      },
      {
        fact: l.trans({
          en: "`;` between cells where a comma is the decimal mark.",
          ko: "소수점이 쉼표인 나라에서는 칸 사이가 `;`.",
        }),
        duty: l.trans({
          en: "Counts the marks in the first line, or reads `sep=;`.",
          ko: "첫 줄에서 많은 것을 고르거나 `sep=;`를 읽습니다.",
        }),
      },
      {
        fact: l.trans({ en: "A line end inside a quoted cell.", ko: "따옴표로 묶은 칸 안의 줄바꿈." }),
        duty: l.trans({ en: "Reads cell by cell, never line by line.", ko: "줄이 아니라 칸 단위로 읽습니다." }),
      },
      {
        fact: l.trans({ en: "`1.234,50` and `31.12.2026`.", ko: "`1.234,50`과 `31.12.2026`." }),
        duty: l.trans({ en: "Asks the person for the country.", ko: "어느 나라 형식인지 사람에게 묻습니다." }),
      },
    ];

    const readNotes: Note[] = [
      {
        lead: l.trans({ en: "Look at the whole file.", ko: "파일 전체를 봅니다." }),
        body: l.trans({
          en: "The first Korean letter may stand in the last line, so one wrong byte anywhere means CP949. `euc-kr` is its name in a `TextDecoder`.",
          ko: "첫 한글이 마지막 줄에 있을 수도 있습니다. 어디든 UTF-8이 아닌 바이트가 있으면 CP949입니다. `TextDecoder`에서는 `euc-kr`이라고 씁니다.",
        }),
      },
      {
        lead: l.trans({ en: "Never guess the country.", ko: "나라는 추측하지 않습니다." }),
        body: l.trans({
          en: "`1.234` is a thousand in Germany and little more than one in the US, and `03/04/2026` is two different days. Let the person choose beside the file, and refuse what does not fit.",
          ko: "`1.234`는 독일에서는 천이 넘고 미국에서는 1이 조금 넘습니다. `03/04/2026`도 나라마다 다른 날입니다. 파일을 고를 때 함께 선택하게 하고, 맞지 않는 값은 거절하세요.",
        }),
      },
      {
        lead: l.trans({ en: "A won sign may read as `\\`.", ko: "원화 기호가 `\\`로 읽힐 수 있습니다." }),
        body: l.trans({
          en: "In CP949 both are the same byte. Take it off the front of an amount as you do `₩`.",
          ko: "CP949에서는 둘이 같은 바이트입니다. 금액 앞에서 `₩`처럼 떼어 내세요.",
        }),
      },
    ];

    const writeNotes: Note[] = [
      {
        lead: l.trans({ en: "`written` moves with its rows.", ko: "`written`은 행과 함께 움직입니다." }),
        body: l.trans({
          en: "`noteWritten` is an `updateOne` that matches the old number, in the transaction of the 500 rows. After a stopped server the queue runs the job again, and it goes on behind the last rows stored.",
          ko: "`noteWritten`은 이전 숫자와 맞을 때만 바꾸는 `updateOne`이고, 500행과 같은 트랜잭션에 있습니다. 서버가 멈추면 큐가 일을 다시 실행하고, 마지막으로 저장한 행 뒤에서 이어집니다.",
        }),
      },
      {
        lead: l.trans({ en: "Write new rows together.", ko: "새 행은 한꺼번에 씁니다." }),
        body: l.trans({
          en: "`createItemMany` writes 500 in one go, where `bulkWrite` sends a statement for each. On Postgres 100,000 new rows take seconds one way and minutes the other.",
          ko: "`createItemMany`는 500행을 한 번에 쓰고, `bulkWrite`는 행마다 문장을 보냅니다. Postgres에서 새 행 10만 개는 한쪽이 몇 초, 다른 쪽이 몇 분입니다.",
        }),
      },
      {
        lead: l.trans({ en: "The same file twice changes nothing.", ko: "같은 파일을 두 번 넣어도 그대로입니다." }),
        body: l.trans({
          en: "Rows are found again by their `sku`, and equal ones are left alone. A unique index on `company` and `sku` keeps two imports at once from adding a row twice.",
          ko: "행은 `sku`로 다시 찾고, 같은 행은 건드리지 않습니다. `company`와 `sku`의 unique 인덱스는 가져오기 두 개가 동시에 돌아도 행이 두 번 생기지 않게 합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Other people go on working.", ko: "다른 사람은 계속 일합니다." }),
        body: l.trans({
          en: "Each 500 rows are a transaction of their own, and other writes get in between. One transaction over the whole file would hold them up to the end.",
          ko: "500행마다 트랜잭션이 따로라서 그 사이에 다른 쓰기가 들어갑니다. 파일 전체를 트랜잭션 하나로 쓰면 끝날 때까지 모두 기다립니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Import A File", ko: "파일 가져오기" })}>
          <Docs.Title>{l.trans({ en: "Import A File", ko: "파일 가져오기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A customer brings their products in a CSV file from Excel. Excel never says how it saved the file, and it differs by country:",
                ko: "고객이 상품을 엑셀에서 저장한 CSV로 가져옵니다. 엑셀은 어떻게 저장했는지 알려 주지 않고, 나라마다 다릅니다:",
              })}
            </div>
            <Docs.Table columns={shapeColumns} rows={shapeRows} />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The import is a row of its own, `itemImport`: the stored file, a status, the errors found, and how many rows are `written`. It reads the file first, shows what is wrong, and writes only when the person says so.",
                  ko: "가져오기는 `itemImport`라는 행 하나입니다. 저장한 파일, 상태, 찾은 오류, 지금까지 쓴 행 수 `written`을 담습니다. 먼저 읽어서 틀린 곳을 보여 주고, 사람이 확인한 뒤에만 씁니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="read" title={l.trans({ en: "Read What Excel Saved", ko: "엑셀이 저장한 것 읽기" })}>
          <Docs.Title>{l.trans({ en: "Read What Excel Saved", ko: "엑셀이 저장한 것 읽기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Bytes to text, text to rows, and a cell to an amount:",
                ko: "바이트를 글자로, 글자를 행으로, 칸을 금액으로 바꿉니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/common/sheetFile.ts"
            code={`export class SheetFile {
  static textOf(bytes: Uint8Array) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder("euc-kr").decode(bytes);
    }
  }
  static separatorOf(firstLine: string) {
    const named = /^sep=([;,\\t])/i.exec(firstLine)?.[1];
    if (named) return named;
    const countOf = (mark: string) => firstLine.split(mark).length;
    return [";", "\\t"].reduce((most, mark) => (countOf(mark) > countOf(most) ? mark : most), ",");
  }
  static *rowsOf(text: string): Generator<string[]> {
    const firstLine = /^[^\\r\\n]*/.exec(text)?.[0] ?? "";
    const separator = SheetFile.separatorOf(firstLine);
    const cell = new RegExp(\`(?:"((?:[^"]|"")*)"|([^\${separator}\\\\r\\\\n]*))(\${separator}|\\\\r\\\\n|\\\\n|\\\\r|$)\`, "y");
    if (/^sep=/i.test(firstLine)) cell.lastIndex = firstLine.length;
    let row: string[] = [];
    while (cell.lastIndex < text.length) {
      const [, quoted, plain = "", end] = cell.exec(text) ?? [];
      row.push(quoted?.replaceAll('""', '"') ?? plain);
      if (end === separator) continue;
      if (row.some((value) => value.trim())) yield row;
      row = [];
    }
    if (row.length) yield row;
  }
  static centsOf(text: string, decimal: "," | ".") {
    const plain = text.trim().replace(/^[₩\\\\€$]\\s?|\\s?(원|€|EUR)$/g, "");
    const shape = decimal === "," ? /^(\\d{1,3}(\\.\\d{3})+|\\d+)(,\\d{1,2})?$/ : /^(\\d{1,3}(,\\d{3})+|\\d+)(\\.\\d{1,2})?$/;
    if (!shape.test(plain)) return null;
    return Math.round(Number(plain.replaceAll(decimal === "," ? "." : ",", "").replace(",", ".")) * 100);
  }
}`}
          />
          <Docs.Description>{notes(readNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="preview" title={l.trans({ en: "Show The Wrong Lines", ko: "틀린 줄 보여 주기" })}>
          <Docs.Title>{l.trans({ en: "Show The Wrong Lines", ko: "틀린 줄 보여 주기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A queued job reads the file and keeps what it finds. Count every bad line but store the first 200, as a file in the wrong format is wrong on each one:",
                  ko: "큐의 일이 파일을 읽고 결과를 남깁니다. 틀린 줄은 모두 세되 앞의 200개만 저장합니다. 형식이 통째로 틀린 파일은 모든 줄이 틀리기 때문입니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/itemImport/itemImport.service.ts"
            code={`async read(itemImportId: string) {
  const itemImport = await this.getItemImport(itemImportId);
  if (itemImport.status !== "reading") return;
  const { rows, bad } = ItemSheet.read(await this.textOf(itemImport), itemImport.decimal);
  await itemImport.set({ status: "read", rows: rows.length, badRows: bad.length, errors: bad.slice(0, 200) }).save();
}
async start(itemImportId: string) {
  if (!(await this.itemImportModel.start(itemImportId))) throw new Err.Conflict("itemImport.error.notReady");
  await this.itemImportSignal.writeImport(itemImportId, { attempts: 5, backoff: 1000 });
}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`ItemSheet.read` is yours: it finds the columns by the names in the first row, turns each row into an item, and gives `{ line, column, problem, text }` for what it cannot read, a `sku` met twice included. `start` is an `updateOne` from `read` to `writing`, so a second press of the button is a 409.",
                  ko: "`ItemSheet.read`는 직접 만듭니다. 첫 행의 이름으로 열을 찾고, 행을 item으로 바꾸고, 읽지 못한 것과 두 번 나온 `sku`는 `{ line, column, problem, text }`로 돌려줍니다. `start`는 `read`에서 `writing`으로 바꾸는 `updateOne`이라, 버튼을 두 번 누르면 409입니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="write" title={l.trans({ en: "Write 100,000 Rows", ko: "10만 행 쓰기" })}>
          <Docs.Title>{l.trans({ en: "Write 100,000 Rows", ko: "10만 행 쓰기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A deploy may stop the server in the middle. Write in pieces, and count each piece in its own transaction:",
                  ko: "배포 때문에 서버가 도중에 멈출 수 있습니다. 나눠서 쓰고, 나눈 만큼을 같은 트랜잭션에서 셉니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/itemImport/itemImport.service.ts"
            code={`async write(itemImportId: string) {
  const itemImport = await this.getItemImport(itemImportId);
  if (itemImport.status !== "writing") return;
  const { rows } = ItemSheet.read(await this.textOf(itemImport), itemImport.decimal);
  for (let from = itemImport.written; from < rows.length; from += 500) {
    const part = rows.slice(from, from + 500);
    await this.transaction(async () => {
      const isOurs = await this.itemImportModel.noteWritten(itemImportId, from, from + part.length); // [!code highlight]
      if (!isOurs) throw new Err.Conflict("itemImport.error.notReady");
      await this.itemService.putRows(itemImport.company, part);
    });
  }
  await this.itemImportModel.finish(itemImportId);
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/item/item.service.ts"
            code={`async putRows(companyId: string, rows: ItemRow[]) {
  const skus = rows.map(({ sku }) => sku);
  const stored = new Map((await this.listOfSkus(companyId, skus, { limit: 500 })).map((item) => [item.sku, item]));
  const made = rows.filter(({ sku }) => !stored.has(sku));
  const changes = rows.flatMap((row) => {
    const item = stored.get(row.sku);
    return item && (item.title !== row.title || item.price !== row.price) ? [{ id: item.id, row }] : [];
  });
  if (made.length) await this.createItemMany(made.map((row) => ({ ...row, company: companyId })));
  if (changes.length) await this.itemModel.changeRows(changes);
}`}
          />
          <Docs.Description>
            {notes(writeNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/general/file",
                  title: l.trans({ en: "File Management", ko: "파일 관리" }),
                  desc: l.trans({
                    en: "Take the upload and keep it where only you can read it.",
                    ko: "올린 파일을 받아 나만 읽을 수 있는 곳에 둡니다.",
                  }),
                },
                {
                  href: "/cheatsheet/interface/crud",
                  title: l.trans({ en: "CRUD", ko: "CRUD" }),
                  desc: l.trans({
                    en: "The way out: a CSV export as a stream, safe to open in Excel.",
                    ko: "반대 방향입니다. 엑셀에서 열어도 안전한 CSV를 스트림으로 내보냅니다.",
                  }),
                },
                {
                  href: "/cheatsheet/performance/queue",
                  title: l.trans({ en: "Queueing", ko: "큐" }),
                  desc: l.trans({
                    en: "Retries, delays and which server runs the work.",
                    ko: "재시도와 지연, 그리고 일을 맡을 서버.",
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
