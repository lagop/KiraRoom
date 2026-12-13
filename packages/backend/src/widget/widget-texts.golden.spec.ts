/**
 * What the booking widget answers with, word by word: its forms in the panel
 * when something is typed wrong, and what the embedded widget is told when
 * the salon no longer takes bookings.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/widget.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import { WidgetController } from "./widget.controller";
import { CreateWidgetDto, UpdateWidgetDto } from "./widget.dto";
import { WidgetService } from "./widget.service";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(600) + " ñ!",
  "http://misalon.com",
  "misalon.com",
  -5,
  1.5,
  true,
  [],
  ["no es un origen"],
  [42],
  Array.from({ length: 501 }, () => "x"),
  [{}],
  {},
];

function collect(errors: ValidationError[], found: Set<string>): void {
  for (const e of errors) {
    for (const message of Object.values(e.constraints ?? {})) found.add(message);
    collect(e.children ?? [], found);
  }
}

function messagesOf(cls: new () => object): string[] {
  const fields = [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(cls, "", false, false)
        .map((m) => m.propertyName),
    ),
  ];
  const found = new Set<string>();
  for (const junk of JUNK) {
    const payload = Object.fromEntries(fields.map((f) => [f, junk]));
    collect(validateSync(plainToInstance(cls, payload) as object), found);
  }
  return [...found].sort();
}

/** What a call refuses with: the body of its exception. */
function said(err: unknown): unknown {
  const e = err as { getResponse?: () => unknown; message?: string };
  return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
}
async function answerOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    return said(err);
  }
}

describe("what the booking widget answers with (golden, taken before the move to the catalogue)", () => {
  it("the forms: a new widget and a change to one", () => {
    expect({
      create: messagesOf(CreateWidgetDto),
      update: messagesOf(UpdateWidgetDto),
    }).toMatchSnapshot();
  });

  it("a colour that is not a hex code is refused, on a new widget and on a change", async () => {
    const controller = new WidgetController({ create: async () => ({}), update: async () => ({}) } as any);
    const req: any = { user: { id: "u1", tenantId: "t1", role: "owner" } };
    const theme = { primaryColor: "rojo" };
    expect({
      create: await answerOf(() => controller.create(req, { name: "Web", theme } as any)),
      update: await answerOf(() => controller.update(req, "w1", { theme } as any)),
    }).toMatchSnapshot();
  });

  it("the widget of a salon whose page is gone", async () => {
    const prisma: any = {
      widgetInstance: {
        findUnique: async () => ({
          id: "w1",
          tenantId: "t1",
          services: [],
          professionals: [],
          tenant: { id: "t1", name: "Salón Ana", subscriptionStatus: "cancelled", readOnlyUntil: null, deletedAt: null },
        }),
      },
    };
    expect(await answerOf(() => new WidgetService(prisma).getPublicConfig("w1"))).toMatchSnapshot();
  });
});
