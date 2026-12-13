/* Áudio sintetizado (WebAudio): motosserra, estalo da dobradiça e impacto. */
let actx = null, noiseBuf = null, saw = null;
export const soundOn = () => document.getElementById('tgSound').checked;
export function ac() {
  if (!actx) {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    noiseBuf = actx.createBuffer(1, actx.sampleRate * 2, actx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function noise(dur, type, freq, gain, q = 0.8) {
  const a = ac(), s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(gain, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  s.connect(f).connect(g).connect(a.destination); s.start(); s.stop(a.currentTime + dur);
}
export function sndCrack() { if (!soundOn()) return; noise(0.18, 'bandpass', 2600, 0.7); setTimeout(() => noise(0.3, 'bandpass', 1400, 0.45), 90); }
export function sndThud(k) {
  if (!soundOn()) return;
  const a = ac(), o = a.createOscillator(), g = a.createGain();
  o.frequency.setValueAtTime(60, a.currentTime); o.frequency.exponentialRampToValueAtTime(28, a.currentTime + 0.7);
  g.gain.setValueAtTime(0.9 * k, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.9);
  o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 1);
  noise(1.3, 'lowpass', 380, 0.7 * k); noise(1.8, 'highpass', 3200, 0.12 * k);
}
export function sawStart() {
  if (saw || !soundOn()) return;
  const a = ac(), o1 = a.createOscillator(), o2 = a.createOscillator(), f = a.createBiquadFilter(), g = a.createGain(), lfo = a.createOscillator(), lg = a.createGain();
  o1.type = 'sawtooth'; o1.frequency.value = 118; o2.type = 'square'; o2.frequency.value = 59;
  f.type = 'lowpass'; f.frequency.value = 1300; g.gain.value = 0.0001;
  g.gain.exponentialRampToValueAtTime(0.045, a.currentTime + 0.25);
  lfo.frequency.value = 9; lg.gain.value = 0.012; lfo.connect(lg).connect(g.gain);
  o1.connect(f); o2.connect(f); f.connect(g).connect(a.destination);
  [o1, o2, lfo].forEach(o => o.start());
  saw = { stop: () => { g.gain.setTargetAtTime(0.0001, a.currentTime, 0.08); [o1, o2, lfo].forEach(o => o.stop(a.currentTime + 0.5)); } };
}
export function sawStop() { if (saw) { saw.stop(); saw = null; } }
