import test from "node:test";
import assert from "node:assert/strict";
import { PitchDetector } from "../vendor/pitchy.mjs";
import {
  centsOff,
  judgeSample,
  majorScale,
  midiToFreq,
  midiToName,
} from "../music.js";

test("C4 is 261.63 Hz and named C4", () => {
  assert.equal(midiToName(60), "C4");
  assert.ok(Math.abs(midiToFreq(60) - 261.6256) < 0.01);
});

test("C major scale has eight notes ending on C5", () => {
  const scale = majorScale(60);
  assert.deepEqual(scale.map((n) => n.name), ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"]);
  assert.deepEqual(scale.map((n) => n.solfege), ["do", "re", "mi", "fa", "sol", "la", "si", "do"]);
});

test("50 cents around the target counts as in tune", () => {
  const target = midiToFreq(69);
  const sharp = target * 2 ** (40 / 1200);
  const tooSharp = target * 2 ** (70 / 1200);
  assert.equal(judgeSample(sharp, 0.95, target).inTune, true);
  assert.equal(judgeSample(tooSharp, 0.95, target).inTune, false);
  assert.ok(Math.abs(centsOff(sharp, target) - 40) < 0.01);
});

test("pitchy detects a 440 Hz sine", () => {
  const sampleRate = 48000;
  const length = 2048;
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    buf[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate);
  }
  const detector = PitchDetector.forFloat32Array(length);
  const [freq, clarity] = detector.findPitch(buf, sampleRate);
  assert.ok(clarity > 0.9, `clarity ${clarity}`);
  assert.ok(Math.abs(freq - 440) < 1, `freq ${freq}`);
});
