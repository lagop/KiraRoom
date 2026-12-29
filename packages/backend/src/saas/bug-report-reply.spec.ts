import { BadGatewayException, ConflictException } from "@nestjs/common";
import { BugReportAdminController } from "./bug-report-admin.controller";

/** Answering whoever sent a report from the console (round 5, 8). */
function build(over: Record<string, unknown> = {}, sends = true) {
  const update = jest.fn(async ({ data }: any) => data);
  const prisma: any = {
    bugReport: {
      findUnique: jest.fn(async () => ({
        id: "r1", status: "open", tenantId: "t1", resolvedAt: null, subject: "No carga la agenda",
        email: null, author: { email: "salon@x.test" }, ...over,
      })),
      update,
    },
  };
  const email = { sendBugReportReply: jest.fn(async () => ({ success: sends })) };
  const audit = { record: jest.fn(async () => undefined) };
  const controller = new BugReportAdminController(prisma, audit as any, email as any);
  const patch = (dto: any) => controller.update("r1", dto, { user: { id: "saas-1", role: "saas_owner" } });
  return { patch, update, email, audit };
}

describe("PATCH /saas/bug-reports/:id", () => {
  it("emails the reply and keeps it; the internal notes are never sent", async () => {
    const b = build();
    await b.patch({ status: "resolved", resolution: "nota interna", reply: " Ya funciona. " });
    expect(b.email.sendBugReportReply).toHaveBeenCalledWith({
      to: "salon@x.test", reportId: "r1", subject: "No carga la agenda", resolved: true, reply: "Ya funciona.",
    });
    expect(b.update.mock.calls[0][0].data).toMatchObject({ reply: "Ya funciona.", repliedAt: expect.any(Date) });
  });

  it("can only say it is resolved, and writes to nobody unless asked", async () => {
    const told = build();
    await told.patch({ status: "resolved", notifyReporter: true });
    expect(told.email.sendBugReportReply).toHaveBeenCalledWith(expect.objectContaining({ resolved: true, reply: null }));
    const quiet = build();
    await quiet.patch({ status: "triaged" });
    expect(quiet.email.sendBugReportReply).not.toHaveBeenCalled();
    expect(quiet.update.mock.calls[0][0].data).not.toHaveProperty("repliedAt");
  });

  it("changes nothing when the email does not leave or there is no address", async () => {
    const failed = build({}, false);
    await expect(failed.patch({ status: "resolved", reply: "Hola" })).rejects.toBeInstanceOf(BadGatewayException);
    expect(failed.update).not.toHaveBeenCalled();
    const nobody = build({ author: null });
    await expect(nobody.patch({ status: "resolved", reply: "Hola" })).rejects.toBeInstanceOf(ConflictException);
    expect(nobody.update).not.toHaveBeenCalled();
  });
});
