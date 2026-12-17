// ===========================================
// live.js — Link ao vivo
// Quem cria o jogo tem dois links para mandar:
//   ?ver=CODIGO              só assiste
//   ?editar=CODIGO#k=CHAVE   também edita (fila, gols, tempo, regras),
//                            mas não volta nem resorteia os times
// Todos os celulares que editam mandam o jogo inteiro e buscam o que os
// outros mudaram a cada poucos segundos. Vale a última mudança gravada.
// ===========================================

const LIVE_API = 'https://fut-ao-vivo.roquedev.workers.dev';

let liveSession = null;    // { codigo, chave } de quem organiza ou edita
let liveRole = null;       // 'owner' | 'editor' | 'viewer'
let livePushTimer = null;
let liveLastPush = 0;
let liveDirty = false;     // há mudança deste celular que ainda não foi enviada
let liveInFlight = false;
let liveLastSeen = 0;      // hora (do servidor) da última versão aplicada
let liveSyncTimer = null;
let applyingRemote = false;
let liveClosed = false;
let clockOffset = 0;       // hora do servidor menos a hora deste celular (quando o servidor informa)
let clockBestRtt = Infinity;
const LIVE_MIN_GAP = 1500; // no máximo um envio a cada 1,5 segundo
const LIVE_POLL = 4000;    // busca mudanças a cada 4 segundos
const LIVE_LOG_MAX = 300;  // jogos enviados no histórico ao vivo

function liveAvailable() { return !!LIVE_API; }
function liveViewerCode() {
  const c = new URLSearchParams(location.search).get('ver');
  return c ? c.trim().toUpperCase() : null;
}
function liveEditorCode() { return typeof EDIT_CODE !== 'undefined' ? EDIT_CODE : null; }
function liveBase() { return `${location.origin}${location.pathname}`; }
function liveLink(codigo) { return `${liveBase()}?ver=${codigo}`; }
function liveEditLink(codigo, chave) { return `${liveBase()}?editar=${codigo}#k=${chave}`; }

function liveClientId() {
  const k = 'futAparelho_' + (liveRole || 'x');
  let id = store.getItem(k);
  if (!id) { id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); store.setItem(k, id); }
  return id;
}
function liveSeenKey() { return `futVisto_${liveRole}_${liveSession ? liveSession.codigo : ''}`; }
function liveSaveSeen() { if (liveSession) store.setItem(liveSeenKey(), String(liveLastSeen)); }

// Hora do servidor, quando ele informa (campo "agora"). Sem isso, vale a hora do celular.
function noteServerClock(agora, t0, t1) {
  if (!agora) return;
  const rtt = t1 - t0;
  if (rtt > clockBestRtt * 1.5 + 50) return;
  clockBestRtt = Math.min(clockBestRtt, rtt);
  clockOffset = agora - (t0 + t1) / 2;
}
const toServerTime = t => (t ? Math.round(t + clockOffset) : t);
const toLocalTime = t => (t ? Math.round(t - clockOffset) : t);

// --- Quem organiza ---

function loadLiveSession() {
  try { liveSession = JSON.parse(store.getItem('futAoVivo') || 'null'); } catch (e) { liveSession = null; }
  if (liveSession) {
    liveRole = 'owner';
    liveLastSeen = +store.getItem(liveSeenKey()) || 0;
    startLiveSync();
  }
}

async function startLiveShare() {
  if (!liveAvailable()) { uiAlert('O link ao vivo ainda não está ligado nesta versão.'); return; }
  const btn = document.getElementById('btnCreateLive');
  if (btn) { btn.disabled = true; btn.textContent = 'Criando o link…'; }
  try {
    const res = await fetch(`${LIVE_API}/jogos`, { method: 'POST' });
    if (!res.ok) throw new Error(res.status);
    liveSession = await res.json();
    liveRole = 'owner';
    liveLastSeen = 0;
    store.setItem('futAoVivo', JSON.stringify(liveSession));
    renderLiveShare();
    renderShareSheet();
    liveDirty = true;
    await livePushNow();
    startLiveSync();
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = 'Criar link do jogo'; }
    uiAlert('Não consegui criar o link agora. Confira a internet e tente de novo.');
  }
}

