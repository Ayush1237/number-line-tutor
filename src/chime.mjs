// A short two-note chime for a correct answer, synthesised here (no audio files, no licence
// questions). 16-bit mono PCM WAV at 16 kHz: small, and phone lines are narrow anyway.

export function chimeWav({ sampleRate = 16000 } = {}) {
  const notes = [
    { freq: 659.25, start: 0, dur: 0.22 }, // E5
    { freq: 880.0, start: 0.12, dur: 0.38 }, // A5
  ];
  const total = Math.ceil(0.55 * sampleRate);
  const pcm = new Float32Array(total);
  for (const n of notes) {
    const s0 = Math.floor(n.start * sampleRate);
    const len = Math.floor(n.dur * sampleRate);
    for (let i = 0; i < len && s0 + i < total; i++) {
      const t = i / sampleRate;
      const attack = Math.min(1, i / (0.008 * sampleRate));
      const decay = Math.exp(-t * 9);
      // a little second harmonic makes it sound like a bell rather than a beep
      pcm[s0 + i] += 0.38 * attack * decay * (Math.sin(2 * Math.PI * n.freq * t) + 0.25 * Math.sin(4 * Math.PI * n.freq * t));
    }
  }
  const data = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), i * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
