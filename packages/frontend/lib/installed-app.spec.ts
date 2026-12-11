/**
 * The panel as an app on the phone: its manifest, the install hint and where
 * a sign-in from the app goes. Also «Tus dispositivos»' texts.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/installed-app.spec.ts
 */
import {
  APP_HOME_PATH,
  APP_START_PATH,
  appManifest,
  installHintKind,
  installPlatformOf,
  isMobileUserAgent,
  postLoginPath,
} from "./installed-app";
import { deviceKind, deviceName, lastUsedText, sortSessions } from "./device-sessions-text";

let fail = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${!ok && detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ""}`);
}

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

console.log("manifest");
const m = appManifest();
check("named KiraRoom, standalone, scope /", m.name === "KiraRoom" && m.display === "standalone" && m.scope === "/");
check("opens at the Copilot", m.start_url === APP_START_PATH && APP_START_PATH.startsWith(`${APP_HOME_PATH}?`));
check("the app's violet", m.theme_color === "#7c3aed" && m.background_color === "#ffffff");
const sizes = m.icons.map((i) => `${i.sizes}:${i.purpose}`);
check("192, 512 and a maskable icon", ["192x192:any", "512x512:any", "512x512:maskable"].every((s) => sizes.includes(s)), sizes);
check("icons are served by the app itself", m.icons.every((i) => i.src.startsWith("/icons/") && i.type === "image/png"));

console.log("install hint");
check("iPhone", installPlatformOf(IPHONE) === "ios");
check("iPad asking for the desktop site", installPlatformOf(IPAD_DESKTOP, 5) === "ios");
check("a Mac is not an iPad", installPlatformOf(IPAD_DESKTOP, 0) === "other");
check("Android", installPlatformOf(ANDROID) === "android" && isMobileUserAgent(ANDROID));
check("Windows is not a phone", !isMobileUserAgent(WINDOWS));
const base = { standalone: false, dismissed: false, platform: "android" as const, mobile: true, canPrompt: true };
check("Android with the browser's offer: the button", installHintKind(base) === "prompt");
check("Android without it yet: nothing", installHintKind({ ...base, canPrompt: false }) === null);
check("iPhone: the steps", installHintKind({ ...base, platform: "ios", canPrompt: false }) === "ios-steps");
check("never in the installed app", installHintKind({ ...base, standalone: true }) === null);
check("never once closed", installHintKind({ ...base, platform: "ios", dismissed: true }) === null);
check("never on a computer", installHintKind({ ...base, mobile: false }) === null);

console.log("after signing in");
check("the installed app goes back to the Copilot", postLoginPath(null, true) === APP_HOME_PATH);
check("a browser goes to the panel's home", postLoginPath(null, false) === "/dashboard");
check("a panel page asked for is kept", postLoginPath("/dashboard/copilot?source=app", false) === "/dashboard/copilot?source=app");
check("never another site", postLoginPath("https://example.test/dashboard", false) === "/dashboard");
check("never a protocol-relative address", postLoginPath("//example.test/dashboard", true) === APP_HOME_PATH);
check("never outside the panel", postLoginPath("/saas/tenants", false) === "/dashboard");
check("never a look-alike path", postLoginPath("/dashboardx", false) === "/dashboard");

console.log("«Tus dispositivos»");
check("a named device", deviceName({ deviceLabel: "iPhone · app" }) === "iPhone · app");
check("an old session without a name", deviceName({ deviceLabel: null }) === "Dispositivo sin identificar");
check("app or browser", deviceKind({ app: true }) === "App instalada" && deviceKind({ app: false }) === "Navegador");
const now = new Date("2026-12-11T12:00:00Z");
check("just now", lastUsedText("2026-12-11T11:59:30Z", now) === "Ahora mismo");
check("minutes", lastUsedText("2026-12-11T11:30:00Z", now) === "Hace 30 min");
check("hours", lastUsedText("2026-12-11T09:00:00Z", now) === "Hace 3 h");
check("yesterday", lastUsedText("2026-12-10T09:00:00Z", now) === "Ayer");
check("older: the date", /dic/.test(lastUsedText("2026-12-01T09:00:00Z", now)), lastUsedText("2026-12-01T09:00:00Z", now));
const sorted = sortSessions([
  { id: "a", current: false, lastUsedAt: "2026-12-11T11:00:00Z" },
  { id: "b", current: true, lastUsedAt: "2026-12-10T11:00:00Z" },
  { id: "c", current: false, lastUsedAt: "2026-12-11T11:30:00Z" },
]);
check("this device first, then the most recent", sorted.map((s) => s.id).join() === "b,c,a");

if (fail > 0) {
  console.log(`\n${fail} failed`);
  process.exit(1);
}
console.log("\nall passed");
