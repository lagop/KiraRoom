const plain = (name: string | null | undefined) =>
  (name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Whether the name typed in an online booking is another person's than the
 * file it goes to (found by phone or email). First names only, whatever
 * their accents and case, and "Mari" for "Mari Carmen" is the same person.
 */
export function namesSomeoneElse(typed: string | null | undefined, onFile: string | null | undefined): boolean {
  const a = plain(typed);
  const b = plain(onFile);
  if (!a || !b || a === b) return false;
  return !(a.startsWith(`${b} `) || b.startsWith(`${a} `));
}
