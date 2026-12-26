import { SalonCopilotToolsService, technicalNotesOf } from "../assistant/tools/salon-copilot-tools";
import { VoiceKeyGuard, VoiceKeysService } from "./voice-keys.service";
import { wav } from "./test-wav";
import { VoiceService } from "./voice.service";

const user = { id: "u-1", tenantId: "t-1", role: "staff" };
const USAGE = { monthly: 2000, used: 1, remaining: 1999, packRemaining: 0, warn: false, resetsOn: "2027-01-01", pack: null };

function setup(heard: string | Error, opts: { access?: string; reservation?: object | null; overCap?: boolean; card?: object; byVoice?: boolean } = {}) {
  const card = { tenantId: "t-1", toolName: "reschedule_appointment", toolInput: {}, viaVoice: true, status: "pending", expiresAt: new Date(Date.now() + 60_000), id: "a-1", ...opts.card };
  const usage = {
    access: jest.fn(async () => opts.access ?? "ready"),
    usage: jest.fn(async () => USAGE),
    reserve: jest.fn(async () => (opts.reservation === undefined ? { tenantId: "t-1", month: "2026-12", paidBy: "plan" } : opts.reservation)),
    release: jest.fn(),
    recordOrder: jest.fn(async () => "o-1"),
  };
  const transcription = {
    transcribe: jest.fn(async (..._args: any[]) => {
      if (heard instanceof Error) throw heard;
      return { text: heard, provider: "deepgram", costMicroUsd: 500 };
    }),
  };
  const tiers = { isOverCostCap: jest.fn(async () => opts.overCap ?? false), recordMicroCost: jest.fn() };
  const assistant = {
    sendMessage: jest.fn(async (..._args: any[]): Promise<any> => ({ message: { content: "Tienes a Iris a las cinco." }, pendingApprovals: [] })),
  };
  const approvals = {
    getForUser: jest.fn(async () => card),
    approveAndExecute: jest.fn(async () => ({ status: "executed", resultSnapshot: { message: "Cita movida al jueves." } })),
    reject: jest.fn(),
  };
  const tools = { canConfirmByVoice: jest.fn(async () => opts.byVoice ?? true) };
  const prisma = {
    tenant: { findUnique: async () => ({ timezone: "Europe/Madrid" }) },
    appointment: { findMany: jest.fn(async (_args: any) => [{ client: { firstName: "Iris", lastName: "Vega" } }]) },
    professional: { findMany: async () => [{ firstName: "Noa" }] },
    service: { findMany: async () => [{ name: "Balayage" }] },
    actionApproval: { findFirst: jest.fn(async () => (opts.card === null ? null : card)) },
  };
  const voice = new VoiceService(prisma as any, usage as any, transcription as any, tiers as any, assistant as any, approvals as any, tools as any);
  return { voice, usage, transcription, tiers, assistant, approvals, tools, prisma };
}
const codeOf = (p: Promise<unknown>) => p.then(() => "ok", (e) => e.getResponse?.().code ?? e.message);

