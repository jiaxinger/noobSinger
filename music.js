export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const SOLFEGE = ["do", "re", "mi", "fa", "sol", "la", "si", "do"];
export const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11, 12];
export const A4 = 440;
export const PASS_CENTS = 50;
export const HOLD_MS = 400;
export const NOTE_TIMEOUT_MS = 5000;
export const REF_MS = 1400;
export const GAP_MS = 280;
export const MIN_CLARITY = 0.82;
export const MIN_RMS = 0.008;
export const SAMPLE_MS = 40;

export const DEFAULT_START_MIDI = 48;
export const MIN_VOICED_MS = 240;

export const START_NOTES = [];
for (let midi = 40; midi <= 67; midi += 1) {
  START_NOTES.push({ midi, name: midiToName(midi) });
}

export function midiToFreq(midi) {
  return A4 * 2 ** ((midi - 69) / 12);
}

export function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / A4);
}

export function midiToName(midi) {
  const n = Math.round(midi);
  const name = NOTE_NAMES[((n % 12) + 12) % 12];
  const octave = Math.floor(n / 12) - 1;
  return name + octave;
}

export function centsOff(freq, targetFreq) {
  return 1200 * Math.log2(freq / targetFreq);
}

export function nearestNote(freq) {
  const midi = Math.round(freqToMidi(freq));
  return { midi, name: midiToName(midi), cents: centsOff(freq, midiToFreq(midi)) };
}

export function majorScale(startMidi) {
  return MAJOR_STEPS.map((step, i) => {
    const midi = startMidi + step;
    return {
      midi,
      freq: midiToFreq(midi),
      name: midiToName(midi),
      solfege: SOLFEGE[i],
    };
  });
}

export function judgeSample(freq, clarity, targetFreq, minClarity = MIN_CLARITY) {
  if (!freq || clarity < minClarity) {
    return { heard: false, inTune: false, cents: null, octaveOff: false };
  }
  const cents = centsOff(freq, targetFreq);
  const abs = Math.abs(cents);
  const octaveOff = abs > 50 && Math.abs(Math.abs(cents) - 1200) <= PASS_CENTS;
  return {
    heard: true,
    inTune: abs <= PASS_CENTS,
    cents,
    octaveOff,
  };
}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const SI_GAP_MS = 1800;
export const SI_MAX_MS = 60000;
export const SI_MIN_RMS = 0.0025;

export function analyzeLongSi(samples, targetFreq) {
  const sounding = samples.filter((s) => s.rms >= SI_MIN_RMS && s.t != null);
  if (sounding.length < 3) {
    return { heard: false, seconds: 0, lastT: 0 };
  }
  const pitched = sounding.filter((s) => s.freq && s.clarity >= 0.65);
  const anchorRms = median(sounding.slice(0, Math.min(sounding.length, 5)).map((s) => s.rms));
  const ratios = sounding.map((_, i) => {
    const slice = sounding.slice(Math.max(0, i - 4), i + 1);
    return median(slice.map((s) => s.rms)) / anchorRms;
  });
  const endRatio = median(ratios.slice(-5));
  const totalMs = Math.max(0, sounding[sounding.length - 1].t - sounding[0].t);
  let volume = "音量大致稳住";
  if (endRatio < 0.45) volume = "后段变轻了";
  else if (endRatio > 1.8) volume = "后段变响了";
  const anchorFreq = pitched.length
    ? median(pitched.slice(0, Math.min(pitched.length, 5)).map((s) => s.freq))
    : null;
  const cents = anchorFreq ? pitched.map((s) => centsOff(s.freq, anchorFreq)) : [];
  return {
    heard: true,
    seconds: totalMs / 1000,
    lastT: sounding[sounding.length - 1].t,
    anchorFreq,
    medianCents: cents.length ? median(cents) : null,
    maxCents: cents.length ? Math.max(...cents.map((n) => Math.abs(n))) : null,
    currentCents: cents.length ? cents[cents.length - 1] : null,
    currentRatio: ratios[ratios.length - 1],
    endRatio,
    pianoCents: targetFreq && anchorFreq ? centsOff(anchorFreq, targetFreq) : null,
    volume,
  };
}

export function scoreNote(samples, targetFreq) {
  const voiced = samples.filter((s) => s.freq && s.clarity >= MIN_CLARITY && s.rms >= MIN_RMS);
  if (!voiced.length) {
    return { passed: false, cents: null, reason: "没有唱出来", inTuneMs: 0 };
  }
  const centsList = voiced.map((s) => centsOff(s.freq, targetFreq));
  const mid = median(centsList);
  const voicedMs = voiced.length * SAMPLE_MS;
  if (Math.abs(mid) <= PASS_CENTS && voicedMs >= MIN_VOICED_MS) {
    return { passed: true, cents: mid, reason: "", inTuneMs: voicedMs };
  }
  if (Math.abs(mid) <= PASS_CENTS) {
    return { passed: false, cents: mid, reason: "唱到了，但太短", inTuneMs: voicedMs };
  }
  return { passed: false, cents: mid, reason: "偏了", inTuneMs: voicedMs };
}
