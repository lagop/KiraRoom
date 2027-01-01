import { parseSpokenDecision, stripWakePhrase } from "@kira/shared";
import { cleanTerms, transcriptionCost, TranscriptionService } from "./transcription.service";
import { wav } from "./test-wav";
import { readWav } from "./wav";

describe("readWav", () => {
  it("measures the recording by its bytes", () => {
    expect(readWav(wav(2), 30)).toEqual({ ok: true, ms: 2000 });
    // A header that claims less than there is does not make it cheaper.
    expect(readWav(wav(20, { claims: 32_000 }), 10)).toEqual({ ok: false, problem: "too_long" });
  });

  it("refuses what the panel does not send", () => {
    const invalid = { ok: false, problem: "invalid" };
    expect(readWav(Buffer.from("not a recording"), 30)).toEqual(invalid);
    expect(readWav(wav(2, { channels: 2 }), 30)).toEqual(invalid);
    expect(readWav(wav(2, { rate: 48_000 }), 30)).toEqual(invalid);
    expect(readWav(wav(2, { claims: 999_999 }), 30)).toEqual(invalid);
    expect(readWav(wav(0.1), 30)).toEqual({ ok: false, problem: "too_short" });
    expect(readWav(wav(31), 30)).toEqual({ ok: false, problem: "too_long" });
  });
});

describe("«Oye Kira»", () => {
  it.each([
    ["Oye Kira, ¿qué tengo a las cinco?", "¿Qué tengo a las cinco?"],
    ["Oye, Quira. Mueve a Carmen al jueves", "Mueve a Carmen al jueves"],
    ["Hoy Kira apunta la fórmula", "Apunta la fórmula"],
    ["Kira, mi próxima cita", "Mi próxima cita"],
    ["Oye Kira.", ""],
  ])("%s", (said, order) => {
    const got = stripWakePhrase(said);
    expect(got === null ? null : got.toLowerCase()).toBe(order.toLowerCase());
  });

  it.each(["Oye, mira lo que te digo", "Y entonces Kira me dijo que no", "¿Qué tal el fin de semana?", ""])(
    "is not for Kira: %s",
    (said) => expect(stripWakePhrase(said)).toBeNull(),
  );
});

describe("the spoken answer to a card", () => {
  it.each(["Sí, confirma.", "Confírmala", "Sí, confirmo", "Oye Kira, confirma", "Vale, confirmado"])("approves: %s", (said) =>
    expect(parseSpokenDecision(said)).toBe("approve"),
  );
  it.each(["No", "No, no confirmes", "Déjalo", "No confirma", "Olvídalo"])("rejects: %s", (said) =>
    expect(parseSpokenDecision(said)).toBe("reject"),
  );
  it.each([
    "Sí",
    "Vale",
    "Claro que sí",
    "Cancela",
    "Espera, confirma",
    "Confirma pero a las seis",
    "",
    "Luego mi marido me confirma si puede venir el sábado",
  ])("is never a yes: «%s»", (said) => expect(parseSpokenDecision(said)).toBe("unclear"));
});

describe("TranscriptionService", () => {
  const service = (env: Record<string, string>) => new TranscriptionService({ get: (k: string) => env[k] } as any);
  const answers = (body: unknown, status = 200) =>
    jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }) as any);
  afterEach(() => jest.restoreAllMocks());

  it("is off without the chosen provider's key", () => {
    expect(service({}).provider()).toBeNull();
    expect(service({ GROQ_API_KEY: "k" }).provider()).toBeNull();
    expect(service({ DEEPGRAM_API_KEY: "k" }).provider()).toBe("deepgram");
    expect(service({ VOICE_STT_PROVIDER: "groq", GROQ_API_KEY: "k" }).provider()).toBe("groq");
    expect(service({ VOICE_STT_PROVIDER: "other", DEEPGRAM_API_KEY: "k" }).provider()).toBeNull();
  });

  it("Deepgram: the European host, nothing kept, and the names as hints", async () => {
    const fetched = answers({ results: { channels: [{ alternatives: [{ transcript: " Hola " }] }] } });
    const heard = await service({ DEEPGRAM_API_KEY: "k" }).transcribe(wav(6), 6000, ["Nerea", "Balayage"]);
    expect(heard).toEqual({ text: "Hola", provider: "deepgram", costMicroUsd: 560 });
    const url = new URL(fetched.mock.calls[0][0] as string);
    expect(url.host).toBe("api.eu.deepgram.com");
    expect(url.searchParams.get("mip_opt_out")).toBe("true");
    expect(url.searchParams.get("language")).toBe("es");
    expect(url.searchParams.getAll("keyterm")).toEqual(["Nerea", "Balayage"]);
  });

  it("Groq and Mistral take the recording as a form", async () => {
    for (const [env, host, hint] of [
      [{ VOICE_STT_PROVIDER: "groq", GROQ_API_KEY: "k" }, "api.groq.com", ["prompt", "Nerea, Iris"]],
      [{ VOICE_STT_PROVIDER: "mistral", MISTRAL_API_KEY: "k" }, "api.mistral.ai", ["context_bias", "Nerea"]],
    ] as const) {
      const fetched = answers({ text: "Hola" });
      expect((await service(env as any).transcribe(wav(1), 1000, ["Nerea", "Iris"])).text).toBe("Hola");
      const [url, init] = fetched.mock.calls[0] as any;
      expect(new URL(url).host).toBe(host);
      expect(init.body.get("language")).toBe("es");
      expect(init.body.get(hint[0])).toBe(hint[1]);
      jest.restoreAllMocks();
    }
  });

  it("fails on an error or an answer without text, and never logs what was said", async () => {
    const svc = service({ DEEPGRAM_API_KEY: "k" });
    const logged: string[] = [];
    (svc as any).logger = { log: (m: string) => logged.push(m), error: (m: string) => logged.push(m) };
    answers({ error: "Carmen Ruiz" }, 500);
    await expect(svc.transcribe(wav(1), 1000, [])).rejects.toThrow("http_500");
    answers({ results: {} });
    await expect(svc.transcribe(wav(1), 1000, [])).rejects.toThrow("no_transcript_in_answer");
    answers({ results: { channels: [{ alternatives: [{ transcript: "Carmen Ruiz" }] }] } });
    await svc.transcribe(wav(1), 1000, ["Carmen Ruiz"]);
    expect(logged).toHaveLength(3);
    expect(logged.join()).not.toMatch(/Carmen/);
  });

  it("cleans the hints and counts the cost", () => {
    expect(cleanTerms(["Nerea", "nerea ", "<b>Iris</b>", "", "x"])).toEqual(["Nerea", "b Iris b"]);
    expect(cleanTerms(Array.from({ length: 90 }, (_, i) => `Clienta ${i}`))).toHaveLength(50);
    // Groq bills ten seconds at least.
    expect(transcriptionCost("groq", 1000)).toBe(transcriptionCost("groq", 10_000));
  });
});