describe("a voice order", () => {
  it("gives back its words, counted once, with its cost and the names as hints", async () => {
    const s = setup("¿Qué tengo a las cinco?");
    const got = await s.voice.order(user, wav(2), { source: "tap", phrase: false });
    expect(got).toEqual({ orderId: "o-1", text: "¿Qué tengo a las cinco?", forKira: true, usage: USAGE });
    expect(s.transcription.transcribe.mock.calls[0][2]).toEqual(["Kira", "Noa", "Iris Vega", "Balayage"]);
    // A professional: only her own clients' names leave.
    expect(s.prisma.appointment.findMany.mock.calls[0][0].where.professional).toEqual({ userId: "u-1" });
    expect(s.tiers.recordMicroCost).toHaveBeenCalledWith("t-1", 500);
    expect(s.usage.release).not.toHaveBeenCalled();
  });

  it("costs no order when it was not for Kira, when nothing was said or when the service failed", async () => {
    const other = setup("¿Te lavo el pelo con agua tibia?");
    expect(await other.voice.order(user, wav(2), { source: "wake", phrase: true })).toMatchObject({ orderId: null, forKira: false, text: "" });
    const silent = setup("");
    expect(await silent.voice.order(user, wav(2), { source: "tap", phrase: false })).toMatchObject({ orderId: null, forKira: true });
    const broken = setup(new Error("http_500"));
    expect(await codeOf(broken.voice.order(user, wav(2), { source: "tap", phrase: false }))).toBe("VOICE_NOT_HEARD");
    for (const s of [other, silent, broken]) {
      expect(s.usage.release).toHaveBeenCalledTimes(1);
      expect(s.usage.recordOrder).not.toHaveBeenCalled();
    }
  });

  it("sends no audio out without the add-on, orders, budget or a good recording", async () => {
    const cases: Array<[ReturnType<typeof setup>, Buffer, string]> = [
      [setup("x", { access: "no_addon" }), wav(2), "VOICE_NOT_AVAILABLE"],
      [setup("x", { reservation: null }), wav(2), "VOICE_ORDERS_SPENT"],
      [setup("x", { overCap: true }), wav(2), "VOICE_AI_BUDGET_SPENT"],
      [setup("x"), wav(40), "VOICE_BAD_AUDIO"],
    ];
    for (const [s, audio, code] of cases) {
      expect(await codeOf(s.voice.order(user, audio, { source: "tap", phrase: false }))).toBe(code);
      expect(s.transcription.transcribe).not.toHaveBeenCalled();
    }
  });
});

describe("the spoken answer to a card", () => {
  it("«sí, confirma» runs it; «no» drops it; anything else leaves it there", async () => {
    const yes = setup("Sí, confirma");
    expect(await yes.voice.decide(user, "a-1", wav(1))).toEqual({ decision: "approve", status: "executed", message: "Cita movida al jueves." });
    expect(yes.approvals.approveAndExecute).toHaveBeenCalledWith("a-1", "u-1", { tenantId: "t-1", userId: "u-1", role: "staff" });
    const no = setup("No, déjalo");
    expect(await no.voice.decide(user, "a-1", wav(1))).toMatchObject({ decision: "reject", status: "rejected" });
    const salon = setup("Sí, sí, ya te digo");
    expect(await salon.voice.decide(user, "a-1", wav(1))).toEqual({ decision: "unclear", status: "pending", message: null });
    for (const s of [no, salon]) expect(s.approvals.approveAndExecute).not.toHaveBeenCalled();
  });

  it("is not listened to for a card of the keyboard, of another salon, closed, or with money in it", async () => {
    const cases: Array<[ReturnType<typeof setup>, string]> = [
      [setup("Sí, confirma", { card: { viaVoice: false } }), "VOICE_SCREEN_ONLY"],
      [setup("Sí, confirma", { byVoice: false }), "VOICE_SCREEN_ONLY"],
      [setup("Sí, confirma", { card: { tenantId: "t-2" } }), "approval_not_found"],
      [setup("Sí, confirma", { card: { status: "executed" } }), "VOICE_CARD_CLOSED"],
      [setup("Sí, confirma", { card: { expiresAt: new Date(Date.now() - 1) } }), "VOICE_CARD_CLOSED"],
    ];
    for (const [s, code] of cases) {
      expect(await codeOf(s.voice.decide(user, "a-1", wav(1)))).toBe(code);
      expect(s.transcription.transcribe).not.toHaveBeenCalled();
      expect(s.approvals.approveAndExecute).not.toHaveBeenCalled();
    }
  });

  it("leaves it to the button after five answers it cannot make out", async () => {
    const s = setup("bla bla");
    for (let i = 0; i < 5; i++) expect((await s.voice.decide(user, "a-1", wav(1))).decision).toBe("unclear");
    expect(await codeOf(s.voice.decide(user, "a-1", wav(1)))).toBe("VOICE_SCREEN_ONLY");
    expect(s.transcription.transcribe).toHaveBeenCalledTimes(5);
  });
});

