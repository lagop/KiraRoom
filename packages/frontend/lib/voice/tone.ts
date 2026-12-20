/** Short tones, so whoever has their hands busy knows without looking. */
const TONES = {
  start: [660, 880],
  end: [880],
  error: [330, 260],
} as const;

let context: AudioContext | null = null;

export function playTone(kind: keyof typeof TONES): void {
  if (typeof AudioContext === "undefined") return;
  try {
    context = context ?? new AudioContext();
    if (context.state === "suspended") void context.resume();
    const now = context.currentTime;
    TONES[kind].forEach((hz, i) => {
      const at = now + i * 0.09;
      const tone = context!.createOscillator();
      const volume = context!.createGain();
      tone.frequency.value = hz;
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(0.08, at + 0.01);
      volume.gain.linearRampToValueAtTime(0, at + 0.08);
      tone.connect(volume).connect(context!.destination);
      tone.start(at);
      tone.stop(at + 0.09);
    });
  } catch {
    // A tone is never worth an error.
  }
}
