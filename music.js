export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const SOLFEGE = ["do", "re", "mi", "fa", "sol", "la", "si", "do"];
export const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11, 12];
export const A4 = 440;
export const PASS_CENTS = 50;
export const HOLD_MS = 400;
export const NOTE_TIMEOUT_MS = 5000;
export const REF_MS = 800;
export const GAP_MS = 280;

export const START_NOTES = [];
for (let midi = 48; midi <= 72; midi += 1) {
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

export function judgeSample(freq, clarity, targetFreq, minClarity = 0.9) {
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