async function stopLiveShare() {
  if (!await uiConfirm('Parar de compartilhar? Quem estiver vendo ou editando pelo link deixa de receber as atualizações e não consegue mais mexer. Se quiser compartilhar de novo, links novos são criados.', { okText: 'Parar', danger: true })) return;
  liveClosed = true;
  await livePushNow(true);   // avisa quem está vendo e editando que acabou
  liveClosed = false;
  stopLiveSync();
  liveSession = null;
  store.removeItem('futAoVivo');
  renderLiveShare();
  renderShareSheet();
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    uiToast(okMsg);
  } catch (e) {
    await uiPrompt('Copie o link:', text);
  }
}
async function shareText(url, title, text, okMsg) {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); } catch (e) { /* cancelado */ }
  } else {
    copyText(url, okMsg);
  }
}

function copyLiveLink() { if (liveSession) copyText(liveLink(liveSession.codigo), 'Link copiado. É só colar no grupo.'); }
function sendLiveLink() { if (liveSession) shareText(liveLink(liveSession.codigo), 'Fut Shalom ao vivo', 'Acompanhe o racha ao vivo:', 'Link copiado. É só colar no grupo.'); }
function copyEditLink() { if (liveSession) copyText(liveEditLink(liveSession.codigo, liveSession.chave), 'Link de edição copiado. Mande só para quem vai ajudar.'); }
function sendEditLink() { if (liveSession) shareText(liveEditLink(liveSession.codigo, liveSession.chave), 'Fut Shalom: ajudar a marcar o jogo', 'Com este link você marca gols, mexe no tempo e na fila do racha:', 'Link de edição copiado. Mande só para quem vai ajudar.'); }

function openShareSheet() {
  renderShareSheet();
  document.getElementById('shareModal').classList.remove('hidden');
}
function closeShareSheet() {
  document.getElementById('shareModal').classList.add('hidden');
}

function renderShareSheet() {
  const body = document.getElementById('shareBody');
  if (!body) return;
  if (liveRole === 'editor' && liveSession) {
    body.innerHTML = `
      <p class="share-on"><span class="live-dot"></span>Você está editando o jogo <strong>${escapeHtml(liveSession.codigo)}</strong></p>
      <p>Pode marcar gols, mexer no tempo, colocar gente na fila e mudar as regras. Voltar e resortear os times só quem criou o jogo.</p>
      <h4 class="share-sub">Link para assistir</h4>
      <div class="share-link" aria-label="Link para assistir">${escapeHtml(liveLink(liveSession.codigo))}</div>
      <div class="btn-row">
        <button class="btn-primary" onclick="sendLiveLink()">Enviar link</button>
        <button class="btn-secondary" onclick="copyLiveLink()">Copiar</button>
      </div>`;
    return;
  }
  if (!liveSession) {
    body.innerHTML = `
      <p>Crie um link e mande no grupo. Quem abrir vê, ao vivo e sem precisar instalar nada:</p>
      <ul class="share-list">
        <li>as quadras com o tempo e o placar de cada uma</li>
        <li>a fila e quem entra no próximo jogo</li>
        <li>o histórico de todos os jogos e o ranking do dia</li>
      </ul>
      <p class="hint">Junto vem um segundo link, só para quem vai te ajudar a marcar gols, o tempo e a fila. Voltar e resortear os times continua só com você.</p>
      <button id="btnCreateLive" class="btn-primary btn-big" onclick="startLiveShare()">Criar link do jogo</button>`;
    return;
  }
  body.innerHTML = `
    <p class="share-on"><span class="live-dot"></span>Compartilhando ao vivo · código <strong>${escapeHtml(liveSession.codigo)}</strong></p>
    <h4 class="share-sub">Para assistir</h4>
    <p class="hint">Para o grupo todo. Quem abre só vê.</p>
    <div class="share-link" aria-label="Link para assistir">${escapeHtml(liveLink(liveSession.codigo))}</div>
    <div class="btn-row">
      <button class="btn-primary" onclick="sendLiveLink()">Enviar link</button>
      <button class="btn-secondary" onclick="copyLiveLink()">Copiar</button>
    </div>
    <h4 class="share-sub">Para editar</h4>
    <p class="hint">Só para quem vai te ajudar. Com ele a pessoa coloca gente na fila, marca gol, começa, pausa e reinicia o tempo e muda as regras. Voltar e resortear os times continua só com você.</p>
    <div class="share-link edit" aria-label="Link de edição">${escapeHtml(liveEditLink(liveSession.codigo, liveSession.chave))}</div>
    <div class="btn-row">
      <button class="btn-secondary" onclick="sendEditLink()">Enviar link de edição</button>
      <button class="btn-secondary" onclick="copyEditLink()">Copiar</button>
    </div>
    <p class="hint">Os links funcionam por 2 dias depois da última mudança.</p>
    <button class="btn-link btn-link-danger" onclick="stopLiveShare()">Parar de compartilhar</button>`;
}

