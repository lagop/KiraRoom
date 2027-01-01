/**
 * Kira's replies aloud, with the device's own voice: nothing is sent
 * anywhere and it costs nothing.
 */

/** A reply as it is said: no markdown, links by their text, symbols in words. */
export function spokenText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    // "35,00" is read "treinta y cinco coma cero cero"; the voices do know the currency signs.
    .replace(/(\d)[.,]00(?=\s*\p{Sc})/gu, "$1")
    .replace(/(\p{Sc}\s*[\d.,]*\d)[.,]00(?!\d)/gu, "$1")
    .replace(/\s*→\s*/g, " a ")
    .replace(/\s+·\s+/g, ", ")
    .replace(/[«»"“”]/g, "")
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/[.!?:,;…]$/.test(line) ? line : `${line}.`))
    .join(" ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * In pieces of a sentence or two: Chrome goes quiet on a long one after some
 * fifteen seconds.
 */
export function speechPieces(text: string, max = 180): string[] {
  const pieces: string[] = [];
  let open = "";
  const add = (part: string) => {
    if (open && open.length + 1 + part.length > max) {
      pieces.push(open);
      open = "";
    }
    open = open ? `${open} ${part}` : part;
  };
  for (const sentence of text.split(/(?<=[.!?…])\s+/).filter(Boolean)) {
    if (sentence.length <= max) add(sentence);
    else sentence.split(/\s+/).forEach(add);
  }
  if (open) pieces.push(open);
  return pieces;
}

/** The best voice of the device: the country's own first, the natural ones before the robotic. */
export function pickVoice<V extends { lang: string; name: string; localService?: boolean }>(
  voices: V[],
  locale: string,
): V | null {
  const wanted = locale.toLowerCase();
  const language = wanted.split("-")[0];
  const score = (v: V) => {
    const lang = v.lang.toLowerCase().replace("_", "-");
    if (!lang.startsWith(language)) return -1;
    const natural = /natural|neural|premium|enhanced|mejorada|siri/i.test(v.name);
    return (lang === wanted ? 10 : 0) + (natural ? 4 : 0) + (v.localService ? 1 : 0);
  };
  const best = [...voices].sort((a, b) => score(b) - score(a))[0];
  return best && score(best) >= 0 ? best : null;
}

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

export function speechSupported(): boolean {
  return synth() !== null;
}

/**
 * Called from a tap: phones only let a page speak once it has done it from a
 * touch. After this one, silent, the replies may come on their own.
 */
export function unlockSpeech(): void {
  const s = synth();
  if (!s || s.speaking) return;
  const silent = new SpeechSynthesisUtterance(" ");
  silent.volume = 0;
  s.speak(silent);
}

export function stopSpeaking(): void {
  synth()?.cancel();
}

/** Says it; true once said, false when the device would not (no permission, no voice) or it was stopped. */
export function speak(text: string, locale: string): Promise<boolean> {
  const s = synth();
  const pieces = speechPieces(spokenText(text));
  if (!s || pieces.length === 0) return Promise.resolve(false);
  s.cancel();
  const voice = pickVoice(s.getVoices(), locale);
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (said: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(said);
    };
    // A refused device raises no event at all: it must not leave the panel waiting.
    const expect = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(false), ms);
    };
    expect(4000);
    pieces.forEach((piece, i) => {
      const u = new SpeechSynthesisUtterance(piece);
      u.lang = voice?.lang ?? locale;
      if (voice) u.voice = voice;
      u.onstart = () => expect(4000 + piece.length * 200);
      u.onerror = () => finish(false);
      u.onend = () => {
        if (i === pieces.length - 1) finish(true);
      };
      s.speak(u);
    });
  });
}
