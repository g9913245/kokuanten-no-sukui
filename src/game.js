const LANE_COUNT = 6;
const SONG_MS = 120000;
const APPROACH_MS = 2000;
const SUPPORT_MS = 8000;

const SCORE_TABLE = {
  PERFECT: 1000,
  GREAT: 700,
  GOOD: 400,
  MISS: 0,
};

const baseWindows = {
  PERFECT: 60,
  GREAT: 120,
  GOOD: 180,
};

const wideWindows = {
  PERFECT: 90,
  GREAT: 160,
  GOOD: 240,
};

const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");
const lifeMeter = document.getElementById("life-meter");
const purifyMeter = document.getElementById("purify-meter");
const comboDisplay = document.getElementById("combo-display");
const scoreDisplay = document.getElementById("score-display");
const timeDisplay = document.getElementById("time-display");
const supportBtn = document.getElementById("support-btn");
const supportCount = document.getElementById("support-count");
const supportRing = document.getElementById("support-ring");
const pauseBtn = document.getElementById("pause-btn");
const resultModal = document.getElementById("result-modal");
const retryBtn = document.getElementById("retry-btn");

const resultScore = document.getElementById("result-score");
const resultCombo = document.getElementById("result-combo");
const resultPurifyRank = document.getElementById("result-purify-rank");
const resultHiddenStats = document.getElementById("result-hidden-stats");

const state = {
  notes: [],
  startedAt: 0,
  pausedAt: 0,
  pauseOffset: 0,
  score: 0,
  combo: 0,
  maxCombo: 0,
  life: 100,
  purify: 50,
  popularity: 0,
  darkPressure: 0,
  supportCharges: 1,
  supportUntil: 0,
  ended: false,
  paused: false,
  holdByLane: new Map(),
};

let audioCtx;
let beatTimer;

function msToClock(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

function getNow() {
  if (!state.startedAt) return 0;
  if (state.paused) return state.pausedAt - state.startedAt - state.pauseOffset;
  return performance.now() - state.startedAt - state.pauseOffset;
}

function windows() {
  return getNow() < state.supportUntil ? wideWindows : baseWindows;
}

function judgeDelta(delta) {
  const w = windows();
  const abs = Math.abs(delta);
  if (abs <= w.PERFECT) return "PERFECT";
  if (abs <= w.GREAT) return "GREAT";
  if (abs <= w.GOOD) return "GOOD";
  return "MISS";
}

function applyJudge(note, judge, wasDark) {
  if (judge === "MISS") {
    state.combo = 0;
    state.life = Math.max(0, state.life - 7);
  } else {
    state.combo += 1;
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    state.life = Math.min(100, state.life + (judge === "GOOD" ? 1 : 2));
    state.purify = Math.min(100, state.purify + (judge === "PERFECT" ? 1.2 : 0.8));
    state.popularity += judge === "PERFECT" ? 2 : 1;
  }

  state.score += SCORE_TABLE[judge];

  if (wasDark) {
    state.score += 250;
    state.purify = Math.max(0, state.purify - 6);
    state.darkPressure += 6;
  }

  if (note.type === "hold" && judge !== "MISS") {
    state.score += 300;
  }

  lifeMeter.value = state.life;
  purifyMeter.value = state.purify;
  comboDisplay.textContent = `COMBO ${state.combo}`;
  scoreDisplay.textContent = `SCORE ${Math.floor(state.score)}`;
}

function laneFromX(clientX) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  return Math.max(0, Math.min(LANE_COUNT - 1, Math.floor((x / rect.width) * LANE_COUNT)));
}

function markMisses(now) {
  const lateWindow = windows().GOOD;
  for (const note of state.notes) {
    if (note.hit || note.missed) continue;
    if (note.type === "tap" && now - note.time > lateWindow) {
      note.missed = true;
      applyJudge(note, "MISS", false);
    }
    if (note.type === "hold" && !note.holding && now - note.time > lateWindow) {
      note.missed = true;
      applyJudge(note, "MISS", false);
    }
    if (note.type === "hold" && note.holding && now > note.time + note.duration + 260) {
      note.missed = true;
      state.holdByLane.delete(note.lane);
      applyJudge(note, "MISS", false);
    }
  }
}

