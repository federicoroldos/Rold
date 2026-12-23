// The sound Rold makes when it finishes answering: two soft bell notes, made here, no audio file.

const NOTES = [[659.25, 0], [987.77, 0.13]]; // [Hz, seconds from the start]: E5, B5
const LENGTH = 1.1;

export function drawChime(ctx) {
  const t0 = ctx.currentTime + 0.03;
  for (const [freq, at] of NOTES) {
    // A quieter octave on top gives the note its bell color.
    for (const [mult, level] of [[1, 0.16], [2, 0.03]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq * mult;
      gain.gain.setValueAtTime(0, t0 + at);
      gain.gain.linearRampToValueAtTime(level, t0 + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.85);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + 0.9);
    }
  }
}

export async function chime() {
  let ctx;
  try {
    ctx = new AudioContext();
    drawChime(ctx);
    setTimeout(() => ctx.close().catch(() => {}), (LENGTH + 0.5) * 1000);
  } catch {
    ctx?.close().catch(() => {}); // no audio device: stay silent
  }
}
