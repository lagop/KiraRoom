import { Resampler } from "./audio";

/** Why the microphone did not open, for the panel to say in words. */
export type MicProblem = "denied" | "missing" | "busy" | "unsupported" | "insecure" | "failed";

export class MicError extends Error {
  constructor(readonly problem: MicProblem) {
    super(`microphone: ${problem}`);
    this.name = "MicError";
  }
}

export function micSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof AudioContext !== "undefined" &&
    typeof AudioWorkletNode !== "undefined"
  );
}

export function micProblemOf(error: unknown): MicProblem {
  switch ((error as { name?: string } | null)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "missing";
    case "NotReadableError":
    case "AbortError":
      return "busy";
    default:
      return "failed";
  }
}

export interface MicOptions {
  /** A microphone chosen by the person (a headset); the device's default otherwise. */
  deviceId?: string | null;
  onSamples: (samples: Float32Array) => void;
  /** The microphone went away: headset off, a call came in, the permission was withdrawn. */
  onLost?: () => void;
  workletUrl?: string;
  /**
   * The browser's own echo cancelling, noise suppression and volume levelling
   * (on unless false). The test page turns them off to see what they change.
   */
  filters?: boolean;
}

/**
 * The microphone as a stream of 16 kHz samples, the same for an order by tap
 * and for hands-free. Nothing is recorded here: whoever listens decides what
 * to keep.
 */
export class Microphone {
  private constructor(
    private readonly stream: MediaStream,
    private readonly context: AudioContext,
    private readonly nodes: AudioNode[],
  ) {}

  static async open(options: MicOptions): Promise<Microphone> {
    if (typeof window !== "undefined" && window.isSecureContext === false) throw new MicError("insecure");
    if (!micSupported()) throw new MicError("unsupported");
    // Made before any await: iOS only lets it run from the tap itself.
    const context = new AudioContext();
    let stream: MediaStream | null = null;
    try {
      const filters = options.filters !== false;
      const audio: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: filters,
        noiseSuppression: filters,
        autoGainControl: filters,
      };
      if (options.deviceId) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: options.deviceId } } });
        } catch (error) {
          // The chosen headset is off: the device's own microphone.
          if (micProblemOf(error) !== "missing") throw error;
        }
      }
      stream = stream ?? (await navigator.mediaDevices.getUserMedia({ audio }));
      if (context.state === "suspended") await context.resume();
      await context.audioWorklet.addModule(options.workletUrl ?? "/voice/capture-worklet.js");
      const source = context.createMediaStreamSource(stream);
      const capture = new AudioWorkletNode(context, "kira-capture");
      const mute = context.createGain();
      mute.gain.value = 0;
      const resampler = new Resampler(context.sampleRate);
      capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const samples = resampler.push(event.data);
        if (samples.length) options.onSamples(samples);
      };
      // Connected to the output, silenced: some browsers do not run a node nobody hears.
      source.connect(capture).connect(mute).connect(context.destination);
      stream.getAudioTracks().forEach((track) => track.addEventListener("ended", () => options.onLost?.()));
      return new Microphone(stream, context, [source, capture, mute]);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => undefined);
      throw error instanceof MicError ? error : new MicError(micProblemOf(error));
    }
  }

  /** The microphone really in use («AirPods de Laura», «Micrófono del iPhone»). */
  get label(): string {
    return this.stream.getAudioTracks()[0]?.label ?? "";
  }

  /** Which of the browser's filters are really on (some browsers ignore the request). */
  get filters(): string {
    const s = this.stream.getAudioTracks()[0]?.getSettings?.() ?? {};
    const on = (v: unknown) => (v === true ? "sí" : v === false ? "no" : "?");
    return `eco ${on(s.echoCancellation)}, ruido ${on(s.noiseSuppression)}, volumen ${on(s.autoGainControl)}`;
  }

  close(): void {
    this.nodes.forEach((node) => node.disconnect());
    this.stream.getTracks().forEach((track) => track.stop());
    if (this.context.state !== "closed") void this.context.close().catch(() => undefined);
  }
}

/** The microphones to choose from. Their names only come once the permission is given. */
export async function listMicrophones(): Promise<Array<{ id: string; label: string }>> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return devices
    .filter((d) => d.kind === "audioinput" && d.deviceId && d.label)
    .map((d) => ({ id: d.deviceId, label: d.label }));
}
