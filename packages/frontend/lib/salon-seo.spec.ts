/**
 * Hand-rolled Node test runner, matching the style of the other frontend
 * specs. Run via:
 *
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/salon-seo.spec.ts
 *
 * Salon pages were invisible to search engines: /sites/[salonName] was a
 * client component, so the HTML a crawler got was a spinner under the
 * generic "KiraRoom - Beauty Salon Management" title. The page is now
 * rendered on the server, and lib/salon-seo.ts builds its title,
 * description, canonical URL and schema.org data. This spec guards those,
 * plus the decisions that serve a salon's page on its own domain
 * (lib/custom-domain-host.ts).
 */

import {
  aroundPlaceholder,
  cancelDeadlineHours,
  canonicalUrl,
  formatAddress,
  metaDescription,
  metaTitle,
  openingHoursRows,
  preparingOnlineBookings,
  priceOnRequest,
  publicImageSrc,
  salonJsonLd,
  salonPageIndexable,
  salonRobotsTxt,
  salonSitemapXml,
  serializeJsonLd,
  shareImage,
  socialLinks,
  type PublicSalonPage,
} from "./salon-seo";
import {
  bareHost,
  isPlatformHost,
  platformHostsFrom,
  rewritePathFor,
  salonSlugForSubdomain,
  subdomainRedirectFor,
} from "./custom-domain-host";

let pass = 0;
let fail = 0;
const failures: string[] = [];

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    const msg = `  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`;
    console.log(msg);
    failures.push(msg);
  }
}

const PAGE: PublicSalonPage = {
  id: "t1",
  name: "Salón Luna",
  slug: "salon-luna",
  description: null,
  logoUrl: null,
  coverImageUrl: null,
  website: "https://salonluna.example",
  email: "hola@salonluna.example",
  phone: "+34 600 000 000",
  address: { street: "Calle Mayor 1", city: "Madrid", state: "Madrid", postalCode: "28013", country: "ES" },
  currency: "EUR",
  timezone: "Europe/Madrid",
  language: "es",
  updatedAt: "2026-10-01T10:00:00.000Z",
  services: [
    { id: "s1", name: "Corte", description: null, duration: 30, price: 18.5, currency: "EUR", category: "hair" },
    { id: "s2", name: "Tinte", description: "Color completo", duration: 90, price: 45, currency: "EUR", category: "hair" },
  ],
  professionals: [
    {
      id: "p1", firstName: "Ana", lastName: "García", profileImage: null, bio: null, position: "Estilista",
      specialties: [], portfolioImages: [], yearsExperience: null, languages: [], certifications: [], services: [],
    },
  ],
  openingHours: {
    monday: { openTime: "09:00", closeTime: "18:00" },
    saturday: { openTime: "10:00", closeTime: "14:00" },
  },
  customDomain: null,
};

console.log("\n=== title, description, canonical ===");

check("title names the salon and its city", metaTitle(PAGE), "Salón Luna en Madrid · Reserva cita online");
check(
  "without a description, one is built from facts",
  metaDescription(PAGE),
  "Reserva tu cita online en Salón Luna, Madrid. Servicios: Corte, Tinte.",
);
const long = "Peluquería de barrio con más de veinte años cuidando el pelo de Malasaña. ".repeat(5);
const d = metaDescription({ ...PAGE, description: long });
check("a long description is cut to 160 characters", d.length <= 160, true);
check("and ends with an ellipsis, not mid-word", d.endsWith("…"), true);
check("canonical is the slug URL", canonicalUrl(PAGE, "https://app.kiraroom.net"), "https://app.kiraroom.net/sites/salon-luna");
check(
  "canonical is the salon's domain once live",
  canonicalUrl({ ...PAGE, customDomain: "reservas.salonluna.es" }, "https://app.kiraroom.net"),
  "https://reservas.salonluna.es/",
);
check("address keeps the parts that exist", formatAddress(PAGE.address), "Calle Mayor 1, 28013 Madrid");

