import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { Chance, OtherServer } from "@libs/util/srvkit/otherServer.spec";
import { dayjs } from "akanjs/base";
import { getLiveService } from "akanjs/test";

import type { SummaryService } from "../lib/summary/summary.service";
import type { UserService } from "../lib/user/user.service";

const roundNum = Number(process.env.SHARED_TWO_SERVERS_ROUNDS ?? 20);
const firstSeed = Number(process.env.SHARED_TWO_SERVERS_SEED ?? 1);
setDefaultTimeout(roundNum * 5_000 + 60_000);

describe("Two servers on one database, for one account", () => {
  const chance = new Chance(firstSeed);
  let other: OtherServer;
  let here: UserService, leaving: UserService;
  let summaryService: SummaryService;
  let userId: string;

  beforeAll(async () => {
    await adminSpec.getAdminAgentWithInitialize();
    userId = (await userSpec.getUserAgentWithPassword()).user.id;
    here = getLiveService<UserService>("user");
    summaryService = getLiveService<SummaryService>("summary");
    other = new OtherServer(here, new Chance(firstSeed));
    leaving = other.twin(here);
  });

  afterAll(() => other.restore());

  const together = async (...works: (() => Promise<unknown>)[]) =>
    await Promise.all(
      works.map(async (work) => {
        await Bun.sleep(6 * chance.next());
        return await other.told(work);
      }),
    );
  const statusOf = async () => (await here.getUser(userId)).status;
  const release = async () => {
    if ((await statusOf()) === "restricted") await here.releaseUser(userId);
  };

  it("keeps an account restricted that an admin restricts again while its first restriction runs out", async () => {
    for (let round = 0; round < roundNum; round += 1) {
      await here.restrictUser(userId, "spam", dayjs().subtract(1, "minute"));
      const [, told] = await together(
        () => here.releaseExpiredRestrictions(),
        () => leaving.restrictUser(userId, "threats", dayjs().add(1, "day")),
      );
      expect(told).toBe("saved");
      expect(await statusOf()).toBe("restricted");
      expect((await here.getRestrictInfo(userId))?.reason).toBe("threats");
    }
    await release();
  });

  it("keeps an account restricted that its owner wakes at the same moment", async () => {
    for (let round = 0; round < roundNum; round += 1) {
      await here.dormantUser(userId);
      await together(
        () => here.wakeUser(userId),
        () => leaving.restrictUser(userId, "threats", dayjs().add(1, "day")),
      );
      expect(await statusOf()).toBe("restricted");
      await release();
    }
  });

  it("leaves an account that needs no change as it is stored, and tells no hook of it", async () => {
    const updatedAt = dayjs().subtract(1, "hour");
    await here.userModel.User.updateOne({ id: userId }, { updatedAt });
    const saved = spyOn(here, "_postUpdate");
    expect((await here.wakeUser(userId)).status).toBe("active");
    expect((await here.getUser(userId)).updatedAt.valueOf()).toBe(updatedAt.valueOf());
    expect(saved).not.toHaveBeenCalled();
    saved.mockRestore();
  });

  it("counts an account once that two admins restrict together", async () => {
    const before = (await summaryService.getActiveSummary()).restrictedUser;
    for (let round = 0; round < roundNum; round += 1) {
      await together(
        () => here.restrictUser(userId, "spam", null),
        () => leaving.restrictUser(userId, "threats", null),
      );
      expect((await summaryService.getActiveSummary()).restrictedUser).toBe(before + 1);
      await release();
    }
  });

  it("keeps an account restricted that is put to sleep at the same moment", async () => {
    for (let round = 0; round < roundNum; round += 1) {
      await together(
        () => here.dormantUser(userId),
        () => leaving.restrictUser(userId, "threats", null),
      );
      expect(await statusOf()).toBe("restricted");
      await release();
    }
  });

  it("counts an account once that two admins release together", async () => {
    const before = (await summaryService.getActiveSummary()).restrictedUser;
    for (let round = 0; round < roundNum; round += 1) {
      await here.restrictUser(userId, "spam", null);
      const told = await together(
        () => here.releaseUser(userId),
        () => leaving.releaseUser(userId),
      );
      expect(told.toSorted()).toEqual(["refused", "saved"]);
      expect((await summaryService.getActiveSummary()).restrictedUser).toBe(before);
    }
  });

  it("keeps an account restricted that an admin restricts again while its owner signs in", async () => {
    for (let round = 0; round < roundNum; round += 1) {
      const user = await here.restrictUser(userId, "spam", dayjs().subtract(1, "minute"));
      await together(
        () => here._assertSignable(user),
        () => leaving.restrictUser(userId, "threats", dayjs().add(1, "day")),
      );
      expect(await statusOf()).toBe("restricted");
    }
    await release();
  });
});
