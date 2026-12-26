import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { CodeAgentEventBody, CodeAgentInputOrigin, CodeAgentProfile } from "../wire";
import { type CodeMail, CodeMailbox } from "./CodeMailbox";

export interface CodeAgentPeersHost {
  profile: CodeAgentProfile;
  paths: () => { workspaceRoot: string; cwd: string };
  session: () => AgentSession;
  emit: (body: CodeAgentEventBody) => void;
  /** Hands the session an input of its own. */
  prompt: (text: string, origin: CodeAgentInputOrigin) => Promise<void>;
}

// The other sessions of the workspace: this one's mailbox among them, and the turn a message to it opens.
export class CodeAgentPeers {
  readonly #host: CodeAgentPeersHost;
  #mailbox: CodeMailbox | undefined;

  constructor(host: CodeAgentPeersHost) {
    this.#host = host;
  }

  get mailbox() {
    return this.#mailbox;
  }

  /** Call once the session has an id. A profile whose sessions keep to themselves gets no mailbox. */
  open() {
    const { store, crossSession } = this.#host.profile.session;
    if (store !== "file" || !crossSession) return;
    const { sessionId, sessionName } = this.#host.session();
    const { workspaceRoot, cwd } = this.#host.paths();
    const dir = akanCodePaths.mailDir(workspaceRoot);
    this.#mailbox = new CodeMailbox(dir, sessionId, sessionName ?? sessionId.slice(0, 8));
    this.#mailbox.open(cwd, (mail) => this.#deliver(mail));
  }

  close() {
    this.#mailbox?.close();
  }

  rename(name: string) {
    this.#mailbox?.rename(name, this.#host.profile.paths.root);
  }

  list() {
    return this.#mailbox?.peers() ?? [];
  }

  send(target: string, text: string) {
    const mailbox = this.#mailbox;
    if (!mailbox) throw new Error("This profile keeps no shared mailbox, so it has no peers.");
    const peer = mailbox.find(target);
    if (!peer) throw new Error(`No live session matches "${target}". Ask for the list first.`);
    mailbox.send(peer.id, text);
    return peer;
  }

  #deliver(mail: CodeMail) {
    const from = `${mail.fromName} (${mail.from.slice(0, 8)})`;
    this.#host.emit({ type: "notice", level: "info", message: `message from ${from}` });
    void this.#host
      .prompt(`Message from another session — ${from}:\n${mail.text}`, { kind: "peer" })
      .catch((error: unknown) => this.#host.emit({ type: "notice", level: "error", message: String(error) }));
  }
}