describe("Siri", () => {
  it("answers what the Copilot says, on its own thread, as one order", async () => {
    const s = setup("");
    expect(await s.voice.siri(user, "Oye Kira, ¿qué tengo a las cinco?")).toEqual({ reply: "Tienes a Iris a las cinco." });
    expect(s.assistant.sendMessage.mock.calls[0][1]).toEqual({ content: "¿Qué tengo a las cinco?", sessionId: "siri", voiceOrderId: "o-1" });
  });

  it("asks for a second «sí, confirma», and runs the card with it", async () => {
    const s = setup("");
    s.assistant.sendMessage.mockResolvedValueOnce({ message: { content: "x" }, pendingApprovals: [{ preview: "Mover a Iris al jueves.", byVoice: true }] });
    expect((await s.voice.siri(user, "mueve a Iris al jueves")).reply).toMatch(/^Mover a Iris al jueves\. .*sí, confirma/);
    expect((await s.voice.siri(user, "sí, confirma")).reply).toBe("Cita movida al jueves.");
    expect(s.usage.reserve).toHaveBeenCalledTimes(1);
  });

  it("does not confirm aloud what belongs on the screen, and always has an answer", async () => {
    const money = setup("", { byVoice: false });
    expect((await money.voice.siri(user, "confirma")).reply).toMatch(/nada pendiente/);
    expect(money.approvals.approveAndExecute).not.toHaveBeenCalled();
    expect((await setup("", { access: "no_addon" }).voice.siri(user, "hola")).reply).toMatch(/no está activo/);
    expect((await setup("").voice.siri(user, "  ")).reply).toMatch(/No te he oído/);
    const down = setup("");
    down.assistant.sendMessage.mockRejectedValueOnce(new Error("boom"));
    expect((await down.voice.siri(user, "hola")).reply).toMatch(/no puedo responder/);
  });
});

describe("the keys of the Siri shortcut", () => {
  function keysWith(owner: object = {}, row: object = {}) {
    const rows: any[] = [];
    const person = { id: "u-1", role: "staff", tenantId: "t-1", isActive: true, tokenVersion: 3, tenant: { deletedAt: null, blockedAt: null }, ...owner };
    const prisma = {
      user: { findUnique: async () => person, findUniqueOrThrow: async () => ({ tokenVersion: 3 }) },
      voiceKey: {
        findMany: async () => rows.filter((r) => !r.revokedAt),
        create: async ({ data }: any) => {
          const made = { id: `k-${rows.length}`, createdAt: new Date(), lastUsedAt: null, revokedAt: null, ...data, ...row };
          rows.push(made);
          return made;
        },
        findUnique: async ({ where }: any) => {
          const found = rows.find((r) => r.keyHash === where.keyHash);
          return found ? { ...found, user: person } : null;
        },
        updateMany: async () => ({ count: 1 }),
      },
    };
    return { rows, keys: new VoiceKeysService(prisma as any, { access: async () => "ready" } as any) };
  }

  it("is told once and kept only as a hash", async () => {
    const { rows, keys } = keysWith();
    const made = await keys.create(user, "  Mi iPhone ");
    expect(made).toMatchObject({ name: "Mi iPhone", hint: made.key.slice(-4) });
    expect(JSON.stringify(rows)).not.toContain(made.key);
    expect(JSON.stringify(await keys.list(user))).not.toMatch(/keyHash/);
    expect(await keys.resolve(made.key)).toEqual(user);
    expect(await keys.resolve(made.key + "x")).toBeNull();
  });

  it("opens nothing once revoked, with the password changed, or with the person or the salon out", async () => {
    const out: Array<[object, object]> = [
      [{}, { revokedAt: new Date() }],
      [{ tokenVersion: 4 }, {}],
      [{ isActive: false }, {}],
      [{ tenantId: "t-2" }, {}],
      [{ role: "client" }, {}],
      [{ tenant: { deletedAt: null, blockedAt: new Date() } }, {}],
    ];
    for (const [owner, row] of out) {
      const { keys } = keysWith(owner, row);
      const { key } = await keys.create(user, "x");
      expect(await keys.resolve(key)).toBeNull();
    }
  });

  it("five at most", async () => {
    const { keys } = keysWith();
    for (let i = 0; i < 5; i++) await keys.create(user, "x");
    await expect(keys.create(user, "x")).rejects.toThrow("5 claves");
  });

  it("the guard lets in a key and nothing else", async () => {
    const guard = new VoiceKeyGuard({ resolve: async (k: string) => (k === "kvk_good" ? user : null) } as any);
    const req = (authorization?: string): any => ({ headers: { authorization } });
    const ctx = (r: any) => ({ switchToHttp: () => ({ getRequest: () => r }) }) as any;
    const good = req("Bearer kvk_good");
    expect(await guard.canActivate(ctx(good))).toBe(true);
    expect(good.voiceUser).toEqual(user);
    for (const bad of [undefined, "Bearer eyJhbGciOi", "kvk_good", "Basic kvk_good"]) {
      await expect(guard.canActivate(ctx(req(bad)))).rejects.toThrow();
    }
  });
});

