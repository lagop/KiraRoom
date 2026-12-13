/**
 * What the rebooking settings form answers with when something is typed
 * wrong, word by word.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/rebooking.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * What a client receives (the reminder's subject and body) stays in the code.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import { UpdateRebookingConfigDto } from "./dto/rebooking.dto";

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [undefined, null, "", "   ", "siete", "3", -5, 0, 1, 1.5, 7, 8, 10, 11, 1e12, true, [], [{}], {}];

function collect(errors: ValidationError[], found: Set<string>): void {
  for (const e of errors) {
    for (const message of Object.values(e.constraints ?? {})) found.add(`${e.property}: ${message}`);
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

describe("what the rebooking settings answer with (golden, taken before the move to the catalogue)", () => {
  it("the settings form, field by field", () => {
    expect(messagesOf(UpdateRebookingConfigDto)).toMatchSnapshot();
  });
});
