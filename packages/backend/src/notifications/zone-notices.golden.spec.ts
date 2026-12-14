/**
 * What the bell of the panel says outside the agenda, word by word: the
 * in-app notices about time off, a freed slot with people on the wait list,
 * a disputed online payment, a channel that lost its access and the AI
 * receptionist reaching its limit.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/notice.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { TimeOffRequestsService } from "../time-off/time-off-requests.service";
import { TimeOffService } from "../time-off/time-off.service";
import { WaitListService } from "../wait-list/wait-list.service";
import { ConnectEventsService } from "../payments/services/connect-events.service";
import { ACCESS_LOST_NOTICE } from "../channel-health/channel-attention.scheduler";
import { AiConversationCounterService } from "../virtual-receptionist/services/ai-conversation-counter.service";

interface Notice {
  to: string;
  title: string;
  message: string;
}

type Method = (...args: unknown[]) => Promise<unknown>;

/**
 * An instance with only what a notice needs: its own prototype (so its
 * private helpers work) and the fakes given. Every notice written is kept.
 */
function harness(service: { prototype: object }, fakes: Record<string, unknown> = {}) {
  const notices: Notice[] = [];
  const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };
  const notifications = {
    create: async (dto: { userId: string; title: string; message: string }) => {
      notices.push({ to: dto.userId, title: dto.title, message: dto.message });
    },
  };
  const self = Object.assign(Object.create(service.prototype), {
    logger: quiet,
    notifications,
    ...fakes,
  }) as Record<string, Method>;
  const call = async (method: string, ...args: unknown[]) => {
    await self[method](...args);
    return notices;
  };
  return { call, notices };
}

const managers = { user: { findMany: async () => [{ id: "owner", email: null, firstName: "Ana" }] } };
const USER = { id: "staff", tenantId: "tenant-1" };

const ONE_DAY = {
  id: "off-1",
  professionalId: "pro-1",
  kind: "vacation",
  startDate: "2026-12-24",
  endDate: "2026-12-24",
  requestedById: "requester",
};
const RANGE = { ...ONE_DAY, id: "off-2", kind: "day_off", endDate: "2026-12-31" };
const HOURS = { ...ONE_DAY, id: "off-3", kind: "sick_leave", startTime: "10:00", endTime: "12:30" };