console.log("\n=== images ===");
const API = "https://api.kiraroom.net/api/v1";
check("no images, no share image", shareImage(PAGE, API), null);
check(
  "a web cover image wins",
  shareImage({ ...PAGE, coverImageUrl: "https://cdn.example/c.jpg", logoUrl: "/public-site/image/t1/logo?v=x" }, API),
  "https://cdn.example/c.jpg",
);
check(
  "an uploaded logo is shared from the API",
  shareImage({ ...PAGE, logoUrl: "/public-site/image/t1/logo?v=abc" }, API),
  "https://api.kiraroom.net/api/v1/public-site/image/t1/logo?v=abc",
);
check("a data: URL from an older server is not used", publicImageSrc("data:image/png;base64,AAAA", API), null);
check(
  "a professional's photo is served by the API too",
  publicImageSrc("/public-site/professional-image/p1/photo?v=abc", API),
  "https://api.kiraroom.net/api/v1/public-site/professional-image/p1/photo?v=abc",
);
check(
  "an API base that is not absolute gives crawlers nothing",
  shareImage({ ...PAGE, logoUrl: "/public-site/image/t1/logo" }, "/api/v1"),
  null,
);
check(
  "schema.org image and logo from the API",
  ((ld: any) => [ld.image, ld.logo])(salonJsonLd({ ...PAGE, logoUrl: "/public-site/image/t1/logo?v=abc" }, "https://x", API)),
  [
    "https://api.kiraroom.net/api/v1/public-site/image/t1/logo?v=abc",
    "https://api.kiraroom.net/api/v1/public-site/image/t1/logo?v=abc",
  ],
);

console.log("\n=== opening hours ===");
const rows = openingHoursRows(PAGE.openingHours);
check("seven rows, Monday first", rows.map((r) => r.day)[0], "Lunes");
check("Monday's hours", rows[0].hours, "09:00 – 18:00");
check("a day nobody works is closed", rows[6], { key: "sunday", day: "Domingo", hours: null });
check("no schedule at all says nothing", openingHoursRows({}), []);

console.log("\n=== schema.org ===");
const ld = salonJsonLd(PAGE, "https://app.kiraroom.net/sites/salon-luna") as any;
check("type", ld["@type"], "BeautySalon");
check("address", ld.address.addressLocality, "Madrid");
check("hours", ld.openingHoursSpecification.map((s: any) => s.dayOfWeek), [
  "https://schema.org/Monday",
  "https://schema.org/Saturday",
]);
check("offers with prices", ld.hasOfferCatalog.itemListElement.map((o: any) => [o.itemOffered.name, o.price]), [
  ["Corte", "18.50"],
  ["Tinte", "45.00"],
]);
check("an older server's prices say nothing about tax", "priceSpecification" in ld.hasOfferCatalog.itemListElement[0], false);
const ldTax = salonJsonLd({ ...PAGE, taxLabel: "IVA" }, "https://app.kiraroom.net/sites/salon-luna") as any;
check("final prices are marked tax included", ldTax.hasOfferCatalog.itemListElement[0].priceSpecification, {
  "@type": "PriceSpecification",
  price: "18.50",
  priceCurrency: "EUR",
  valueAddedTaxIncluded: true,
});
check("team", ld.employee, [{ "@type": "Person", name: "Ana García", jobTitle: "Estilista" }]);
const ldHidden = salonJsonLd(
  { ...PAGE, professionals: PAGE.professionals.map((p) => ({ ...p, listed: false })) },
  "https://app.kiraroom.net/sites/salon-luna",
) as any;
check("a professional not shown on the web is not in the team", "employee" in ldHidden, false);
check("no data: image", "image" in ld, false);

console.log("\n=== a salon that closes for lunch ===");
// The server sends openingShifts next to openingHours: every open stretch of
// the day. With only openingHours the page and Google read Monday as open
// from 10:00 to 20:00 straight through.
const SPLIT_PAGE: PublicSalonPage = {
  ...PAGE,
  openingHours: { monday: { openTime: "10:00", closeTime: "20:00" } },
  openingShifts: {
    monday: [
      { openTime: "10:00", closeTime: "14:00" },
      { openTime: "17:00", closeTime: "20:00" },
    ],
  },
};
const splitRows = openingHoursRows(SPLIT_PAGE.openingHours, SPLIT_PAGE.openingShifts);
check("Monday names both stretches", splitRows[0].hours, "10:00 – 14:00 y 17:00 – 20:00");
check("Tuesday is closed", splitRows[1].hours, null);
check("rows without openingShifts fall back to the single window", openingHoursRows(SPLIT_PAGE.openingHours)[0].hours, "10:00 – 20:00");
const splitLd = salonJsonLd(SPLIT_PAGE, "https://app.kiraroom.net/sites/salon-luna") as any;
check("one OpeningHoursSpecification per stretch, same day", splitLd.openingHoursSpecification, [
  { "@type": "OpeningHoursSpecification", dayOfWeek: "https://schema.org/Monday", opens: "10:00", closes: "14:00" },
  { "@type": "OpeningHoursSpecification", dayOfWeek: "https://schema.org/Monday", opens: "17:00", closes: "20:00" },
]);
const oldServer = salonJsonLd({ ...SPLIT_PAGE, openingShifts: undefined }, "https://x.test/") as any;
check("an older server's page still gets its one window", oldServer.openingHoursSpecification.length, 1);