// Faixa no topo da aba Jogos e rótulo do botão do cabeçalho
function renderLiveShare() {
  const label = document.getElementById('shareBtnLabel');
  const btn = label ? label.closest('.share-btn') : null;
  const editing = liveRole === 'editor' && liveSession;
  if (label) label.textContent = editing ? 'Editando' : liveSession ? 'Ao vivo' : 'Compartilhar';
  if (btn) btn.classList.toggle('on', !!liveSession);
  const box = document.getElementById('liveShare');
  if (!box) return;
  if (editing) {
    box.innerHTML = `<button class="share-strip on" onclick="openShareSheet()">
      <span class="live-dot"></span><span>Editando o jogo <strong>${escapeHtml(liveSession.codigo)}</strong> junto com quem criou</span><span class="share-strip-act">Ver link</span></button>`;
    return;
  }
  if (!liveSession) {
    box.innerHTML = `<button class="share-strip" onclick="openShareSheet()">
      <span class="live-dot off"></span><span><strong>Mostre o jogo para a galera.</strong> Crie um link e todo mundo acompanha pelo celular.</span><span class="next-go" aria-hidden="true">›</span></button>`;
    return;
  }
  box.innerHTML = `<button class="share-strip on" onclick="openShareSheet()">
    <span class="live-dot"></span><span>Ao vivo · código <strong>${escapeHtml(liveSession.codigo)}</strong></span><span class="share-strip-act">Enviar links</span></button>`;
}

function liveQueueGroups(queue, size, fixed) {
  const groups = [];
  for (let s = 0, g = 0; s < queue.length; s += size, g++) {
    const chunk = queue.slice(s, s + size);
    let label;
    if (chunk.length < size) label = `Esperando completar (${chunk.length}/${size})`;
    else {
      const name = fixed ? rosterNameFor(chunk) : null;
      label = name ? (g === 0 ? `Próximo · ${name}` : name) : (g === 0 ? 'Próximo time' : `${g + 1}º time da fila`);
    }
    groups.push({ label, players: chunk });
  }
  return groups;
}