describe("the in-app notices outside the agenda, word by word", () => {
  describe("time off", () => {
    const requests = () => harness(TimeOffRequestsService, { prisma: managers, emailsOn: async () => false });

    it("a new request, told to the managers", async () => {
      expect(await requests().call("tellManagers", USER, ONE_DAY, "Marta Gil", 0)).toMatchSnapshot("no clash");
      expect(await requests().call("tellManagers", USER, RANGE, "Marta Gil", 1)).toMatchSnapshot("one clash");
      expect(await requests().call("tellManagers", USER, HOURS, "", 7)).toMatchSnapshot("no name, seven clashes");
    });

    it("the answer, told to who asked", async () => {
      const told = (row: object, opts?: object) => requests().call("tellRequester", USER, row, opts);
      expect(await told({ ...ONE_DAY, status: "approved" })).toMatchSnapshot("approved");
      expect(await told({ ...RANGE, status: "approved", decisionNote: "Disfruta {mucho} $1" })).toMatchSnapshot(
        "approved with a note",
      );
      expect(await told({ ...ONE_DAY, status: "rejected" })).toMatchSnapshot("rejected");
      expect(await told({ ...HOURS, status: "rejected", decisionNote: "Ese día hay boda" })).toMatchSnapshot(
        "rejected with a reason",
      );
      expect(await told({ ...RANGE, status: "pending" }, { expired: true })).toMatchSnapshot("expired");
    });

    it("an absence the salon changed or removed, told to who asked", async () => {
      const service = () => harness(TimeOffService);
      expect(await service().call("tellRequester", USER, ONE_DAY, "time_off_deleted")).toMatchSnapshot("deleted");
      expect(await service().call("tellRequester", USER, RANGE, "time_off_changed", HOURS)).toMatchSnapshot("changed");
    });
  });

  describe("wait list: a freed slot", () => {
    const list = (serviceName: string | null) =>
      harness(WaitListService, {
        prisma: { ...managers, service: { findFirst: async () => (serviceName ? { name: serviceName } : null) } },
      });
    const slot = { date: "2026-03-05", time: "10:30" };

    for (const kind of ["manual", "night", "unreachable"]) {
      it(kind, async () => {
        expect(await list("Corte y peinado").call("tellManagers", "tenant-1", "service-1", 1, slot, kind)).toMatchSnapshot(
          "one waiting",
        );
        expect(await list("Corte y peinado").call("tellManagers", "tenant-1", "service-1", 4, slot, kind)).toMatchSnapshot(
          "four waiting",
        );
        expect(
          await list(null).call("tellManagers", "tenant-1", "service-1", 2, { date: "2026-03-05" }, kind),
        ).toMatchSnapshot("no service name, no time");
        expect(await list(null).call("tellManagers", "tenant-1", "service-1", 1, {}, kind)).toMatchSnapshot("no date");
      });
    }
  });

  describe("online payments: a dispute", () => {
    const dispute = async (type: string, status: string, dueBy?: number) => {
      const told: Array<{ title: string; message: string }> = [];
      const h = harness(ConnectEventsService, {
        prisma: {
          payment: {
            findFirst: async () => ({
              id: "pay-1",
              tenantId: "tenant-1",
              appointmentId: "appt-1",
              metadata: { online: true, stripeAccount: "acct_1" },
            }),
            update: async () => undefined,
          },
        },
        alerts: {
          tellManagers: async (_tenantId: string, notice: { title: string; message: string }) => {
            told.push({ title: notice.title, message: notice.message });
          },
        },
      });
      await h.call(
        "recordDispute",
        {
          id: "dp_1",
          status,
          reason: "fraudulent",
          amount: 4550,
          payment_intent: "pi_1",
          evidence_details: dueBy ? { due_by: dueBy } : undefined,
        },
        "acct_1",
        type,
      );
      return told;
    };

    it("opened, won and lost", async () => {
      // 2026-03-20 12:00 UTC: the same day in every time zone a build runs in.
      const dueBy = Date.UTC(2026, 2, 20, 12) / 1000;
      expect(await dispute("charge.dispute.created", "needs_response", dueBy)).toMatchSnapshot("opened, with a deadline");
      expect(await dispute("charge.dispute.created", "needs_response")).toMatchSnapshot("opened, no deadline");
      expect(await dispute("charge.dispute.closed", "won")).toMatchSnapshot("won");
      expect(await dispute("charge.dispute.closed", "lost")).toMatchSnapshot("lost");
    });
  });

  it("a channel that lost its access", () => {
    expect(ACCESS_LOST_NOTICE).toMatchSnapshot();
  });

  describe("the AI receptionist at its limit", () => {
    const counter = () =>
      harness(AiConversationCounterService, {
        prisma: { ...managers, tenant: { updateMany: async () => ({ count: 1 }) } },
      });

    it("the month's and the day's", async () => {
      expect(await counter().call("notifyCapReached", "tenant-1", "cap_exceeded", 1500)).toMatchSnapshot("month");
      expect(await counter().call("notifyCapReached", "tenant-1", "daily_cap_exceeded", 300)).toMatchSnapshot("day");
    });
  });

  it("every case above wrote its notice", async () => {
    // Guards the harness: a method that fails inside its own try/catch would
    // write nothing and leave an empty snapshot.
    const requests = harness(TimeOffRequestsService, { prisma: managers, emailsOn: async () => false });
    expect(await requests.call("tellManagers", USER, ONE_DAY, "Marta Gil", 0)).toHaveLength(1);
    expect(await requests.call("tellRequester", USER, { ...ONE_DAY, status: "approved" })).toHaveLength(2);
    expect(await harness(TimeOffService).call("tellRequester", USER, ONE_DAY, "time_off_deleted")).toHaveLength(1);
    const list = harness(WaitListService, { prisma: { ...managers, service: { findFirst: async () => null } } });
    expect(await list.call("tellManagers", "tenant-1", "service-1", 1, {}, "night")).toHaveLength(1);
    const counter = harness(AiConversationCounterService, {
      prisma: { ...managers, tenant: { updateMany: async () => ({ count: 1 }) } },
    });
    expect(await counter.call("notifyCapReached", "tenant-1", "cap_exceeded", 1500)).toHaveLength(1);
  });
});