function handlePress(clientX) {
  const now = getNow();
  const lane = laneFromX(clientX);
  const candidate = state.notes.find((n) => !n.hit && !n.missed && n.lane === lane);
  if (!candidate) return;

  const delta = now - candidate.time;
  const judge = judgeDelta(delta);
  if (judge === "MISS") return;

  const supportOn = now < state.supportUntil;
  const darkApplied = candidate.dark && !supportOn;

  if (candidate.type === "tap") {
    candidate.hit = true;
    applyJudge(candidate, judge, darkApplied);
    return;
  }

  candidate.holding = true;
  candidate.holdStartJudge = judge;
  state.holdByLane.set(lane, candidate);
}

function handleRelease(clientX) {
  const now = getNow();
  const lane = laneFromX(clientX);
  const hold = state.holdByLane.get(lane);
  if (!hold) return;

  const endDelta = now - (hold.time + hold.duration);
  const judge = judgeDelta(endDelta);
  const supportOn = now < state.supportUntil;
  const darkApplied = hold.dark && !supportOn;

  hold.hit = judge !== "MISS";
  hold.missed = judge === "MISS";
  state.holdByLane.delete(lane);

  if (hold.holdStartJudge === "GOOD" && judge === "PERFECT") {
    applyJudge(hold, "GREAT", darkApplied);
    return;
  }
  applyJudge(hold, judge, darkApplied);
}

function draw(now) {
  const w = canvas.width;
  const h = canvas.height;
  const laneW = w / LANE_COUNT;
  const judgeY = h * 0.86;

  ctx.clearRect(0, 0, w, h);

  for (let i = 0; i < LANE_COUNT; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? "#152047" : "#1b2b5a";
    ctx.fillRect(i * laneW, 0, laneW, h);
    ctx.strokeStyle = "rgba(212,204,171,0.2)";
    ctx.strokeRect(i * laneW, 0, laneW, h);
  }

  ctx.fillStyle = "#f3d77a";
  ctx.fillRect(0, judgeY, w, 5);

  for (const note of state.notes) {
    if (note.hit || note.missed) continue;
    const y = judgeY - ((note.time - now) / APPROACH_MS) * judgeY;
    if (y < -100 || y > h + 80) continue;

    const x = note.lane * laneW + 8;
    const supportOn = now < state.supportUntil;
    const isDark = note.dark && !supportOn;

    if (note.type === "tap") {
      ctx.fillStyle = isDark ? "#0d0b12" : "#9be4ff";
      ctx.strokeStyle = isDark ? "#b79a4f" : "#ffffff";
      ctx.lineWidth = 3;
      ctx.fillRect(x, y - 24, laneW - 16, 22);
      ctx.strokeRect(x, y - 24, laneW - 16, 22);
      continue;
    }

    const endY = judgeY - ((note.time + note.duration - now) / APPROACH_MS) * judgeY;
    const bodyTop = Math.min(y, endY);
    const bodyBottom = Math.max(y, endY);
    ctx.fillStyle = isDark ? "rgba(18,15,24,0.9)" : "rgba(143,227,255,0.45)";
    ctx.fillRect(x + 5, bodyTop - 8, laneW - 26, bodyBottom - bodyTop + 18);
    ctx.fillStyle = isDark ? "#0f0b17" : "#8ce1ff";
    ctx.strokeStyle = isDark ? "#b79a4f" : "#ffffff";
    ctx.fillRect(x, y - 20, laneW - 16, 18);
    ctx.strokeRect(x, y - 20, laneW - 16, 18);
  }

  if (state.life === 0) {
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(0, 0, w, h);
  }
}

