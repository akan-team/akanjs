import { expect, test } from "bun:test";
import { scriptedAgents } from "./codeAgentScript.fixture";

const { makeTempRoot, open, profileOf } = scriptedAgents("akan-code-mail-");

test("sessions of one workspace see each other, and a message to one opens a turn of its own there", async () => {
  const root = await makeTempRoot();
  const sender = await open(root, profileOf("local", root));
  const receiver = await open(root, profileOf("local", root));
  try {
    sender.agent.setName("sender");
    receiver.agent.setName("receiver");
    expect(sender.agent.peers().map(({ id, name }) => ({ id, name }))).toEqual([
      { id: receiver.agent.sessionId, name: "receiver" },
    ]);
    expect(() => sender.agent.send("nobody", "hello")).toThrow('No live session matches "nobody"');
    expect(sender.agent.send("receiver", "the schema changed")).toMatchObject({ id: receiver.agent.sessionId });

    const from = `sender (${sender.agent.sessionId.slice(0, 8)})`;
    expect(await receiver.first("turn_end")).toMatchObject({ stopReason: "done" });
    expect(receiver.all("notice")).toMatchObject([{ level: "info", message: `message from ${from}` }]);
    expect(receiver.all("message")[0]).toMatchObject({
      role: "user",
      text: `Message from another session — ${from}:\nthe schema changed`,
      origin: { kind: "peer" },
    });

    const left = receiver.agent.sessionId;
    await receiver.agent.newSession();
    const [peer] = sender.agent.peers();
    expect(peer?.id).toBe(receiver.agent.sessionId);
    expect(peer?.id).not.toBe(left);
    receiver.agent.dispose();
    expect(sender.agent.peers()).toEqual([]);
  } finally {
    sender.agent.dispose();
    receiver.agent.dispose();
  }
}, 20_000);

test("a session that keeps to itself has no peers and cannot send, after a new session too", async () => {
  const root = await makeTempRoot();
  const local = profileOf("local", root);
  const neighbour = await open(root, local);
  try {
    for (const session of [
      { store: "file", crossSession: false },
      { store: "memory", crossSession: true },
    ] as const) {
      const { agent } = await open(root, { ...local, session });
      for (const start of [() => agent.info, () => agent.newSession()]) {
        await start();
        expect(agent.peers()).toEqual([]);
        expect(neighbour.agent.peers()).toEqual([]);
        expect(() => agent.send("anyone", "hello")).toThrow("keeps no shared mailbox");
      }
      agent.dispose();
    }
  } finally {
    neighbour.agent.dispose();
  }
});
