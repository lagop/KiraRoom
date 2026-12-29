import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { suggestEmail } from "./email-typo";

describe("suggestEmail", () => {
  for (const [typed, meant] of [
    ["ana@gmial.con", "ana@gmail.com"],
    ["ana@gmail.con", "ana@gmail.com"],
    ["ana@gmail.co", "ana@gmail.com"],
    ["ana@gmal.com", "ana@gmail.com"],
    ["ana@gmaill.com", "ana@gmail.com"],
    ["ana@gmail,com", "ana@gmail.com"],
    ["ana@gmail..com", "ana@gmail.com"],
    ["ana@gmailcom", "ana@gmail.com"],
    ["ana@gmail", "ana@gmail.com"],
    ["ana@hotmial.es", "ana@hotmail.es"],
    ["ana@hotmal.com", "ana@hotmail.com"],
    ["ana@hotmail.e", "ana@hotmail.es"],
    ["ana@outlok.es", "ana@outlook.es"],
    ["ana@yaho.es", "ana@yahoo.es"],
    ["ana@iclod.com", "ana@icloud.com"],
    ["ana@misalon.con", "ana@misalon.com"],
    ["Ana.Gil@GMIAL.com", "Ana.Gil@gmail.com"],
  ]) {
    it(`${typed} -> ${meant}`, () => assert.equal(suggestEmail(typed), meant));
  }

  for (const right of [
    "ana@gmail.com", "ana@Gmail.com", "ana@hotmail.es", "ana@hotmail.fr", "ana@yahoo.it", "ana@ymail.com", "ana@mail.com",
    "ana@email.com", "ana@gmx.es", "ana@telefonica.net", "ana@misalon.co", "ana@uc3m.es", "ana@salon.cm", "", "ana", "ana@", "a b@gmial.com",
  ]) {
    it(`leaves "${right}" alone`, () => assert.equal(suggestEmail(right), null));
  }
});