function updateSupportUI() {
  const now = getNow();
  if (now < state.supportUntil) {
    const remain = Math.max(0, state.supportUntil - now);
    const ratio = remain / SUPPORT_MS;
    supportBtn.classList.add("active");
    supportRing.style.background = `conic-gradient(#fff7d9 ${ratio * 360}deg, rgba(0,0,0,0.12) 0deg)`;
  } else {
    supportBtn.classList.remove("active");
  }
  supportCount.textContent = `×${state.supportCharges}`;
}

function tick() {
  if (state.ended) return;
  const now = getNow();

  markMisses(now);
  draw(now);
  updateSupportUI();
  timeDisplay.textContent = `${msToClock(now)} / ${msToClock(SONG_MS)}`;

  if (now > SONG_MS + 1200) {
    finishGame();
    return;
  }

  requestAnimationFrame(tick);
}

function startMetronome() {
  audioCtx = new AudioContext();
  beatTimer = setInterval(() => {
    const now = getNow();
    if (state.paused || now > SONG_MS) return;
    const beatMs = 60000 / 120;
    if (Math.abs(now % beatMs) < 28) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.value = 540;
      gain.gain.value = 0.028;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.04);
    }
  }, 20);
}

function finishGame() {
  state.ended = true;
  clearInterval(beatTimer);
  if (audioCtx) audioCtx.close();

  const rank = state.purify >= 70 ? "S" : state.purify >= 40 ? "A" : "B";

  resultScore.textContent = `スコア: ${Math.floor(state.score)}`;
  resultCombo.textContent = `最大コンボ: ${state.maxCombo}`;
  resultPurifyRank.textContent = `浄化度評価: ${rank} (ゲージ ${Math.floor(state.purify)})`;
  resultHiddenStats.textContent = `裏パラメータ | 人気: ${state.popularity} / 闇圧: ${state.darkPressure}`;
  resultModal.classList.remove("hidden");
}

function activateSupport() {
  const now = getNow();
  if (state.supportCharges < 1 || now >= SONG_MS) return;
  state.supportCharges -= 1;
  state.supportUntil = now + SUPPORT_MS;
  document.body.classList.add("flash");
  setTimeout(() => document.body.classList.remove("flash"), 320);
}

function resetState(notes) {
  state.notes = notes.map((n) => ({ ...n, hit: false, missed: false, holding: false }));
  state.startedAt = performance.now();
  state.pausedAt = 0;
  state.pauseOffset = 0;
  state.score = 0;
  state.combo = 0;
  state.maxCombo = 0;
  state.life = 100;
  state.purify = 50;
  state.popularity = 0;
  state.darkPressure = 0;
  state.supportCharges = 1;
  state.supportUntil = 0;
  state.ended = false;
  state.paused = false;
  state.holdByLane = new Map();

  lifeMeter.value = 100;
  purifyMeter.value = 50;
  comboDisplay.textContent = "COMBO 0";
  scoreDisplay.textContent = "SCORE 0";
  pauseBtn.textContent = "一時停止";
  resultModal.classList.add("hidden");
}

async function init() {
  const chart = await fetch("./charts/moon_reflection_light.json").then((r) => r.json());
  resetState(chart.notes);
  startMetronome();
  requestAnimationFrame(tick);
}

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  handlePress(e.clientX);
});
canvas.addEventListener("pointerup", (e) => handleRelease(e.clientX));
canvas.addEventListener("pointercancel", (e) => handleRelease(e.clientX));

supportBtn.addEventListener("click", activateSupport);

pauseBtn.addEventListener("click", () => {
  if (state.ended) return;
  if (!state.paused) {
    state.paused = true;
    state.pausedAt = performance.now();
    pauseBtn.textContent = "再開";
    if (audioCtx) audioCtx.suspend();
    return;
  }
  state.paused = false;
  state.pauseOffset += performance.now() - state.pausedAt;
  pauseBtn.textContent = "一時停止";
  if (audioCtx) audioCtx.resume();
  requestAnimationFrame(tick);
});

retryBtn.addEventListener("click", init);

init();
