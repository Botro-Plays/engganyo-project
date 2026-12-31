// Synthesized spin-wheel sounds via WebAudio - no audio assets needed.
// A short square "tick" fires each time the wheel passes a segment boundary,
// spaced along the same ease-out curve the CSS transition uses, so the ticks
// slow down exactly when the wheel does. A small arpeggio marks the win.

let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function tone(at: number, freq: number, dur: number, type: OscillatorType, vol: number) {
  const c = getCtx();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

// Inverse of easeOutCubic, close match to the wheel's cubic-bezier(0.15, 0.9, 0.25, 1)
const easeOutInv = (p: number) => 1 - Math.pow(1 - p, 1 / 3);

/**
 * Schedule a tick at each 45deg segment crossing over `deltaDeg` of rotation
 * compressed into `durationMs`, following the wheel's ease-out curve.
 */
export function scheduleSpinTicks(deltaDeg: number, durationMs: number, segmentAngle = 45) {
  const c = getCtx();
  if (!c || deltaDeg <= 0) return;
  const t0 = c.currentTime;
  for (let a = segmentAngle; a < deltaDeg; a += segmentAngle) {
    const t = easeOutInv(a / deltaDeg) * (durationMs / 1000);
    // ticks near the stop land slightly softer - the wheel is slowing down
    const vol = 0.1 * (1 - 0.4 * (a / deltaDeg));
    tone(t0 + t, 1050, 0.045, 'square', vol);
  }
  // landing thunk as the pointer settles on the prize
  tone(t0 + durationMs / 1000, 180, 0.14, 'triangle', 0.22);
}

/** Rising pixel-arcade arpeggio for the result card. */
export function playWinJingle() {
  const c = getCtx();
  if (!c) return;
  const t0 = c.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((f, i) => tone(t0 + i * 0.11, f, 0.22, 'triangle', 0.16));
}
