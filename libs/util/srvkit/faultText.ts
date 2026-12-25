//* What may be kept of an error. A message can carry what a person wrote, a name, a file or an address, so a word stays only when it is on the list below or stands where an engine puts a name out of the code; every other word leaves "…".
export class FaultText {
  static readonly maxMessage = 160;
  static readonly maxFrames = 5;
  static readonly maxPlace = 100;
  static readonly gap = "…";
  static readonly #maxRead = 2_000;
  static readonly #maxLine = 300;
  static readonly #errorName = /^[A-Z][A-Za-z]{2,39}$/;
  static readonly #errorKey = /^[a-z][A-Za-z0-9]{0,39}\.error\.[A-Za-z0-9]{1,59}$/;
  static readonly #placeShape = /^[\w:/?&=.\-@[\]()*]{1,100}$/;
  //? Two patterns, since a stranger writes the line: in one, the caller, the address and the file each try every split of the others.
  static readonly #frameFile = /([\w.-]{1,60}\.[cm]?[jt]sx?):(\d+):(\d+)\)?$/;
  static readonly #frameCaller = /^(?:at\s+)?(?:async\s+)?(?:([^\s(@]{1,80})[\s(@]+|@|\()?[^\s()]*$/;
  static readonly #functionName = /^[\w$#.<>]{1,80}$/;
  static readonly #code = /^(?:E[A-Z]{3,15}|SQLITE_[A-Z_]{2,30}|[45]\d\d)$/;
  static readonly #cleaned = /^(?:read|set) [\w$]{1,40} of (?:null|undefined)$/;
  static readonly #edges = /^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g;
  static readonly #words = new Set(
    `a aborted abort access already an and answer answered any api argument arguments array as async at await away back be became before
    been body boolean broke broken buffer busy but by bytes call called calling can cannot cause change changed channel character chunk
    circular class cleanup client close closed code column computer connect connection constant constraint constructor content converting
    copy could css database date deadline declared define defined delete denied depth destroyed did disk do does done down duplicate
    during dynamically each element empty end ended engine entry error event exceeded execute exist exists exit expected expired
    export expression fail failed failure fetch fetching field file files find first for forbidden format found from full function
    gave get getting given gone had handler has have header http hydration id identifier if illegal import imported in index
    initialization initialize initialized input insert instance instead insufficient internal into invalid invariant is it item
    iterable its job json key kept known large last late length limit line list load loading local lock locked long longer lost made
    mail many match maximum may media memory message method migration missing mode module more moved must name nan negative network
    never new next no node non not nothing null number object of off old on once one only open opened operation option or order other
    out outside overflow own page parse parsing part password path payload permission permitted pipe place point policy port position
    private process promise properties property protocol provided proxy push query queue quota range rate reach reached read reading
    reason received recorded recursion redirect ref refused reject rejected release removed render rendered rendering replace reply
    request required reset resolve resolved resource response result retry retrying return returned row rows run running same save
    saved schedule schema script send sent server session set setting shape should side signal size skipped socket some sql stack
    start started state status step still stop stopped storage store stored stream string structure style such supported syntax
    table text than that the their them then there this thread time timed timeout times to token too transaction tried true
    false try turn twice type unable unauthorized undefined unexpected unhandled uninitialized unique unknown unlock unreachable
    unreadable unsupported until up update updated upload upon url use used user valid value variable version wait waiting was
    websocket were when which while whole will with within without worker would write writing written wrong yet your zero`.split(
      /\s+/,
    ),
  );

  static nameOf(name: unknown) {
    return typeof name === "string" && FaultText.#errorName.test(name) ? name : "Error";
  }

  static messageOf(raw: unknown) {
    if (typeof raw !== "string") return "";
    const line = raw.slice(0, FaultText.#maxRead).trim().split("\n")[0]?.trim() ?? "";
    if (FaultText.#errorKey.test(line) || FaultText.#cleaned.test(line)) return line;
    return (FaultText.#engineLineOf(line) ?? FaultText.#knownWordsOf(line)).slice(0, FaultText.maxMessage);
  }

  static placeOf(raw: unknown) {
    return typeof raw === "string" && FaultText.#placeShape.test(raw) ? raw : "";
  }

  static framesOf(stack: unknown, maxNum = FaultText.maxFrames) {
    if (typeof stack !== "string") return [];
    const frames: string[] = [];
    for (const line of stack.slice(0, 8_000).split("\n")) {
      if (line.length > FaultText.#maxLine) continue;
      const written = line.trim();
      const found = FaultText.#frameFile.exec(written);
      const caller = found && FaultText.#frameCaller.exec(written.slice(0, found.index));
      if (!caller) continue;
      const [, file = "", row = "", column = ""] = found;
      const [, name = ""] = caller;
      const called = FaultText.#functionName.test(name) ? `${name} ` : "";
      frames.push(`${called}${file}:${row.slice(0, 7)}:${column.slice(0, 7)}`);
      if (frames.length === maxNum) break;
    }
    return frames;
  }

  static functionOf(frame: string | undefined) {
    const [name = "", file] = (frame ?? "").split(" ");
    return file ? name : "";
  }

  static #engineLineOf(line: string) {
    const react = /Minified React error #(\d{1,4})/.exec(line);
    if (react) return `Minified React error #${react[1]}`;
    const chrome =
      /^Cannot (read|set) propert(?:y|ies) of (null|undefined) \((?:reading|setting) '([\w$]{1,40})'\)/.exec(line);
    if (chrome) return `${chrome[1]} ${chrome[3]} of ${chrome[2]}`;
    const safari = /^(null|undefined) is not an object \(evaluating '([^']{1,200})'\)/.exec(line);
    if (safari) {
      const [, isEmpty, expression = ""] = safari;
      const read = /\.([\w$]{1,40})(?:\s*=(?!=).*|\(.*|\[.*)?$/.exec(expression)?.[1];
      return read
        ? `${/[^=]=[^=]/.test(expression) ? "set" : "read"} ${read} of ${isEmpty}`
        : `${isEmpty} is not an object`;
    }
    const wrong = /^([\w$.]{1,60}) is not (defined|a function|a constructor|iterable)\b/.exec(line);
    if (wrong) return `${wrong[1]} is not ${wrong[2]}`;
    return null;
  }

  static #knownWordsOf(line: string) {
    const parts = line.split(/\s+/).map((word) => {
      const bare = word.replace(FaultText.#edges, "");
      if (FaultText.#code.test(bare) || FaultText.#words.has(bare.toLowerCase()))
        return /[:,]$/.test(word) ? `${bare}${word.at(-1)}` : bare;
      return FaultText.gap;
    });
    const kept = parts.filter((part, idx) => part !== FaultText.gap || parts[idx - 1] !== FaultText.gap);
    return kept.every((part) => part === FaultText.gap) ? "" : kept.join(" ");
  }
}
