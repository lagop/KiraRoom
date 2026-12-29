/** What she had typed, for the browser's back. Run: npx ts-node --project tsconfig.test.json --transpile-only lib/booking-draft.spec.ts */
import { keepDraft, takeDraft, type BookingDraft } from "./booking-draft";

let fail = 0;
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? "✓" : "✗"} ${label}${ok ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) fail++;
}

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};
const now = Date.parse("2026-12-28T10:00:00Z");
const draft: BookingDraft = {
  clientName: "Ana López",
  clientEmail: "",
  clientPhone: "600111222",
  serviceId: "s1",
  professionalId: "",
  date: "2027-01-08",
  time: "12:00",
  locationId: "",
  notes: "Llego en silla de ruedas",
};

const store = memory();
keepDraft(store, "nogal", draft, now);
check("only at the salon it was typed at", takeDraft(store, "alba", now), null);
check("comes back whole", takeDraft(store, "nogal", now + 60_000), draft);
check("once: the next person finds nothing", takeDraft(store, "nogal", now + 60_000), null);
keepDraft(store, "nogal", draft, now);
check("not after half an hour", takeDraft(store, "nogal", now + 31 * 60_000), null);
keepDraft(store, "nogal", draft, now);
keepDraft(store, "nogal", { ...draft, clientName: "", clientPhone: "", serviceId: "" }, now);
check("a form she emptied (or sent) leaves nothing", takeDraft(store, "nogal", now), null);
store.setItem("kiraroom-booking-draft:nogal", "{broken");
check("unreadable: as if there were none", takeDraft(store, "nogal", now), null);
if (fail) process.exit(1);
