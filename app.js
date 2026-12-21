import { PitchDetector } from "./vendor/pitchy.mjs";
import {
  HOLD_MS,
  NOTE_TIMEOUT_MS,
  PASS_CENTS,
  REF_MS,
  GAP_MS,
  START_NOTES,
  centsOff,
  judgeSample,
  majorScale,
  nearestNote,
} from "./music.js";

const STORE_KEY = "noobsinger-pitch-v1";
const BUFFER = 2048;
const MIN_CLARITY = 0.9;
const MIN_RMS = 0.01;

const startSelect = document.getElementById("start-note");
const scalePreview = document.getElementById("scale-preview");
const startBtn = document.getElementById("start-btn");
const stopBtn = document.getElementById("stop-btn");
const againBtn = document.getElementById("again-btn");
const statusEl = document.getElementById("status");
const liveCard = document.getElementById("live-card");
const resultCard = document.getElementById("result-card");
const setupCard = document.getElementById("setup-card");
const stepLabel = document.getElementById("step-label");
const targetLabel = document.getElementById("target-label");
const heardLabel = document.getElementById("heard-label");
const centsLabel = document.getElementById("cents-label");
const needle = document.getElementById("needle");
const dots = document.getElementById("dots");
const summaryLine = document.getElementById("summary-line");
const resultList = document.getElementById("result-list");

let audioCtx = null;
let micStream = null;
let analyser = null;
let detector = null;
let timeBuf = null;
let running = false;
let rafId = 0;
let latest = { freq: 0, clarity: 0, rms: 0 };

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
  } catch {
    return {};
  }
}

function savePrefs( partial ) {
  const next = { ...loadPrefs(), ...partial };
  localStorage.setItem(STORE_KEY, JSON.stringify(next));
}

function fillStartNotes() {
  const saved = Number(loadPrefs().startMidi) || 60;
  startSelect.innerHTML = START_NOTES.map((n) => {
    const selected = n.midi === saved ? " selected" : "";
    return `<option value="${n.midi}"${selected}>${n.name}</option>`;
  }).join("");
  renderPreview();
}

function currentScale() {
  return majorScale(Number(startSelect.value));
}

function renderPreview() {
  const scale = currentScale();
  scalePreview.textContent = "这一轮：" + scale.map((n) => `${n.solfege} ${n.name}`).join("  ");
}

function setStatus(text) {
  statusEl.textContent = text;
}

