/**
 * "ana@gmial.con" -> "ana@gmail.com": what the client probably meant, to
 * offer her the correction before she books. Never applied on its own, and
 * null whenever the address could be right: a wrong suggestion is worse than
 * none. No library: the big mail providers of a Spanish salon's clients.
 */
const PROVIDERS: Record<string, readonly string[]> = {
  gmail: ["com"],
  hotmail: ["com", "es"],
  outlook: ["com", "es"],
  yahoo: ["com", "es"],
  icloud: ["com"],
};
/** Real domains one letter away from the ones above. */
const GENUINE = new Set(["mail", "email", "ymail", "gmx"]);
/** Endings nobody has: ".con" is always ".com". */
const NO_SUCH_TLD: Record<string, string> = {
  con: "com", cmo: "com", ocm: "com", comm: "com", coom: "com", vom: "com", xom: "com", cpm: "com", ccom: "com", ess: "es",
};
/** Countries' endings that, after a provider that has none there, are a slip. */
const SLIP_TLD: Record<string, string> = { co: "com", cm: "com", om: "com", m: "com", c: "com", e: "es", s: "es" };

/** One letter changed, added, missing or two swapped. */
function oneSlip(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

function providerOf(name: string): string | null {
  if (PROVIDERS[name]) return name;
  if (GENUINE.has(name)) return null;
  return Object.keys(PROVIDERS).find((p) => oneSlip(name, p)) ?? null;
}

export function suggestEmail(value: string): string | null {
  const m = /^([^\s@]+)@([^\s@]+)$/.exec(value.trim());
  if (!m) return null;
  const [, user, typed] = m;
  const domain = typed.toLowerCase().replace(/,/g, ".").replace(/\.{2,}/g, ".").replace(/\.$/, "");
  const fixed = fixDomain(domain);
  return fixed && fixed !== typed.toLowerCase() ? `${user}@${fixed}` : null;
}

function fixDomain(domain: string): string | null {
  const dot = domain.lastIndexOf(".");
  if (dot === -1) {
    // "gmailcom" or just "gmail".
    for (const [p, tlds] of Object.entries(PROVIDERS)) {
      if (domain === p) return `${p}.com`;
      const tld = tlds.find((e) => domain === p + e);
      if (tld) return `${p}.${tld}`;
    }
    return null;
  }
  const name = domain.slice(0, dot);
  const tld = domain.slice(dot + 1);
  const provider = providerOf(name);
  if (!provider) return NO_SUCH_TLD[tld] ? `${name}.${NO_SUCH_TLD[tld]}` : domain;
  const tlds = PROVIDERS[provider];
  if (tlds.includes(tld)) return `${provider}.${tld}`;
  const meant = NO_SUCH_TLD[tld] ?? SLIP_TLD[tld];
  if (meant) return `${provider}.${tlds.includes(meant) ? meant : "com"}`;
  // hotmail.fr, yahoo.it: real ones. A misspelt name with an odd ending is left alone.
  return domain;
}
