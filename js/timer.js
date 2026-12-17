// ===========================================
// timer.js — Um cronômetro por quadra, cada um no seu tempo
// ===========================================
// Enquanto corre, o tempo é guardado como "termina às" (timerEndsAt).
// Assim nenhum cronômetro atrasa quando o celular trava a tela,
// e cada quadra pode começar numa hora diferente.

let timerTicker = null;
let wakeLock = null;

function fmtClock(secs) {
  secs = Math.max(0, Math.ceil(secs));
  return `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
}

function courtSecondsLeft(c) {
  if (c.timerRunning && c.timerEndsAt) return Math.max(0, Math.ceil((c.timerEndsAt - Date.now()) / 1000));
  return Math.max(0, c.timerSeconds);
}

// 'idle' (não começou), 'running', 'paused', 'ended'
function courtTimerState(c) {
  if (c.timerRunning) return 'running';
  if (c.timerSeconds <= 0 || c.ended) return 'ended';
  if (c.startedAt) return 'paused';
  return 'idle';
}

function startCourtTimer(ci) {
  const c = courts[ci];
  if (!c || c.timerRunning) return;
  delete lastTimeUpAt[ci];
  if (c.timerSeconds <= 0) c.timerSeconds = gameTimeMinutes * 60;
  if (!c.startedAt) c.startedAt = Date.now();
  c.timerEndsAt = Date.now() + c.timerSeconds * 1000;
  c.timerRunning = true;
  c.ended = false;
  unlockAudio();
  ensureTicker();
  keepScreenOn();
  renderCourtCard(ci);
  saveState();
}

function pauseCourtTimer(ci) {
  const c = courts[ci];
  if (!c || !c.timerRunning) return;
  c.timerSeconds = courtSecondsLeft(c);
  c.timerRunning = false;
  c.timerEndsAt = null;
  renderCourtCard(ci);
  releaseScreenIfIdle();
  saveState();
}

function toggleCourtTimer(ci) {
  const c = courts[ci];
  if (!c) return;
  if (c.timerRunning) pauseCourtTimer(ci); else startCourtTimer(ci);
}

// Volta o relógio ao tempo cheio, sem mexer no placar
async function restartCourtTimer(ci) {
  const c = courts[ci];
  if (!c) return;
  if (c.startedAt && !await uiConfirm(`Voltar o relógio da Quadra ${ci + 1} para ${fmtClock(gameTimeMinutes * 60)}? O placar continua.`, { okText: 'Voltar o relógio' })) return;
  resetCourtClock(c);
  c.startedAt = null;
  renderCourtCard(ci);
  releaseScreenIfIdle();
  saveState();
}

function resetCourtClock(c) {
  c.timerRunning = false;
  c.timerEndsAt = null;
  c.timerSeconds = gameTimeMinutes * 60;
  c.ended = false;
  c.endedAt = null;
}

// Relógio e placar zerados para o próximo jogo da quadra
function resetCourtForNewMatch(c) {
  resetCourtClock(c);
  c.startedAt = null;
  c.goalsA = 0;
  c.goalsB = 0;
}

function ensureTicker() {
  if (timerTicker) return;
  timerTicker = setInterval(tickTimers, 250);
}

function tickTimers() {
  let anyRunning = false;
  courts.forEach((c, i) => {
    const el = document.getElementById('clock-' + i);
    const secs = courtSecondsLeft(c);
    if (el) {
      const txt = fmtClock(secs);
      if (el.textContent !== txt) el.textContent = txt;
    }
    if (c.timerRunning) {
      if (secs <= 0) {
        c.timerRunning = false;
        c.endedAt = c.timerEndsAt || Date.now();
        c.timerEndsAt = null;
        c.timerSeconds = 0;
        c.ended = true;
        renderCourtCard(i);
        saveState();
        announceTimeUp(i, c);
      } else {
        anyRunning = true;
      }
    }
  });
  if (!anyRunning) {
    clearInterval(timerTicker);
    timerTicker = null;
    releaseScreenIfIdle();
  }
}

// Ao reabrir o app, relógios que estavam correndo continuam de onde estão
function resumeTimersAfterLoad() {
  if (courts.some(c => c.timerRunning)) { ensureTicker(); keepScreenOn(); }
}

// Mantém a tela acesa enquanto algum relógio corre (quando o navegador deixa)
async function keepScreenOn() {
  try {
    if (!wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (e) { wakeLock = null; }
}
function releaseScreenIfIdle() {
  if (courts.some(c => c.timerRunning)) return;
  try { if (wakeLock) wakeLock.release(); } catch (e) { /* ignora */ }
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && courts.some(c => c.timerRunning)) { keepScreenOn(); tickTimers(); ensureTicker(); }
});

// --- Apito alto e aviso na tela quando o tempo acaba ---
// O apito é um som gravado na hora (um arquivo WAV) e tocado por um <audio>,
// que no celular sai mais alto que um som sintetizado. Se o navegador não
// deixar, cai para o Web Audio. O navegador só libera o som depois do
// primeiro toque na página, por isso há o botão "Ativar som do apito".

let audioCtx = null;
let whistleAudio = null;
let whistleSamples = null;
let whistleBuffer = null;
let soundReady = false;
let timeUpRepeat = null;
let timeUpTitleTimer = null;
let timeUpCourts = [];
const lastTimeUpAt = {};    // quadra -> hora do fim já avisado (evita avisar duas vezes)
const WHISTLE_RATE = 22050;

function buildWhistleSamples() {
  if (whistleSamples) return whistleSamples;
  const blasts = [[0, 0.75], [0.95, 0.75], [1.9, 1.5]]; // três apitos: curto, curto, longo
  const total = 3.6;
  const n = Math.floor(WHISTLE_RATE * total);
  const out = new Float32Array(n);
  let ph = 0;
  for (let k = 0; k < n; k++) {
    const t = k / WHISTLE_RATE;
    let env = 0;
    for (const [s, d] of blasts) {
      if (t >= s && t < s + d) {
        const a = Math.min(1, (t - s) / 0.015, (s + d - t) / 0.04);
        env = Math.max(env, a);
      }
    }
    const trill = Math.sin(2 * Math.PI * 32 * t);          // o "trinado" da bolinha do apito
    const f = 3000 + 220 * trill;
    ph += 2 * Math.PI * f / WHISTLE_RATE;
    const tone = Math.tanh(2.6 * Math.sin(ph)) + 0.25 * Math.sin(2 * ph + 0.4);
    out[k] = env * (0.82 + 0.18 * trill) * tone * 0.92;
  }
  whistleSamples = out;
  return out;
}

function whistleWavUrl() {
  const smp = buildWhistleSamples();
  const n = smp.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, WHISTLE_RATE, true); v.setUint32(28, WHISTLE_RATE * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, smp[i])) * 32767, true);
  try { return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })); } catch (e) { return null; }
}

function getWhistleAudio() {
  if (whistleAudio || typeof Audio === 'undefined') return whistleAudio;
  const url = whistleWavUrl();
  if (!url) return null;
  try {
    whistleAudio = new Audio(url);
    whistleAudio.preload = 'auto';
    whistleAudio.volume = 1;
  } catch (e) { whistleAudio = null; }
  return whistleAudio;
}

// Chamado em qualquer toque: libera o som para tocar depois sozinho
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { audioCtx = null; }
  const a = getWhistleAudio();
  if (a && !soundReady) {
    try {
      a.muted = true;
      const p = a.play();
      const done = () => { a.pause(); a.currentTime = 0; a.muted = false; soundReady = true; updateSoundButtons(); };
      if (p && p.then) p.then(done).catch(() => { a.muted = false; }); else done();
    } catch (e) { a.muted = false; }
  }
}
['pointerdown', 'touchend', 'keydown'].forEach(ev =>
  document.addEventListener(ev, () => { if (!soundReady) unlockAudio(); }, { passive: true }));

function playWhistleWebAudio() {
  if (!audioCtx) return;
  try {
    if (!whistleBuffer) {
      const smp = buildWhistleSamples();
      whistleBuffer = audioCtx.createBuffer(1, smp.length, WHISTLE_RATE);
      whistleBuffer.getChannelData(0).set(smp);
    }
    const src = audioCtx.createBufferSource();
    src.buffer = whistleBuffer;
    src.connect(audioCtx.destination);
    src.start();
  } catch (e) { /* sem som */ }
}

function playTimerEndAlert() {
  const a = getWhistleAudio();
  let played = false;
  if (a) {
    try {
      a.muted = false; a.volume = 1; a.currentTime = 0;
      const p = a.play();
      played = true;
      if (p && p.catch) p.catch(() => { unlockAudio(); playWhistleWebAudio(); });
    } catch (e) { played = false; }
  }
  if (!played) { unlockAudio(); playWhistleWebAudio(); }
  if ('vibrate' in navigator) { try { navigator.vibrate([600, 200, 600, 200, 1200]); } catch (e) { /* ignora */ } }
}

// Toca um apito curto para a pessoa ouvir que o som está ligado
function testWhistle() {
  unlockAudio();
  playTimerEndAlert();
  setTimeout(() => { if (whistleAudio && !timeUpCourts.length) { whistleAudio.pause(); whistleAudio.currentTime = 0; } }, 800);
}

function updateSoundButtons() {
  document.querySelectorAll('.sound-btn').forEach(b => {
    b.classList.toggle('on', soundReady);
    b.innerHTML = soundReady ? '🔊 Apito ligado' : '🔇 Ativar som do apito';
  });
}

// Aviso de tempo esgotado: tela piscando, apito alto e vibração.
// info: { court, nameA, nameB, goalsA, goalsB, total, canFinish }
function announceTimeUp(ci, info) {
  const now = Date.now();
  // Um aviso por fim de jogo: o mesmo fim pode chegar pelo relógio deste
  // celular e, segundos depois, pelo que outro celular gravou
  const endedAt = info.endedAt || now;
  if (lastTimeUpAt[ci] && Math.abs(endedAt - lastTimeUpAt[ci]) < 1500) return;
  lastTimeUpAt[ci] = endedAt;
  const total = info.total || courts.length || 1;
  timeUpCourts = timeUpCourts.filter(x => x.ci !== ci);
  timeUpCourts.push({ ci, at: now, total, nameA: info.nameA, nameB: info.nameB, goalsA: info.goalsA || 0, goalsB: info.goalsB || 0, canFinish: info.canFinish !== false && !document.body.classList.contains('viewer') });
  renderTimeUpOverlay();
  playTimerEndAlert();
  // Repete o apito enquanto ninguém fechar o aviso (no máximo 3 vezes)
  clearInterval(timeUpRepeat);
  let rounds = 1;
  timeUpRepeat = setInterval(() => {
    if (!timeUpCourts.length || rounds >= 3) { clearInterval(timeUpRepeat); timeUpRepeat = null; return; }
    rounds++;
    playTimerEndAlert();
  }, 6000);
  // Pisca o título da aba, para quem estiver em outra aba
  if (!timeUpTitleTimer) {
    const base = document.title;
    let flip = false;
    timeUpTitleTimer = setInterval(() => {
      flip = !flip;
      document.title = flip ? '⏰ TEMPO ESGOTADO' : base;
      if (!timeUpCourts.length) { clearInterval(timeUpTitleTimer); timeUpTitleTimer = null; document.title = base; }
    }, 900);
  }
}

function renderTimeUpOverlay() {
  let box = document.getElementById('timeUpOverlay');
  if (!timeUpCourts.length) { if (box) box.remove(); renderTimeUpBar(); return; }
  if (!box) {
    box = document.createElement('div');
    box.id = 'timeUpOverlay';
    box.className = 'timeup-overlay';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-live', 'assertive');
    document.body.appendChild(box);
  }
  // Uma linha por quadra, em ordem de quadra; a que acabou por último fica marcada
  const list = [...timeUpCourts].sort((a, b) => a.ci - b.ci);
  const newest = Math.max(...timeUpCourts.map(x => x.at));
  const many = list.length > 1;
  const rows = list.map(x => {
    const ago = Math.round((Date.now() - x.at) / 1000);
    const when = x.at === newest && ago < 5 ? 'acabou agora' : `acabou há ${ago < 60 ? ago + ' s' : Math.round(ago / 60) + ' min'}`;
    return `
    <div class="timeup-court${many && x.at === newest ? ' is-new' : ''}">
      <div class="timeup-where">${x.total > 1 ? `Quadra ${x.ci + 1} · ` : ''}${when}</div>
      <div class="timeup-score">${escapeHtml(x.nameA || 'Time A')} <strong>${x.goalsA} × ${x.goalsB}</strong> ${escapeHtml(x.nameB || 'Time B')}</div>
      ${x.canFinish ? `<button class="btn-primary btn-big" onclick="timeUpFinish(${x.ci})">Encerrar o jogo${x.total > 1 ? ` da Quadra ${x.ci + 1}` : ''}</button>` : ''}
    </div>`;
  }).join('');
  box.innerHTML = `<div class="timeup-card">
      <div class="timeup-icon" aria-hidden="true">⏰</div>
      <h2 class="timeup-title">TEMPO ESGOTADO</h2>
      ${many ? `<p class="timeup-sub">em ${list.length} quadras</p>` : ''}
      ${rows}
      <button class="btn-secondary btn-big" onclick="dismissTimeUp()">Ok, vi${many ? ' as duas' : ''}</button>
    </div>`;
  if (list.length > 2) box.querySelector('[onclick="dismissTimeUp()"]').textContent = 'Ok, vi todas';
  renderTimeUpBar();
}

// Faixa que fica na tela enquanto alguma quadra está com o tempo esgotado
// e ninguém encerrou o jogo. Assim nenhuma quadra fica esquecida depois do "Ok, vi".
function renderTimeUpBar() {
  let bar = document.getElementById('timeUpBar');
  const show = !document.body.classList.contains('viewer') && !timeUpCourts.length &&
    typeof matchScreenOn === 'function' && matchScreenOn();
  const ended = show ? courts.map((c, i) => i).filter(i => courtTimerState(courts[i]) === 'ended') : [];
  const needed = ended.length && (courts.length > 1 || (typeof currentMatchTab !== 'undefined' && currentMatchTab !== 'game'));
  if (!needed) { if (bar) bar.remove(); document.body.classList.remove('has-timeup-bar'); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'timeUpBar';
    bar.className = 'timeup-bar';
    document.body.appendChild(bar);
  }
  document.body.classList.add('has-timeup-bar');
  bar.innerHTML = ended.map(i => `<button class="timeup-bar-item" onclick="timeUpFinish(${i})">
      <span>⏰ ${courts.length > 1 ? `Quadra ${i + 1}: ` : ''}tempo esgotado</span><strong>Encerrar</strong></button>`).join('');
}
function matchScreenOn() {
  const el = document.getElementById('screen-match');
  return !!el && el.classList.contains('active');
}

function dismissTimeUp() {
  timeUpCourts = [];
  clearInterval(timeUpRepeat); timeUpRepeat = null;
  if (whistleAudio) { try { whistleAudio.pause(); whistleAudio.currentTime = 0; } catch (e) { /* ignora */ } }
  renderTimeUpOverlay();
}

function timeUpFinish(ci) {
  // Fecha o aviso para a janela de encerrar ficar visível; as outras quadras
  // com tempo esgotado continuam na faixa de baixo
  dismissTimeUp();
  if (typeof openFinishMatch !== 'function' || !courts[ci]) return;
  if (courtTimerState(courts[ci]) !== 'ended') { uiToast('Esse jogo já foi encerrado.'); return; }
  openFinishMatch(ci);
}

// Relógios parados voltam ao tempo cheio (quando muda o tempo de jogo)
function resetTimerState() { courts.forEach(c => { if (!c.timerRunning && !c.startedAt) resetCourtClock(c); }); }
