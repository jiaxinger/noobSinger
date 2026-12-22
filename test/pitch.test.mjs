import test from "node:test";
import assert from "node:assert/strict";
import { PitchDetector } from "../vendor/pitchy.mjs";
import {
  centsOff,
  judgeSample,
  majorScale,
  midiToFreq,
  midiToName,
  analyzeLongSi,
  scoreNote,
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

test("a note held near the target passes even if the best frame is not shown alone", () => {
  const target = midiToFreq(60);
  const samples = [];
  for (let i = 0; i < 16; i += 1) {
    const cents = i === 3 ? -17 : -12;
    samples.push({
      freq: target * 2 ** (cents / 1200),
      clarity: 0.9,
      rms: 0.05,
    });
  }
  const scored = scoreNote(samples, target);
  assert.equal(scored.passed, true);
  assert.ok(Math.abs(scored.cents + 12) < 1);
});

test("a short in-tune median still passes", () => {
  const target = midiToFreq(72);
  const samples = [];
  for (let i = 0; i < 8; i += 1) {
    samples.push({
      freq: target * 2 ** (16 / 1200),
      clarity: 0.9,
      rms: 0.05,
    });
  }
  const scored = scoreNote(samples, target);
  assert.equal(scored.passed, true);
  assert.ok(Math.abs(scored.cents - 16) < 1);
});

test("C3 major scale stays inside a speaking range", () => {
  const scale = majorScale(48);
  assert.equal(scale[0].name, "C3");
  assert.equal(scale[7].name, "C4");
});

test("a brief in-tune flash does not pass if the median is off", () => {
  const target = midiToFreq(67);
  const samples = [];
  for (let i = 0; i < 20; i += 1) {
    const cents = i === 0 ? -8 : -125;
    samples.push({
      freq: target * 2 ** (cents / 1200),
      clarity: 0.9,
      rms: 0.05,
    });
  }
  const scored = scoreNote(samples, target);
  assert.equal(scored.passed, false);
  assert.ok(scored.cents < -100);
});

test("long si reports length and a softer ending", () => {
  const freq = midiToFreq(48);
  const samples = [];
  for (let i = 0; i < 40; i += 1) {
    samples.push({
      t: i * 40,
      freq,
      clarity: 0.9,
      rms: i < 30 ? 0.05 : 0.02,
    });
  }
  const report = analyzeLongSi(samples, freq);
  assert.equal(report.heard, true);
  assert.ok(report.seconds > 1.4 && report.seconds < 1.7);
  assert.equal(report.volume, "后段变轻了");
  assert.ok(Math.abs(report.pianoCents) < 1);
  assert.ok(report.maxCents < 5);
});

test("long si keeps a quieter stretch instead of cutting it off", () => {
  const freq = midiToFreq(48);
  const samples = [];
  for (let i = 0; i < 30; i += 1) {
    samples.push({
      t: i * 40,
      freq,
      clarity: i % 4 === 0 ? 0.4 : 0.9,
      rms: i < 20 ? 0.02 : 0.003,
    });
  }
  const report = analyzeLongSi(samples);
  assert.equal(report.heard, true);
  assert.ok(report.seconds > 1.0);
});

test("long si ignores silence", () => {
  assert.equal(analyzeLongSi([]).heard, false);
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
