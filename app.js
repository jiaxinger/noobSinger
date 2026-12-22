import { PitchDetector } from "./vendor/pitchy.mjs";
import {
  MIN_CLARITY,
  MIN_RMS,
  NOTE_TIMEOUT_MS,
  PASS_CENTS,
  REF_MS,
  GAP_MS,
  SAMPLE_MS,
  DEFAULT_START_MIDI,
  START_NOTES,
  centsOff,
  judgeSample,
  majorScale,
  midiToFreq,
  nearestNote,
  analyzeLongSi,
  scoreNote,
  SI_GAP_MS,
  SI_MAX_MS,
} from "./music.js";

const STORE_KEY = "noobsinger-pitch-v1";
const BUFFER = 4096;

const tabSi = document.getElementById("tab-si");
const tabScale = document.getElementById("tab-scale");
const pageTitle = document.getElementById("page-title");
const pageLead = document.getElementById("page-lead");
const setupHint = document.getElementById("setup-hint");
const volumeWrap = document.getElementById("volume-wrap");
const volumeFill = document.getElementById("volume-fill");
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
let mode = "si";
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
  const prefs = loadPrefs();
  let saved = Number(prefs.startMidi);
  if (!prefs.rangeV2 || !saved) {
    saved = DEFAULT_START_MIDI;
    savePrefs({ startMidi: saved, rangeV2: true });
  }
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

