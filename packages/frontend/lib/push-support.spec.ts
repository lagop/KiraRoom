/**
 * «Avisos en este dispositivo»: what each browser is offered, the device's
 * name, the key's bytes, and a service worker that only shows notices.
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/push-support.spec.ts
 */
import * as fs from "fs";
import * as path from "path";
import { base64UrlToBytes, deviceLabelOf, isIos, pushSupport, type BrowserTraits } from "./push-support";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`, detail ?? "");
  }
}

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const MAC_FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0";

const traits = (extra: Partial<BrowserTraits>): BrowserTraits => ({
  userAgent: ANDROID_CHROME,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: "default",
  ...extra,
});

console.log("what the section offers");
check(
  "iPhone in Safari: add to the home screen first",
  pushSupport(traits({ userAgent: IPHONE_SAFARI, hasPushManager: false, hasNotification: false })) === "ios-home-screen",
);
check(
  "iPad asking for the desktop site is still an iPad",
  isIos({ userAgent: IPAD_DESKTOP_MODE, platform: "MacIntel", maxTouchPoints: 5 }) &&
    !isIos({ userAgent: IPAD_DESKTOP_MODE, platform: "MacIntel", maxTouchPoints: 0 }),
);
check(
  "iPhone opened from the home screen (iOS 16.4+): the switch",
  pushSupport(traits({ userAgent: IPHONE_SAFARI, standalone: true })) === "ready",
);
check(
  "iPhone from the home screen on an old iOS (no PushManager): the home-screen step again",
  pushSupport(traits({ userAgent: IPHONE_SAFARI, standalone: true, hasPushManager: false })) === "ios-home-screen",
);
check("Android Chrome: the switch", pushSupport(traits({})) === "ready");
check("blocked: how to allow it", pushSupport(traits({ permission: "denied" })) === "denied");
check(
  "no service worker: unsupported",
  pushSupport(traits({ userAgent: WINDOWS_EDGE, hasServiceWorker: false })) === "unsupported",
);

console.log("device names");
check("iPhone · Safari", deviceLabelOf(IPHONE_SAFARI) === "iPhone · Safari", deviceLabelOf(IPHONE_SAFARI));
check("Android · Chrome", deviceLabelOf(ANDROID_CHROME) === "Android · Chrome", deviceLabelOf(ANDROID_CHROME));
check("Windows · Edge", deviceLabelOf(WINDOWS_EDGE) === "Windows · Edge", deviceLabelOf(WINDOWS_EDGE));
check("Mac · Firefox", deviceLabelOf(MAC_FIREFOX) === "Mac · Firefox", deviceLabelOf(MAC_FIREFOX));
check("iPad · Safari", deviceLabelOf(IPAD_DESKTOP_MODE, "MacIntel", 5) === "iPad · Safari");
check("unknown: a plain name", deviceLabelOf("") === "Este dispositivo");

console.log("the server's key");
const bytes = base64UrlToBytes("AQID_-8");
check("base64url without padding", Array.from(bytes).join(",") === "1,2,3,255,239", Array.from(bytes));

console.log("the service worker");
const sw = fs.readFileSync(path.join(__dirname, "..", "public", "sw.js"), "utf8");
check("shows pushes", /addEventListener\("push"/.test(sw));
check("opens the appointment on tap", /addEventListener\("notificationclick"/.test(sw));
check("no fetch handler, no cache", !/addEventListener\(["']fetch/.test(sw) && !/caches\./.test(sw));
check("opens only pages of this site", /wanted\.origin === self\.location\.origin/.test(sw));

console.log("the production image serves it");
const dockerfile = fs.readFileSync(path.join(__dirname, "..", "Dockerfile"), "utf8");
check("public/ is copied", /COPY --from=builder \/repo\/packages\/frontend\/public \.\/public/.test(dockerfile));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