describe("annotate_client, and what may be confirmed aloud", () => {
  const prisma = (client: object | null = { firstName: "Nerea", lastName: "Gil" }): any => ({
    client: { findFirst: jest.fn(async () => client) },
    professional: { findFirst: jest.fn(async () => ({ id: "pro-1" })) },
    user: { findUnique: async () => ({ firstName: "Noa" }) },
    tenant: { findUnique: async () => ({ timezone: "Europe/Madrid" }) },
    $executeRaw: jest.fn(async (..._args: any[]) => 1),
  });
  const ctx = (p: any, role = "owner"): any => ({ prisma: p, tenantId: "t-1", userId: "u-1", role });
  const input = { clientId: "c-1", kind: "color_formula", text: " 6.3 + 7.1,\n20 vol, 35 min " };

  it("adds one dated line, within the salon", async () => {
    const p = prisma();
    const tools = new SalonCopilotToolsService(p);
    expect(await tools.approvalPreview("annotate_client", input, ctx(p))).toBe(
      "Apuntar en la ficha de Nerea Gil: «Fórmula de color: 6.3 + 7.1, 20 vol, 35 min»",
    );
    expect(await tools.execute("annotate_client", input, ctx(p))).toMatchObject({ success: true, message: "Apuntado en la ficha de Nerea Gil." });
    const [, line, , id, tenant] = p.$executeRaw.mock.calls[0];
    expect(line).toMatch(/^\d{2}\/\d{2}\/\d{4} · Fórmula de color \(Noa\): 6\.3 \+ 7\.1, 20 vol, 35 min$/);
    expect([id, tenant]).toEqual(["c-1", "t-1"]);
    expect(technicalNotesOf(`Prefiere café\n${line}`)).toEqual([line]);
  });

  it("writes nothing for a client out of reach or an empty note", async () => {
    const p = prisma(null);
    const tools = new SalonCopilotToolsService(p);
    expect(await tools.execute("annotate_client", input, ctx(p))).toMatchObject({ error: "client_not_found" });
    expect(await tools.execute("annotate_client", input, ctx(p, "staff"))).toMatchObject({ error: "forbidden" });
    expect(await tools.execute("annotate_client", { ...input, text: " " }, ctx(p))).toMatchObject({ error: "missing_text" });
    expect(p.$executeRaw).not.toHaveBeenCalled();
  });

  it("money and free-text messages stay on the button", async () => {
    const preview = jest.fn(async () => ({ onlinePaidCents: 0, refundCents: 0 }));
    const p = prisma();
    const tools = new SalonCopilotToolsService(p, undefined, { previewCancellation: preview } as any);
    const can = (name: string, args: object = {}) => tools.canConfirmByVoice(name, args, ctx(p));
    expect(await can("reschedule_appointment")).toBe(true);
    expect(await can("create_appointment", {})).toBe(true);
    expect(await can("create_appointment", { depositEuros: 10 })).toBe(false);
    expect(await can("cancel_appointment", { appointmentId: "6f1b2c3d-0000-4000-8000-000000000001" })).toBe(true);
    preview.mockResolvedValueOnce({ onlinePaidCents: 1500, refundCents: 1500 });
    expect(await can("cancel_appointment", { appointmentId: "6f1b2c3d-0000-4000-8000-000000000001" })).toBe(false);
    for (const name of ["send_message", "create_coupon", "close_waitlist_slot", "anything_new"]) expect(await can(name)).toBe(false);
  });
});
