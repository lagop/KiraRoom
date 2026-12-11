/**
 * What «Tus dispositivos» calls a session: the device and the app or browser
 * it was opened in, from the sign-in's User-Agent («iPhone · app»,
 * «Android · Chrome», «Windows · Edge»). Only this label is kept, never the
 * User-Agent itself. Unknown parts fall back to plain words.
 */
export const DEVICE_LABEL_MAX = 60;

function deviceOf(ua: string): string {
  if (/iPhone|iPod/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  // iPadOS asks for the desktop site: a Mac with a touch screen.
  if (/Macintosh/i.test(ua) && /Mobile\//i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Android" : "Tableta Android";
  if (/CrOS/i.test(ua)) return "Chromebook";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
  if (/Linux/i.test(ua)) return "Linux";
  return "Dispositivo";
}

function browserOf(ua: string): string {
  if (/Edg(e|A|iOS)?\//i.test(ua)) return "Edge";
  if (/SamsungBrowser\//i.test(ua)) return "Samsung Internet";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/Firefox\/|FxiOS\//i.test(ua)) return "Firefox";
  if (/Chrome\/|CriOS\//i.test(ua)) return "Chrome";
  if (/Safari\//i.test(ua)) return "Safari";
  return "navegador";
}

/** «iPhone · app» for the installed app, «iPhone · Safari» in a browser. */
export function deviceLabel(userAgent: string | null | undefined, app: boolean): string {
  const ua = typeof userAgent === "string" ? userAgent.slice(0, 512) : "";
  const label = `${deviceOf(ua)} · ${app ? "app" : browserOf(ua)}`;
  return label.slice(0, DEVICE_LABEL_MAX);
}