function showMode(next) {
  if (running) stopTest();
  mode = next;
  const si = next === "si";
  tabSi.className = si ? "on" : "";
  tabScale.className = si ? "" : "on";
  pageTitle.textContent = si ? "长丝" : "音阶音准";
  pageLead.textContent = si
    ? "第一步练气息。先听钢琴，再用尽量一样的音高和音量，把「丝」唱长。"
    : "先听钢琴示范音，再唱住。按你唱到的音高来判，不只看最准的一瞬。";
  setupHint.textContent = si
    ? "用这个音起音。要唱出声音，不要只吹气。建议戴耳机。"
    : "默认从 C3 唱到 C4。建议戴耳机。";
  scalePreview.hidden = si;
  startBtn.textContent = si ? "开始长丝" : "开始音阶";
  volumeWrap.hidden = true;
  dots.hidden = si;
  resultCard.hidden = true;
  liveCard.hidden = true;
  setStatus(si ? "点开始后，先听钢琴，再唱丝。" : "点开始后，浏览器会请求麦克风。");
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
    const now = audioCtx.currentTime;
    const dur = ms / 1000;
    const master = audioCtx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.42, now + 0.012);
    master.gain.exponentialRampToValueAtTime(0.16, now + 0.18);
    master.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    master.connect(audioCtx.destination);

    const harmonics = [1, 2, 3, 4, 5, 6, 8];
    const amps = [1, 0.46, 0.24, 0.14, 0.08, 0.05, 0.025];
    harmonics.forEach((harmonic, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = i === 0 ? "triangle" : "sine";
      osc.frequency.value = freq * harmonic;
      gain.gain.value = amps[i];
      osc.connect(gain);
      gain.connect(master);
      osc.start(now);
      osc.stop(now + dur + 0.04);
      if (i === 0) osc.onended = resolve;
    });

    const hammer = audioCtx.createBufferSource();
    const noise = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * 0.03), audioCtx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    hammer.buffer = noise;
    const hammerGain = audioCtx.createGain();
    hammerGain.gain.value = 0.05;
    hammer.connect(hammerGain);
    hammerGain.connect(master);
    hammer.start(now);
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
  const samples = [];
  while (running && performance.now() - started < NOTE_TIMEOUT_MS) {
    const sample = latest;
    updateLive(note, sample);
    samples.push({
      t: performance.now(),
      freq: sample.freq,
      clarity: sample.clarity,
      rms: sample.rms,
    });
    const scored = scoreNote(samples, note.freq);
    if (scored.passed) {
      return {
        passed: true,
        cents: scored.cents,
        reason: "",
        heard: nearestNote(note.freq * 2 ** (scored.cents / 1200)).name,
      };
    }
    await wait(SAMPLE_MS);
  }
  const scored = scoreNote(samples, note.freq);
  return {
    passed: false,
    cents: scored.cents,
    reason: scored.reason,
    heard: scored.cents == null ? "" : nearestNote(note.freq * 2 ** (scored.cents / 1200)).name,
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
    const reason = !r.passed && r.reason ? ` · ${r.reason}` : "";
    return `<li><span class="${cls}">${r.solfege} ${r.name} ${mark}</span> · ${detail}${reason}</li>`;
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

function formatSeconds(n) {
  return `${n.toFixed(1)} 秒`;
}

function signedCents(n) {
  if (n == null || Number.isNaN(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(0)} 音分`;
}

function updateSiLive(report) {
  targetLabel.textContent = "丝";
  if (!report.heard) {
    heardLabel.textContent = "等待发声";
    centsLabel.textContent = "先稳住起音";
    volumeFill.style.width = "0%";
    return;
  }
  targetLabel.textContent = formatSeconds(report.seconds);
  heardLabel.textContent = nearestNote(report.anchorFreq).name;
  const cents = report.currentCents;
  const shown = Math.max(-100, Math.min(100, cents));
  needle.style.left = `${50 + shown / 2}%`;
  needle.style.background = Math.abs(cents) <= PASS_CENTS ? "var(--good)" : "var(--bad)";
  const dir = cents > 8 ? "音高偏高" : cents < -8 ? "音高偏低" : "音高稳住";
  centsLabel.textContent = `${dir} ${signedCents(cents)}`;
  const ratio = Math.max(0.25, Math.min(2.5, report.currentRatio || 1));
  volumeFill.style.width = `${((ratio - 0.25) / 2.25) * 100}%`;
  volumeFill.style.background = report.currentRatio < 0.6 || report.currentRatio > 1.5 ? "var(--warn)" : "var(--good)";
}

function showSiResult(report, targetFreq) {
  liveCard.hidden = true;
  resultCard.hidden = false;
  setupCard.hidden = false;
  startBtn.hidden = false;
  stopBtn.hidden = true;
  if (!report.heard) {
    summaryLine.textContent = "没有唱出来。丝要带上声音，不要只吹气。";
    resultList.innerHTML = "";
    return;
  }
  const note = nearestNote(report.anchorFreq).name;
  const piano = report.pianoCents == null ? "" : `起音比钢琴 ${signedCents(report.pianoCents)}。`;
  summaryLine.textContent = `丝唱了 ${formatSeconds(report.seconds)}。${report.volume}。${piano}`;
  resultList.innerHTML = [
    `<li>起音 ${note}</li>`,
    `<li>音高中位偏离 ${signedCents(report.medianCents)}，最大 ${Math.abs(report.maxCents).toFixed(0)} 音分</li>`,
    `<li>结束时音量是起音的 ${report.endRatio.toFixed(1)} 倍</li>`,
  ].join("");
  savePrefs({ lastSi: { ...report, targetFreq, at: Date.now() } });
}

async function runLongSi() {
  resultCard.hidden = true;
  liveCard.hidden = false;
  volumeWrap.hidden = false;
  dots.hidden = true;
  startBtn.hidden = true;
  stopBtn.hidden = false;
  startSelect.disabled = true;
  const targetFreq = midiToFreq(Number(startSelect.value));
  const samples = [];
  try {
    setStatus("正在打开麦克风…");
    await ensureAudio();
    running = true;
    loopRead();
    stepLabel.textContent = "气息 · 长丝";
    targetLabel.textContent = "丝";
    heardLabel.textContent = "先听钢琴";
    centsLabel.textContent = "偏差 —";
    volumeFill.style.width = "0%";
    setStatus("先听这个音，再按它唱丝。");
    await playTone(targetFreq, REF_MS);
    await wait(GAP_MS);
    if (!running) return;
    setStatus("唱丝。音高和音量尽量不要变，能多长就多长。");
    heardLabel.textContent = "请唱丝";
    const started = performance.now();
    while (running && performance.now() - started < SI_MAX_MS) {
      const sample = { ...latest, t: performance.now() };
      samples.push(sample);
      const report = analyzeLongSi(samples, targetFreq);
      updateSiLive(report);
      const waited = performance.now() - started;
      if (report.heard && performance.now() - report.lastT > SI_GAP_MS) break;
      if (!report.heard && waited > 8000) break;
      await wait(SAMPLE_MS);
    }
    if (running) {
      setStatus("这一次结束。");
      showSiResult(analyzeLongSi(samples, targetFreq), targetFreq);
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
    volumeWrap.hidden = true;
  }
}

function stopTest() {
  running = false;
}

function startCurrent() {
  if (mode === "si") runLongSi();
  else runTest();
}

fillStartNotes();
showMode("si");
startSelect.addEventListener("change", () => {
  savePrefs({ startMidi: Number(startSelect.value), rangeV2: true });
  renderPreview();
});
tabSi.addEventListener("click", () => showMode("si"));
tabScale.addEventListener("click", () => showMode("scale"));
startBtn.addEventListener("click", startCurrent);
againBtn.addEventListener("click", startCurrent);
stopBtn.addEventListener("click", stopTest);