const evil = serializeJsonLd({ description: "</script><script>alert(1)</script> & co" });
check("salon text cannot close the script tag", /<\/script/i.test(evil), false);
check("and still parses back to the same text", JSON.parse(evil).description, "</script><script>alert(1)</script> & co");

console.log("\n=== custom domains ===");
const platform = platformHostsFrom("staging.example.org", "https://app.kiraroom.net");
check("host header loses its port", bareHost("Reservas.SalonLuna.es:443"), "reservas.salonluna.es");
check("the app is the platform", isPlatformHost("app.kiraroom.net", platform), true);
check("any kiraroom.net name is the platform", isPlatformHost("otra.kiraroom.net", platform), true);
check("localhost is the platform", isPlatformHost("localhost", platform), true);
check("an IP is never a salon domain", isPlatformHost("203.0.113.7", platform), true);
check("a listed extra host is the platform", isPlatformHost("staging.example.org", platform), true);
check("a salon's domain is not", isPlatformHost("reservas.salonluna.es", platform), false);
check("/ serves the salon page", rewritePathFor("/", "salon-luna"), "/sites/salon-luna");
check("a sub-path goes under the salon", rewritePathFor("/account", "salon-luna"), "/sites/salon-luna/account");
check("the page's own links pass through", rewritePathFor("/sites/salon-luna/account", "salon-luna"), null);
check(
  "another salon's page is not served on this domain",
  rewritePathFor("/sites/otro-salon", "salon-luna"),
  "/sites/salon-luna/sites/otro-salon",
);

console.log("\n=== salon subdomains ===");
check(
  "canonical: own domain, then subdomain, then slug URL",
  [
    canonicalUrl({ ...PAGE, customDomain: "reservas.salonluna.es", subdomainHost: "salon-luna.kiraroom.net" }, "https://app.kiraroom.net"),
    canonicalUrl({ ...PAGE, subdomainHost: "salon-luna.kiraroom.net" }, "https://app.kiraroom.net"),
    canonicalUrl({ ...PAGE, subdomainHost: null }, "https://app.kiraroom.net"),
  ].join(" | "),
  "https://reservas.salonluna.es/ | https://salon-luna.kiraroom.net/ | https://app.kiraroom.net/sites/salon-luna",
);
check("salon-luna.kiraroom.net names the salon", salonSlugForSubdomain("salon-luna.kiraroom.net", "kiraroom.net"), "salon-luna");
check("app.kiraroom.net is not a salon", salonSlugForSubdomain("app.kiraroom.net", "kiraroom.net"), null);
check("no base, no subdomains", salonSlugForSubdomain("salon-luna.kiraroom.net", undefined), null);
check(
  "once ready, the public page moves to the subdomain",
  subdomainRedirectFor("app.kiraroom.net", "/sites/salon-luna", platform, "kiraroom.net", true),
  "https://salon-luna.kiraroom.net/",
);
check("not before the certificate is in place", subdomainRedirectFor("app.kiraroom.net", "/sites/salon-luna", platform, "kiraroom.net", false), null);
check(
  "the client area keeps its URL (its session lives on this host)",
  subdomainRedirectFor("app.kiraroom.net", "/sites/salon-luna/account", platform, "kiraroom.net", true),
  null,
);
check(
  "an id URL stays",
  subdomainRedirectFor("app.kiraroom.net", "/sites/3f2a9c1e-77b1-4c2d-9e10-aa55cc66dd77", platform, "kiraroom.net", true),
  null,
);
check("a reserved slug stays", subdomainRedirectFor("app.kiraroom.net", "/sites/admin", platform, "kiraroom.net", true), null);
check("only from the app host", subdomainRedirectFor("reservas.salonluna.es", "/sites/salon-luna", platform, "kiraroom.net", true), null);