// O jogo inteiro: o que quem assiste precisa ver e, em "full", o resto
// que quem edita precisa para continuar o racha do mesmo ponto.
function buildLiveSnapshot(logMax = LIVE_LOG_MAX) {
  return {
    v: 3,
    sentAt: toServerTime(Date.now()),
    by: liveClientId(),
    closed: liveClosed || undefined,
    fixed: isFixedMode(),
    gameTimeMinutes,
    playersPerTeam,
    goalsPerMatch,
    pointsWin,
    pointsDraw,
    stars: starPlayers,
    courts: courts.map(c => ({
      nameA: c.nameA, nameB: c.nameB,
      teamA: c.teamA || [], teamB: c.teamB || [],
      goalsA: c.goalsA, goalsB: c.goalsB,
      timerSeconds: c.timerSeconds, timerRunning: !!c.timerRunning,
      timerEndsAt: toServerTime(c.timerEndsAt || null),
      startedAt: toServerTime(c.startedAt || null),
      endedAt: toServerTime(c.endedAt || null),
      ended: !!c.ended
    })),
    queue: liveQueueGroups(playerQueue, playersPerTeam, isFixedMode()),
    log: gameLog.slice(-logMax),
    logOffset: Math.max(0, gameLog.length - logMax),
    full: {
      draftStarted,
      players,
      numCourts,
      playerQueue,
      inactivePlayers,
      teamMode,
      teamNames,
      fixedRosters
    }
  };
}

function liveBody() {
  let body = JSON.stringify({ estado: buildLiveSnapshot() });
  if (body.length > 95000) body = JSON.stringify({ estado: buildLiveSnapshot(80) });
  return body;
}

function livePushSoon() {
  if (!liveSession || !liveAvailable() || liveRole === 'viewer' || applyingRemote) return;
  liveDirty = true;
  const wait = Math.max(0, LIVE_MIN_GAP - (Date.now() - liveLastPush));
  clearTimeout(livePushTimer);
  livePushTimer = setTimeout(livePushNow, wait);
}

async function livePushNow(force) {
  if (!liveSession || !liveAvailable() || (!draftStarted && !force)) return;
  if (liveInFlight) { clearTimeout(livePushTimer); livePushTimer = setTimeout(livePushNow, 400); return; }
  clearTimeout(livePushTimer);
  liveLastPush = Date.now();
  liveInFlight = true;
  const sending = liveSession;
  liveDirty = false;
  try {
    const res = await fetch(`${LIVE_API}/jogos/${sending.codigo}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${sending.chave}` },
      body: liveBody()
    });
    if (res.status === 404 || res.status === 403) { liveLost(); return; }
    if (!res.ok) { liveDirty = true; return; }
    const data = await res.json().catch(() => ({}));
    if (data.atualizado) { liveLastSeen = Math.max(liveLastSeen, data.atualizado); liveSaveSeen(); }
  } catch (e) {
    liveDirty = true;   // sem internet: tenta de novo na próxima busca
  } finally {
    liveInFlight = false;
  }
}

function liveLost() {
  stopLiveSync();
  if (liveRole === 'editor') {
    liveSession = null;
    editorMessage('Este jogo não está mais disponível para editar. O link pode ter expirado ou quem criou parou de compartilhar.');
    return;
  }
  liveSession = null;
  store.removeItem('futAoVivo');
  renderLiveShare();
  uiToast('O link ao vivo expirou. Crie outro em Compartilhar.');
}

// Envia de novo sempre que o jogo muda (o relógio não precisa: vai a hora em que acaba)
const _saveStateSemAoVivo = saveState;
saveState = function () { _saveStateSemAoVivo.apply(this, arguments); livePushSoon(); };

// --- Buscar o que os outros mudaram (quem organiza e quem edita) ---

function startLiveSync() {
  stopLiveSync();
  liveSyncTimer = setInterval(liveSyncNow, LIVE_POLL);
}
function stopLiveSync() { clearInterval(liveSyncTimer); liveSyncTimer = null; }

function matchScreenActive() {
  const el = document.getElementById('screen-match');
  return !!el && el.classList.contains('active');
}

// Não troca o jogo por baixo de quem está no meio de uma ação
function liveBusy() {
  if (swapSource !== null || longPressTimer) return true;
  if (document.querySelector('.dialog-overlay')) return true;
  const cfg = document.getElementById('matchConfigSection');
  if (cfg && !cfg.classList.contains('hidden')) return true;
  return ['playerActionModal', 'resultConfirmModal'].some(id => {
    const m = document.getElementById(id);
    return m && !m.classList.contains('hidden');
  });
}