function rmsOf(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

function readPitch() {
  if (!analyser || !detector) return latest;
  analyser.getFloatTimeDomainData(timeBuf);
  const rms = rmsOf(timeBuf);
  const [freq, clarity] = detector.findPitch(timeBuf, audioCtx.sampleRate);
  latest = { freq, clarity, rms };
  return latest;
}

function loopRead() {
  if (!running) return;
  readPitch();
  rafId = requestAnimationFrame(loopRead);
}

async function ensureAudio() {
  if (!audioCtx) audioCtx = new AudioContext();
  if (audioCtx.state === "suspended") await audioCtx.resume();
  if (!micStream) {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const source = audioCtx.createMediaStreamSource(micStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = BUFFER;
    source.connect(analyser);
    timeBuf = new Float32Array(analyser.fftSize);
    detector = PitchDetector.forFloat32Array(timeBuf.length);
  }
}

function playTone(freq, ms) {
  return new Promise((resolve) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, audioCtx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + ms / 1000);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + ms / 1000 + 0.02);
    osc.onended = resolve;
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function renderDots(results, current) {
  const scale = currentScale();
  dots.innerHTML = scale.map((_, i) => {
    let cls = "";
    if (results[i]) cls = results[i].passed ? "pass" : "fail";
    else if (i === current) cls = "now";
    return `<li class="${cls}"></li>`;
  }).join("");
}

function updateLive(note, sample) {
  targetLabel.textContent = `${note.solfege}  ${note.name}`;
  const judged = judgeSample(sample.freq, sample.clarity, note.freq, MIN_CLARITY);
  if (!judged.heard || sample.rms < MIN_RMS) {
    heardLabel.textContent = "等待发声";
    centsLabel.textContent = "偏差 —";
    needle.style.left = "50%";
    needle.style.background = "var(--warn)";
    return judged;
  }
  const near = nearestNote(sample.freq);
  heardLabel.textContent = `听到 ${near.name}`;
  const cents = centsOff(sample.freq, note.freq);
  const shown = Math.max(-100, Math.min(100, cents));
  needle.style.left = `${50 + shown / 2}%`;
  needle.style.background = Math.abs(cents) <= PASS_CENTS ? "var(--good)" : "var(--bad)";
  const dir = cents > 8 ? "偏高" : cents < -8 ? "偏低" : "接近";
  centsLabel.textContent = `${dir} ${cents > 0 ? "+" : ""}${cents.toFixed(0)} 音分`;
  return judged;
}

async function listenForNote(note) {
  const started = performance.now();
  let holdStart = 0;
  let bestAbs = Infinity;
  let bestCents = null;
  while (running && performance.now() - started < NOTE_TIMEOUT_MS) {
    const sample = latest;
    const judged = updateLive(note, sample);
    if (judged.heard && sample.rms >= MIN_RMS && judged.cents != null) {
      const abs = Math.abs(judged.cents);
      if (abs < bestAbs) {
        bestAbs = abs;
        bestCents = judged.cents;
      }
      if (judged.inTune) {
        if (!holdStart) holdStart = performance.now();
        if (performance.now() - holdStart >= HOLD_MS) {
          return { passed: true, cents: judged.cents, heard: nearestNote(sample.freq).name };
        }
      } else {
        holdStart = 0;
      }
    } else {
      holdStart = 0;
    }
    await wait(40);
  }
  return {
    passed: false,
    cents: bestCents,
    heard: bestCents == null ? "" : nearestNote(note.freq * 2 ** (bestCents / 1200)).name,
  };
}

function showResults(results) {
  const passed = results.filter((r) => r.passed).length;
  const heard = results.filter((r) => r.cents != null);
  const avg = heard.length
    ? heard.reduce((s, r) => s + Math.abs(r.cents), 0) / heard.length
    : null;
  summaryLine.textContent = avg == null
    ? `通过 ${passed} / ${results.length}。这一轮没有采到稳定音高。`
    : `通过 ${passed} / ${results.length}。采到的音平均偏差 ${avg.toFixed(0)} 音分。`;
  resultList.innerHTML = results.map((r) => {
    const mark = r.passed ? "过了" : "还没";
    const cls = r.passed ? "ok" : "bad";
    const detail = r.cents == null ? "没有采到" : `${r.cents > 0 ? "+" : ""}${r.cents.toFixed(0)} 音分`;
    return `<li><span class="${cls}">${r.solfege} ${r.name} ${mark}</span> · ${detail}</li>`;
  }).join("");
  liveCard.hidden = true;
  resultCard.hidden = false;
  setupCard.hidden = false;
  startBtn.hidden = false;
  stopBtn.hidden = true;
  savePrefs({ lastResults: results, lastAt: Date.now() });
}

async function runTest() {
  resultCard.hidden = true;
  liveCard.hidden = false;
  startBtn.hidden = true;
  stopBtn.hidden = false;
  startSelect.disabled = true;
  const scale = currentScale();
  const results = [];
  renderDots(results, 0);
  try {
    setStatus("正在打开麦克风…");
    await ensureAudio();
    running = true;
    loopRead();
    for (let i = 0; i < scale.length; i += 1) {
      if (!running) break;
      const note = scale[i];
      renderDots(results, i);
      stepLabel.textContent = `第 ${i + 1} / ${scale.length} 个音`;
      targetLabel.textContent = `${note.solfege}  ${note.name}`;
      heardLabel.textContent = "先听参考音";
      centsLabel.textContent = "偏差 —";
      setStatus("先听这个音，停掉后再唱。");
      await playTone(note.freq, REF_MS);
      await wait(GAP_MS);
      if (!running) break;
      setStatus("现在唱，并稳住。");
      heardLabel.textContent = "请唱这个音";
      const outcome = await listenForNote(note);
      results.push({ ...note, ...outcome });
      renderDots(results, i + 1);
    }
    if (running && results.length === scale.length) {
      setStatus("这一轮结束。");
      showResults(results);
    } else {
      setStatus("已停止。");
      liveCard.hidden = true;
    }
  } catch (err) {
    const denied = err && (err.name === "NotAllowedError" || err.name === "NotFoundError");
    setStatus(denied ? "没有麦克风权限，或找不到麦克风。" : "打不开音频，请换浏览器或检查权限。");
    liveCard.hidden = true;
  } finally {
    running = false;
    cancelAnimationFrame(rafId);
    startSelect.disabled = false;
    startBtn.hidden = false;
    stopBtn.hidden = true;
  }
}

function stopTest() {
  running = false;
}

fillStartNotes();
startSelect.addEventListener("change", () => {
  savePrefs({ startMidi: Number(startSelect.value) });
  renderPreview();
});
startBtn.addEventListener("click", runTest);
againBtn.addEventListener("click", runTest);
stopBtn.addEventListener("click", stopTest);