console.log("\n=== social profiles (general settings) ===");
const SOCIAL = {
  ...PAGE,
  instagram: "https://www.instagram.com/salonluna/",
  facebook: "https://www.facebook.com/profile.php?id=100012345678",
};
check("none set, none shown", socialLinks(PAGE), []);
check("Instagram shows the handle, Facebook its name", socialLinks(SOCIAL).map((l) => [l.network, l.label]), [
  ["instagram", "@salonluna"],
  ["facebook", "Facebook"],
]);
check("links go to the profile", socialLinks(SOCIAL).map((l) => l.url), [
  "https://www.instagram.com/salonluna/",
  "https://www.facebook.com/profile.php?id=100012345678",
]);
check(
  "never a link off the network's own https host",
  socialLinks({ instagram: "javascript:alert(1)", facebook: "https://evil.example/salonluna" }),
  [],
);
check("schema.org sameAs: the website, then the profiles", (salonJsonLd(SOCIAL, "https://x") as any).sameAs, [
  "https://salonluna.example",
  "https://www.instagram.com/salonluna/",
  "https://www.facebook.com/profile.php?id=100012345678",
]);
check("no website and no profiles: no sameAs", "sameAs" in (salonJsonLd({ ...PAGE, website: null }, "https://x") as any), false);

console.log("\n=== prices on request ===");
check("0 is 'Consultar'", [priceOnRequest(0), priceOnRequest("0.00"), priceOnRequest(18.5)], [true, true, false]);
const ldFree = salonJsonLd(
  { ...PAGE, taxLabel: "IVA", services: [{ ...PAGE.services[0], price: 0 }] },
  "https://x",
) as any;
check(
  "an offer at 0 goes without a price",
  ["price" in ldFree.hasOfferCatalog.itemListElement[0], "priceSpecification" in ldFree.hasOfferCatalog.itemListElement[0]],
  [false, false],
);

console.log("\n=== robots.txt and sitemap.xml on the salon's host ===");
check(
  "robots points at the salon's own sitemap",
  salonRobotsTxt("https://reservas.salonluna.es/").split("\n").filter((l) => l.startsWith("Sitemap")),
  ["Sitemap: https://reservas.salonluna.es/sitemap.xml"],
);
const sm = salonSitemapXml(PAGE, "https://reservas.salonluna.es/");
check("the sitemap lists only the salon's page", (sm.match(/<loc>/g) ?? []).length, 1);
check("at its canonical URL", sm.includes("<loc>https://reservas.salonluna.es/</loc>"), true);
check("a read-only salon lists nothing", salonSitemapXml({ ...PAGE, acceptsBookings: false }, "https://x/").includes("<url>"), false);

// Audit 7 N12 / N15.
check("a salon with services that takes bookings is indexable", salonPageIndexable(PAGE), PAGE.services.length > 0);
check("one with no active service is not", salonPageIndexable({ ...PAGE, services: [] }), false);
check("nor one that takes no bookings", salonPageIndexable({ ...PAGE, acceptsBookings: false }), false);
check("nor one whose owner has not confirmed their email (D1)", salonPageIndexable({ ...PAGE, indexable: false }), false);
check("an unconfirmed salon lists nothing in its sitemap", salonSitemapXml({ ...PAGE, indexable: false }, "https://x/").includes("<url>"), false);
check("no policy text: the online cancellation deadline", cancelDeadlineHours({ cancellationPolicy: null, minCancelHours: 24 }), 24);
check("with a policy of its own: none", cancelDeadlineHours({ cancellationPolicy: "Avísanos", minCancelHours: 24 }), null);
check("an older server that does not send it: none", cancelDeadlineHours({ cancellationPolicy: null }), null);

// Onboarding B: a salon not set up yet says "preparando sus reservas online".
check("not ready: preparing", preparingOnlineBookings({ bookingUnavailable: "not_ready" }), true);
check("an older server's no_professional too", preparingOnlineBookings({ bookingUnavailable: "no_professional" }), true);
check("read-only is not preparing", preparingOnlineBookings({ bookingUnavailable: "read_only" }), false);
check("taking bookings is not preparing", preparingOnlineBookings({ bookingUnavailable: null }), false);
check("an older server that says nothing is not preparing", preparingOnlineBookings({}), false);
check(
  "the phone sentence splits around the number",
  aroundPlaceholder("Mientras tanto, puedes llamar al {phone}.", "phone"),
  ["Mientras tanto, puedes llamar al ", "."],
);
check("without the placeholder, all of it first", aroundPlaceholder("Llámanos", "phone"), ["Llámanos", ""]);

console.log("\n=== Summary ===");
console.log(`Pass: ${pass}, Fail: ${fail}`);
if (fail > 0) {
  console.log("\nFailures:");
  for (const f of failures) console.log(f);
  process.exit(1);
} else {
  console.log("✓ All salon-seo tests passed.");
}