async function liveSyncNow() {
  if (!liveSession || !liveAvailable()) return;
  if (document.visibilityState === 'hidden') return;
  if (liveDirty && !liveInFlight && !livePushTimer) livePushSoon();
  const sending = liveSession;
  const t0 = Date.now();
  let data;
  try {
    const res = await fetch(`${LIVE_API}/jogos/${encodeURIComponent(sending.codigo)}`, { cache: 'no-store' });
    if (res.status === 404) { liveLost(); return; }
    data = await res.json();
  } catch (e) {
    liveSyncStatus(false);
    return;
  }
  liveSyncStatus(true);
  noteServerClock(data.agora, t0, Date.now());
  if (liveSession !== sending) return;
  const st = data.estado;
  const at = data.atualizado || 0;
  if (!st) { if (liveRole === 'editor' && !draftStarted) editorMessage('O jogo ainda não começou. Esta tela abre sozinha quando começar.'); return; }
  if (at <= liveLastSeen) return;
  if (st.by && st.by === liveClientId()) { liveLastSeen = at; liveSaveSeen(); return; }
  if (liveRole === 'editor' && st.closed) {
    liveLastSeen = at;
    stopLiveSync();
    liveSession = null;
    editorMessage('Quem criou o jogo parou de compartilhar. Não dá mais para editar por este link.');
    return;
  }
  if (liveDirty || liveInFlight || liveBusy()) return;           // tenta de novo na próxima busca
  if (liveRole === 'owner' && !matchScreenActive()) { liveLastSeen = at; liveSaveSeen(); return; }
  liveLastSeen = at;
  liveSaveSeen();
  applyRemoteState(st);
}

function liveSyncStatus(ok) {
  document.body.classList.toggle('sync-off', !ok);
}

function syncConfigLabels() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('playersPerTeam', playersPerTeam);
  set('gameTime', gameTimeMinutes);
  set('goalsPerMatch', goalsPerMatch === 0 ? '∞' : goalsPerMatch);
  set('numCourts', numCourts);
}

function applyRemoteState(raw) {
  const st = upgradeLiveState(raw);
  if (!st || !st.full) {
    if (liveRole === 'editor') editorMessage('Este jogo foi criado numa versão anterior do app. Peça para quem criou abrir o app de novo e mandar o link de edição.');
    return;
  }
  const f = st.full;
  applyingRemote = true;
  try {
    draftStarted = !!f.draftStarted;
    players = f.players || [];
    numCourts = f.numCourts || (st.courts || []).length || 1;
    playerQueue = f.playerQueue || [];
    inactivePlayers = f.inactivePlayers || [];
    teamMode = f.teamMode === 'fixo' ? 'fixo' : 'rotativo';
    teamNames = f.teamNames || [];
    fixedRosters = f.fixedRosters || [];
    playersPerTeam = st.playersPerTeam || playersPerTeam;
    gameTimeMinutes = st.gameTimeMinutes || gameTimeMinutes;
    goalsPerMatch = st.goalsPerMatch || 0;
    pointsWin = st.pointsWin != null ? st.pointsWin : 3;
    pointsDraw = st.pointsDraw != null ? st.pointsDraw : 1;
    starPlayers = st.stars || [];
    const off = st.logOffset || 0;
    gameLog = (off ? gameLog.slice(0, off) : []).concat(st.log || []);
    courts = (st.courts || []).map((c, i) => {
      const court = createCourt(i);
      court.nameA = c.nameA || 'Time A';
      court.nameB = c.nameB || 'Time B';
      court.teamA = c.teamA || [];
      court.teamB = c.teamB || [];
      court.goalsA = c.goalsA || 0;
      court.goalsB = c.goalsB || 0;
      court.timerSeconds = c.timerSeconds != null ? c.timerSeconds : gameTimeMinutes * 60;
      court.timerEndsAt = toLocalTime(c.timerEndsAt || null);
      court.timerRunning = !!(c.timerRunning && court.timerEndsAt);
      court.startedAt = toLocalTime(c.startedAt || null);
      court.endedAt = toLocalTime(c.endedAt || null);
      court.ended = !!c.ended;
      return court;
    });
    if (activeCourtIndex >= courts.length) activeCourtIndex = 0;
    syncConfigLabels();
    if (draftStarted && courts.length) {
      if (!matchScreenActive()) {
        showScreen('screen-match');
        renderMatchScreen();
        showMatchTab(currentMatchTab || 'game');
      } else {
        renderMatchScreen();
      }
      renderLiveShare();
      if (courts.some(c => c.timerRunning)) { ensureTicker(); keepScreenOn(); }
    } else if (liveRole === 'editor') {
      editorMessage('Quem criou o jogo está montando os times. Esta tela volta sozinha quando o jogo começar.');
    }
    saveState();   // só guarda neste celular (não reenvia)
  } finally {
    applyingRemote = false;
  }
  // Aviso aberto de um jogo que alguém já encerrou: sai da tela
  if (timeUpCourts.length) {
    timeUpCourts = timeUpCourts.filter(x => courts[x.ci] && courts[x.ci].ended);
    if (!timeUpCourts.length) dismissTimeUp(); else renderTimeUpOverlay();
  }
  // Tempo que acabou em outro celular: avisa aqui também
  courts.forEach((c, i) => {
    if (c.ended && c.endedAt && Date.now() - c.endedAt < 20000) announceTimeUp(i, c);
  });
}

