/** For the specs only. */
/** A recording as the panel sends it: 16-bit mono WAV at 16 kHz. */
export function wav(seconds: number, opts: { channels?: number; rate?: number; claims?: number } = {}): Buffer {
  const bytes = Math.round(seconds * 16_000) * 2;
  const b = Buffer.alloc(44 + bytes);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(36 + bytes, 4);
  b.write("WAVEfmt ", 8, "latin1");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(opts.channels ?? 1, 22);
  b.writeUInt32LE(opts.rate ?? 16_000, 24);
  b.writeUInt32LE(32_000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36, "latin1");
  b.writeUInt32LE(opts.claims ?? bytes, 40);
  return b;
}