// --- Quem edita pelo link ---

function liveEditorKey(codigo) {
  const m = (location.hash || '').match(/k=([a-z0-9]+)/i);
  if (m) { store.setItem('futChave_' + codigo, m[1]); return m[1]; }
  return store.getItem('futChave_' + codigo);
}

function editorMessage(text) {
  showScreen('screen-live');
  const code = document.getElementById('liveCode');
  if (code && liveEditorCode()) code.textContent = liveEditorCode();
  const box = document.getElementById('liveContent');
  if (box) box.innerHTML = `<div class="card live-empty">${escapeHtml(text)}</div>`;
}

function startEditor(codigo) {
  liveRole = 'editor';
  document.body.classList.add('editor');
  const chave = liveEditorKey(codigo);
  if (!chave) { editorMessage('Este link de edição está incompleto. Peça o link de novo para quem criou o jogo.'); return; }
  liveSession = { codigo, chave };
  liveLastSeen = +store.getItem(liveSeenKey()) || 0;
  if (draftStarted && courts.length && matchScreenActive()) renderLiveShare();
  else editorMessage('Abrindo o jogo para editar…');
  if (!liveAvailable()) { editorMessage('O link ao vivo ainda não está ligado nesta versão.'); return; }
  liveSyncNow();
  startLiveSync();
}

// --- Quem assiste ---

let liveViewState = null;
let liveViewRaw = '';
let liveTab = 'game';
let liveHistoryFilter = -1;
let liveRankingView = 'pessoas';
let liveClockTimer = null;

// Jogos enviados pela versão anterior do app
function upgradeLiveState(st) {
  if (!st || st.v >= 2) return st;
  st.courts = (st.courts || []).map(c => ({
    ...c,
    timerEndsAt: c.timerRunning ? st.sentAt + c.timerSeconds * 1000 : null,
    startedAt: c.timerRunning || c.timerSeconds < st.gameTimeMinutes * 60 ? st.sentAt : null,
    ended: c.timerSeconds <= 0
  }));
  st.log = [];
  st.pointsWin = 3; st.pointsDraw = 1;
  return st;
}

// Converte as horas do jogo para o relógio deste celular
function localizeViewState(st) {
  if (!st) return st;
  const out = { ...st };
  out.courts = (st.courts || []).map(c => ({
    ...c,
    serverEndsAt: c.timerEndsAt || null,
    serverEndedAt: c.endedAt || null,
    timerEndsAt: toLocalTime(c.timerEndsAt || null),
    startedAt: toLocalTime(c.startedAt || null),
    endedAt: toLocalTime(c.endedAt || null)
  }));
  return out;
}

function showLiveTab(tab) {
  liveTab = tab;
  document.querySelectorAll('#screen-live .match-tab').forEach(t => {
    const on = t.dataset.tab === tab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  renderLiveView();
  window.scrollTo(0, 0);
}

function liveFilterHistory(ci) { liveHistoryFilter = ci; renderLiveView(); }
function liveSetRanking(v) { liveRankingView = v; renderLiveView(); }

function renderLiveView() {
  const box = document.getElementById('liveContent');
  const st = liveViewState;
  if (st && st.closed) {
    box.innerHTML = '<div class="card live-empty">Quem criou o jogo parou de compartilhar.</div>';
    return;
  }
  if (!st || !st.courts || !st.courts.length) {
    box.innerHTML = '<div class="card live-empty">O jogo ainda não começou. Esta tela se atualiza sozinha.</div>';
    return;
  }
  const log = st.log || [];
  const offset = st.logOffset || 0;
  if (liveTab === 'history') {
    box.innerHTML = `<section class="card"><h2 class="card-title">Histórico do dia</h2>
      ${historyChipsHtml(log, st.courts.length, liveHistoryFilter, 'liveFilterHistory')}
      <div class="history-list">${historyListHtml(log, { readOnly: true, filter: liveHistoryFilter, totalCourts: st.courts.length, offset })}</div></section>`;
    return;
  }
  if (liveTab === 'ranking') {
    const teams = st.fixed && liveRankingView === 'times';
    const rows = teams ? computeTeamRanking(log, st.pointsWin, st.pointsDraw) : computeRanking(log, st.pointsWin, st.pointsDraw);
    const toggle = st.fixed ? `<div class="chips"><button class="chip${!teams ? ' on' : ''}" onclick="liveSetRanking('pessoas')">Jogadores</button><button class="chip${teams ? ' on' : ''}" onclick="liveSetRanking('times')">Times</button></div>` : '';
    box.innerHTML = `<section class="card"><h2 class="card-title">Ranking do dia</h2>
      <p class="hint">Vitória vale ${st.pointsWin}, empate vale ${st.pointsDraw}, derrota vale 0.</p>
      ${toggle}${rankingTableHtml(rows, { teams, stars: st.stars })}</section>`;
    return;
  }
  const multi = st.courts.length > 1;
  let html = `<div class="courts-board${multi ? ' multi' : ''}">` + st.courts.map((c, i) =>
    `<article class="court-card st-${courtTimerState(c)}">${courtCardHtml(c, i, { readOnly: true, totalCourts: st.courts.length, gameNo: log.filter(m => m.court === i).length + 1 + (multi ? 0 : offset), stars: st.stars || [] })}</article>`).join('') + '</div>';
  const star = p => (st.stars || []).includes(p) ? '⭐ ' : '';
  if (st.queue && st.queue.length) {
    const total = st.queue.reduce((n, g) => n + g.players.length, 0);
    html += `<section class="card match-queue"><h3>Fila de espera <span class="count">${total}</span></h3>` +
      st.queue.map((g, i) => `<div class="queue-group${i === 0 ? ' is-next' : ''}"><div class="queue-group-label">${escapeHtml(g.label)}</div>${g.players.map(p => `<span class="player-swap">${star(p)}${escapeHtml(p)}</span>`).join('')}</div>`).join('') +
      '</section>';
  }
  const last = log[log.length - 1];
  if (last) {
    const res = last.result === 'draw' ? 'empate' : `${escapeHtml(last.result === 'A' ? last.teamA : last.teamB)} venceu`;
    html += `<p class="hint center">Último jogo${multi ? ` (Quadra ${last.court + 1})` : ''}: ${escapeHtml(last.teamA)} ${last.goalsA} × ${last.goalsB} ${escapeHtml(last.teamB)}, ${res}</p>`;
  }
  box.innerHTML = html;
}

// Relógios de quem assiste e o aviso de tempo esgotado
function liveTickClocks() {
  const st = liveViewState;
  if (!st || st.closed) return;
  const now = Date.now();
  let changed = false;
  (st.courts || []).forEach((c, i) => {
    const info = { ...c, total: st.courts.length, canFinish: false };
    if (c.timerRunning && c.timerEndsAt && c.timerEndsAt <= now) {
      // Acabou agora: mostra como encerrado sem esperar a próxima busca
      c.timerRunning = false;
      c.timerSeconds = 0;
      c.ended = true;
      c.endedAt = c.timerEndsAt;
      c.serverEndedAt = c.serverEndsAt;
      changed = true;
      if (now - c.endedAt < 20000) announceTimeUp(i, { ...info, endedAt: c.endedAt });
    } else if (c.ended && c.endedAt && now - c.endedAt < 20000) {
      announceTimeUp(i, info);
    }
    if (liveTab === 'game') {
      const el = document.getElementById('clock-' + i);
      if (el) el.textContent = fmtClock(courtSecondsLeft(c));
    }
  });
  if (changed && liveTab === 'game') renderLiveView();
}

function liveStatusText(ok, txt) {
  const el = document.getElementById('liveStatus');
  if (!el) return;
  el.textContent = txt || (ok ? 'Atualiza sozinho' : 'Sem conexão. Tentando de novo…');
  el.classList.toggle('error', !ok);
}

async function liveFetch(codigo) {
  if (document.visibilityState === 'hidden') return;
  const t0 = Date.now();
  try {
    const res = await fetch(`${LIVE_API}/jogos/${encodeURIComponent(codigo)}`, { cache: 'no-store' });
    if (res.status === 404) {
      liveViewState = null;
      document.getElementById('liveContent').innerHTML = '<div class="card live-empty">Não achei esse jogo. Pode ter acabado ou o link está errado.</div>';
      liveStatusText(true, 'Jogo não encontrado');
      return;
    }
    const data = await res.json();
    noteServerClock(data.agora, t0, Date.now());
    liveStatusText(true);
    const raw = JSON.stringify(data.estado || null);
    if (raw === liveViewRaw) return;
    liveViewRaw = raw;
    liveViewState = localizeViewState(upgradeLiveState(data.estado));
    renderLiveView();
    liveTickClocks();
  } catch (e) {
    liveStatusText(false);
  }
}

// Botão para ligar o som (o navegador só deixa tocar depois de um toque)
function enableViewerSound() {
  testWhistle();
  keepScreenOn();
  updateSoundButtons();
}

function startLiveViewer(codigo) {
  liveRole = 'viewer';
  document.body.classList.add('viewer');
  document.getElementById('liveCode').textContent = codigo;
  showScreen('screen-live');
  updateSoundButtons();
  if (!liveAvailable()) {
    document.getElementById('liveContent').innerHTML = '<div class="card live-empty">O link ao vivo ainda não está ligado nesta versão.</div>';
    return;
  }
  liveFetch(codigo);
  setInterval(() => liveFetch(codigo), LIVE_POLL);
  liveClockTimer = setInterval(liveTickClocks, 500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { liveFetch(codigo); if (soundReady) keepScreenOn(); }
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && liveSession && liveRole !== 'viewer') liveSyncNow();
});

document.addEventListener('DOMContentLoaded', () => {
  const ver = liveViewerCode();
  if (ver) { startLiveViewer(ver); return; }
  const editar = liveEditorCode();
  if (editar) { startEditor(editar); return; }
  loadLiveSession();
  renderLiveShare();
});
