// ===========================================
// live.js — Link ao vivo
// Três links, sem login:
//   ?ver=CODIGO              a galera: vê o jogo, entra na lista com o próprio
//                            nome, diz "sou eu" e avisa que pagou
//   ?editar=CODIGO#k=CHAVE   quem ajuda: mexe em tudo, menos sortear os times
//   ?dono=CODIGO#k=CHAVE     quem criou: abre o jogo em outro celular
// Quem edita manda o jogo inteiro e busca o que os outros mudaram a cada
// poucos segundos. Vale a última mudança gravada. O que chega pelo link de
// ver vira um pedido, aplicado uma vez só por quem organiza.
// ===========================================

const LIVE_API = 'https://fut-ao-vivo.roquedev.workers.dev';

let liveSession = null;    // { codigo, chave, chaveEdicao } de quem organiza ou edita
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
function liveOwnerLink(codigo, chave) { return `${liveBase()}?dono=${codigo}#k=${chave}`; }
function liveEditKey() { return liveSession ? (liveSession.chaveEdicao || liveSession.chave) : null; }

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
  const btns = ['btnCreateLive', 'btnCreateLiveList'].map(id => document.getElementById(id)).filter(Boolean);
  btns.forEach(b => { b.disabled = true; b.textContent = 'Criando o link…'; });
  try {
    const res = await fetch(`${LIVE_API}/jogos`, { method: 'POST' });
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    liveSession = { codigo: d.codigo, chave: d.chave, chaveEdicao: d.chaveEdicao || null };
    liveRole = 'owner';
    liveLastSeen = 0;
    pedidoSeq = 0;   // link novo: os pedidos começam do zero
    store.setItem('futAoVivo', JSON.stringify(liveSession));
    renderLiveShare();
    renderShareSheet();
    renderListExtras();
    liveDirty = true;
    await livePushNow();
    startLiveSync();
  } catch (e) {
    btns.forEach(b => { b.disabled = false; b.textContent = b.id === 'btnCreateLiveList' ? 'Criar link da lista' : 'Criar link do jogo'; });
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
  renderListExtras();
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
function sendLiveLink() { if (liveSession) shareText(liveLink(liveSession.codigo), 'Fut Shalom', 'Racha no Fut Shalom: coloque seu nome na lista e acompanhe o jogo ao vivo:', 'Link copiado. É só colar no grupo.'); }
function sendLiveLinkText() { return 'Racha no Fut Shalom: coloque seu nome na lista e acompanhe o jogo ao vivo:'; }
function copyEditLink() { if (liveSession) copyText(liveEditLink(liveSession.codigo, liveEditKey()), 'Link de edição copiado. Mande só para quem vai ajudar.'); }
function sendEditLink() { if (liveSession) shareText(liveEditLink(liveSession.codigo, liveEditKey()), 'Fut Shalom: ajudar a organizar', 'Com este link você ajuda a organizar o racha: lista, pagamento, gols, tempo e fila.', 'Link de edição copiado. Mande só para quem vai ajudar.'); }
function sendOwnerLink() { if (liveSession && liveRole === 'owner') shareText(liveOwnerLink(liveSession.codigo, liveSession.chave), 'Fut Shalom: meu link de dono', 'Meu link de dono do racha. Não mande para ninguém.', 'Link de dono copiado. Guarde com você.'); }

// Troca o link de edição: o antigo para de funcionar na hora
async function regenEditLink() {
  if (!liveSession || liveRole !== 'owner') return;
  if (!await uiConfirm('Trocar o link de edição? Quem está com o link antigo deixa de conseguir mexer no jogo. Depois é só mandar o link novo para quem vai continuar ajudando.', { okText: 'Trocar o link' })) return;
  try {
    const res = await fetch(`${LIVE_API}/jogos/${liveSession.codigo}/edicao`, { method: 'POST', headers: { 'Authorization': `Bearer ${liveSession.chave}` } });
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    liveSession.chaveEdicao = d.chaveEdicao;
    if (d.chave) liveSession.chave = d.chave;
    store.setItem('futAoVivo', JSON.stringify(liveSession));
    renderShareSheet();
    uiToast('Link de edição novo criado. O antigo parou de funcionar.');
  } catch (e) {
    uiAlert('Não consegui trocar o link agora. Confira a internet e tente de novo.');
  }
}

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
      <p class="share-on"><span class="live-dot"></span>Você está ajudando a organizar o jogo <strong>${escapeHtml(liveSession.codigo)}</strong></p>
      <p>Pode mexer na lista, no pagamento, nos gols, no tempo, na fila e nas regras. Sortear os times só quem criou o jogo.</p>
      <h4 class="share-sub">Link para a galera</h4>
      <div class="share-link" aria-label="Link para a galera">${escapeHtml(liveLink(liveSession.codigo))}</div>
      <div class="btn-row">
        <button class="btn-primary" onclick="sendLiveLink()">Enviar link</button>
        <button class="btn-secondary" onclick="copyLiveLink()">Copiar</button>
      </div>`;
    return;
  }
  if (!liveSession) {
    body.innerHTML = `
      <p>Crie um link e mande no grupo. Quem abrir, sem instalar nada:</p>
      <ul class="share-list">
        <li>coloca o próprio nome na lista e avisa que pagou</li>
        <li>vê as quadras com o tempo e o placar</li>
        <li>vê quando é a vez dele e quem entra no próximo jogo</li>
      </ul>
      <p class="hint">Junto vem um link só para quem vai te ajudar a organizar. Sortear os times continua só com você.</p>
      <button id="btnCreateLive" class="btn-primary btn-big" onclick="startLiveShare()">Criar link do jogo</button>`;
    return;
  }
  body.innerHTML = `
    <p class="share-on"><span class="live-dot"></span>Compartilhando · código <strong>${escapeHtml(liveSession.codigo)}</strong></p>
    <h4 class="share-sub">Para a galera</h4>
    <p class="hint">Quem abre vê o jogo, entra na lista com o próprio nome e avisa que pagou. Você confirma o pagamento.</p>
    <div class="share-link" aria-label="Link para a galera">${escapeHtml(liveLink(liveSession.codigo))}</div>
    <div class="btn-row">
      <button class="btn-primary" onclick="sendLiveLink()">Enviar link</button>
      <button class="btn-secondary" onclick="copyLiveLink()">Copiar</button>
    </div>
    <h4 class="share-sub">Para quem ajuda a organizar</h4>
    <p class="hint">Com ele a pessoa mexe na lista, no pagamento, nos gols, no tempo e na fila, em vários celulares ao mesmo tempo. Sortear os times continua só com você.</p>
    <div class="share-link edit" aria-label="Link de edição">${escapeHtml(liveEditLink(liveSession.codigo, liveEditKey()))}</div>
    <div class="btn-row">
      <button class="btn-secondary" onclick="sendEditLink()">Enviar link de edição</button>
      <button class="btn-secondary" onclick="copyEditLink()">Copiar</button>
    </div>
    <button class="btn-link" onclick="regenEditLink()">Trocar o link de edição (o antigo para de funcionar)</button>
    <h4 class="share-sub">Seu link de dono</h4>
    <p class="hint">Abre o jogo como dono em outro celular, se este acabar a bateria. Mande para você mesmo no WhatsApp e não passe para ninguém.</p>
    <button class="btn-secondary" onclick="sendOwnerLink()">Mandar para mim</button>
    <p class="hint">Os links funcionam por 2 dias depois da última mudança.</p>
    <button class="btn-link btn-link-danger" onclick="stopLiveShare()">Parar de compartilhar</button>`;
}

// Faixa no topo da aba Jogos e rótulo do botão do cabeçalho
function renderLiveShare() {
  const editing = liveRole === 'editor' && liveSession;
  document.querySelectorAll('#shareBtnLabel, .share-label').forEach(label => {
    label.textContent = editing ? 'Editando' : liveSession ? 'Ao vivo' : 'Compartilhar';
    const btn = label.closest('.share-btn');
    if (btn) btn.classList.toggle('on', !!liveSession);
  });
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
    v: 4,
    fase: liveFase(),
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
      fixedRosters,
      gameStarted,
      payOn,
      pricePerson,
      priceHour,
      payments,
      listOpen,
      linkActions: linkActions.slice(-60),
      pedidoSeq,
      arrived
    }
  };
}

function liveFase() { return !draftStarted ? 'montando' : gameStarted ? 'jogo' : 'sorteio'; }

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
  if (!liveSession || !liveAvailable() || liveRole === 'viewer') return;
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
    if (res.status === 403 && liveRole === 'editor') { editorKeyRevoked(); return; }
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
  renderListExtras();
  uiToast('O link ao vivo expirou. Crie outro em Compartilhar.');
}

// O dono trocou o link de edição: este celular não edita mais
function editorKeyRevoked() {
  stopLiveSync();
  const codigo = liveSession ? liveSession.codigo : liveEditorCode();
  liveSession = null;
  store.removeItem('futChave_' + codigo);
  editorMessage('Quem criou o jogo trocou o link de edição, então este link não mexe mais no jogo. Peça o link novo, ou acompanhe pelo link da galera.',
    { text: 'Acompanhar o jogo', href: liveLink(codigo) });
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
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && ae.type !== 'checkbox' && ae.value) return true;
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
    const res = await fetch(`${LIVE_API}/jogos/${encodeURIComponent(sending.codigo)}?desde=${pedidoSeq}`, { cache: 'no-store' });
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
  if (!st) {
    if (liveRole === 'editor' && matchScreenActiveOrLive()) editorMessage('Quem criou o jogo ainda está começando. Esta tela abre sozinha em seguida.');
    return;
  }
  const mine = st.by && st.by === liveClientId();
  if (at > liveLastSeen && mine) { liveLastSeen = at; liveSaveSeen(); }
  let atrasado = false;   // tem versão nova dos outros que ainda não deu para aplicar
  if (at > liveLastSeen) {
    if (liveRole === 'editor' && st.closed) {
      liveLastSeen = at;
      stopLiveSync();
      liveSession = null;
      editorMessage('Quem criou o jogo parou de compartilhar. Não dá mais para editar por este link.');
      return;
    }
    if (liveDirty || liveInFlight || liveBusy()) atrasado = true;   // tenta de novo na próxima busca
    else {
      liveLastSeen = at;
      liveSaveSeen();
      applyRemoteState(st);
    }
  }
  // Pedidos do link da galera. Quem criou aplica; quem edita só aplica os que esperam há um tempo.
  const espera = liveRole === 'owner' ? 0 : 15000;
  const novos = (data.pedidos || []).filter(p => p.seq > pedidoSeq && Date.now() - toLocalTime(p.at || 0) >= espera);
  if (novos.length && !atrasado && !liveBusy()) {
    if (applyPedidos(novos)) {
      saveState();
      refreshAfterPedidos();
    }
  }
}

function matchScreenActiveOrLive() {
  const live = document.getElementById('screen-live');
  return matchScreenActive() || (live && live.classList.contains('active'));
}

// Redesenha a tela aberta depois de algo que chegou pelo link
function refreshAfterPedidos() {
  const active = document.querySelector('.screen.active');
  const id = active ? active.id : '';
  if (id === 'screen-list') renderPlayerList();
  if (id === 'screen-teams') renderTeamsScreen();
  if (id === 'screen-match') renderMatchScreen();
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
  const faseAntes = liveFase();
  const telaAntes = (document.querySelector('.screen.active') || {}).id;
  applyingRemote = true;
  try {
    draftStarted = !!f.draftStarted;
    gameStarted = f.gameStarted != null ? !!f.gameStarted : (draftStarted && (st.courts || []).some(c => c.startedAt || c.goalsA || c.goalsB) || (st.log || []).length > 0);
    players = f.players || [];
    numCourts = f.numCourts || (st.courts || []).length || 1;
    playerQueue = f.playerQueue || [];
    inactivePlayers = f.inactivePlayers || [];
    teamMode = f.teamMode === 'fixo' ? 'fixo' : 'rotativo';
    teamNames = f.teamNames || [];
    fixedRosters = f.fixedRosters || [];
    if (f.payOn != null) payOn = f.payOn !== false;
    if (f.payments) payments = f.payments;
    if (f.pricePerson != null) pricePerson = f.pricePerson;
    if (f.priceHour != null) priceHour = f.priceHour;
    if (f.listOpen != null) listOpen = f.listOpen !== false;
    if (Array.isArray(f.linkActions)) linkActions = f.linkActions;
    if (Array.isArray(f.arrived)) arrived = f.arrived;
    if (f.pedidoSeq != null) pedidoSeq = Math.max(f.pedidoSeq, 0);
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
    syncSetupInputs();
    if (typeof renderTeamNameInputs === 'function') renderTeamNameInputs();

    // Muda de tela só quando a etapa do jogo muda (ou na primeira vez de quem edita)
    const fase = liveFase();
    const mudou = fase !== faseAntes || telaAntes === 'screen-live';
    if (fase === 'jogo' && courts.length) {
      if (mudou || telaAntes === 'screen-match') {
        if (telaAntes !== 'screen-match') { showScreen('screen-match'); renderMatchScreen(); showMatchTab(currentMatchTab || 'game'); }
        else renderMatchScreen();
      } else refreshCurrentScreen(telaAntes);
      if (courts.some(c => c.timerRunning)) { ensureTicker(); keepScreenOn(); }
    } else if (fase === 'sorteio' && courts.length) {
      if (mudou) { renderTeamsScreen(); showScreen('screen-teams'); }
      else refreshCurrentScreen(telaAntes);
    } else {
      if (mudou && telaAntes !== 'screen-setup' && telaAntes !== 'screen-list') { renderPlayerList(); showScreen('screen-list'); }
      else refreshCurrentScreen(telaAntes);
    }
    renderLiveShare();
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

function refreshCurrentScreen(id) {
  if (id === 'screen-list') renderPlayerList();
  else if (id === 'screen-teams') { if (courts.length) renderTeamsScreen(); renderTeamsActions(); }
  else if (id === 'screen-match') { if (courts.length) renderMatchScreen(); }
  renderSteppers();
}

// --- Quem edita pelo link ---

function liveEditorKey(codigo) {
  const m = (location.hash || '').match(/k=([a-z0-9]+)/i);
  if (m) { store.setItem('futChave_' + codigo, m[1]); return m[1]; }
  return store.getItem('futChave_' + codigo);
}

function editorMessage(text, link) {
  showScreen('screen-live');
  const code = document.getElementById('liveCode');
  if (code && liveEditorCode()) code.textContent = liveEditorCode();
  const box = document.getElementById('liveContent');
  if (box) box.innerHTML = `<div class="card live-empty"><p>${escapeHtml(text)}</p>${link ? `<a class="btn-primary" href="${escapeHtml(link.href)}">${escapeHtml(link.text)}</a>` : ''}</div>`;
}

function startEditor(codigo) {
  liveRole = 'editor';
  document.body.classList.add('editor');
  const chave = liveEditorKey(codigo);
  if (!chave) { editorMessage('Este link de edição está incompleto. Peça o link de novo para quem criou o jogo.'); return; }
  liveSession = { codigo, chave };
  liveLastSeen = +store.getItem(liveSeenKey()) || 0;
  if (!players.length && !draftStarted) { liveLastSeen = 0; editorMessage('Abrindo o jogo para editar…'); }
  else { renderLiveShare(); renderSteppers(); renderListExtras(); }
  if (!liveAvailable()) { editorMessage('O link ao vivo ainda não está ligado nesta versão.'); return; }
  liveSyncNow();
  startLiveSync();
}

// --- Quem criou, abrindo o jogo em outro celular pelo link de dono ---

async function startOwnerLink(codigo) {
  const m = (location.hash || '').match(/k=([a-z0-9]+)/i);
  const chave = m ? m[1] : null;
  const limpar = () => history.replaceState(null, '', liveBase());
  let atual = null;
  try { atual = JSON.parse(store.getItem('futAoVivo') || 'null'); } catch (e) { /* nada */ }
  if (!chave) { limpar(); loadLiveSession(); renderLiveShare(); uiAlert('Este link de dono está incompleto.'); return; }
  if (atual && atual.codigo === codigo && atual.chave === chave) { limpar(); loadLiveSession(); renderLiveShare(); return; }
  if ((players.length || draftStarted) && !await uiConfirm(`Abrir o jogo ${codigo} aqui como dono? O racha que está neste celular vai ser trocado pelo do link.`, { okText: 'Abrir o jogo' })) {
    limpar(); loadLiveSession(); renderLiveShare(); return;
  }
  try {
    const res = await fetch(`${LIVE_API}/jogos/${encodeURIComponent(codigo)}/chaves`, { method: 'POST', headers: { 'Authorization': `Bearer ${chave}` } });
    if (res.status === 403) { limpar(); loadLiveSession(); renderLiveShare(); uiAlert('Este link de dono não vale mais. Use o link mais novo que você guardou.'); return; }
    if (res.status === 404) { limpar(); loadLiveSession(); renderLiveShare(); uiAlert('Não achei esse jogo. O link pode ter expirado.'); return; }
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    liveSession = { codigo, chave, chaveEdicao: d.chaveEdicao || null };
    liveRole = 'owner';
    liveLastSeen = 0;
    store.setItem('futAoVivo', JSON.stringify(liveSession));
    limpar();
    const r = await fetch(`${LIVE_API}/jogos/${encodeURIComponent(codigo)}`, { cache: 'no-store' });
    const data = await r.json();
    if (data.estado) {
      liveLastSeen = data.atualizado || 0;
      liveSaveSeen();
      showScreen('screen-live');   // força ir para a etapa certa do jogo
      applyRemoteState(data.estado);
    }
    renderLiveShare();
    renderListExtras();
    startLiveSync();
    uiToast(`Pronto. Você é o dono do jogo ${codigo} neste celular.`);
  } catch (e) {
    limpar(); loadLiveSession(); renderLiveShare();
    uiAlert('Não consegui abrir o jogo agora. Confira a internet e abra o link de novo.');
  }
}

// --- Quem assiste ---

let liveViewState = null;
let liveViewRaw = '';
let liveViewPedidos = [];  // pedidos que o servidor já recebeu e ninguém aplicou ainda
let liveViewCode = null;
let liveTab = null;        // escolhida na primeira busca: Lista antes do sorteio, Jogos depois
let liveLastResend = 0;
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

// ---------- "Sou eu" e pedidos de quem tem o link da galera ----------

function souEuKey() { return 'futSouEu_' + liveViewCode; }
function getSouEu() { return liveViewCode ? store.getItem(souEuKey()) : null; }
function setSouEu(name) {
  if (name) store.setItem(souEuKey(), name); else store.removeItem(souEuKey());
  renderLiveView();
}
function pendKey() { return 'futPedidos_' + liveViewCode; }
function getPend() { try { return JSON.parse(store.getItem(pendKey()) || '[]'); } catch (e) { return []; } }
function setPend(list) { store.setItem(pendKey(), JSON.stringify(list)); }

function newPedidoId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

async function postPedido(p) {
  try {
    const res = await fetch(`${LIVE_API}/jogos/${encodeURIComponent(liveViewCode)}/pedidos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p)
    });
    return res.ok;
  } catch (e) { return false; }
}

async function sendPedido(tipo, nome) {
  const p = { id: newPedidoId(), tipo, nome, quem: getSouEu() || nome, at: toServerTime(Date.now()) };
  setPend(getPend().concat(p));
  renderLiveView();
  const ok = await postPedido(p);
  if (!ok) uiToast('Sem internet agora. Seu pedido vai assim que voltar.');
  liveFetch(liveViewCode);
}

// Tira o que já foi aplicado e reenvia o que se perdeu no caminho
function tidyPend(st) {
  const f = st && st.full;
  if (!f) return;
  const applied = new Set((f.linkActions || []).map(a => a.id));
  const onServer = new Set(liveViewPedidos.map(p => p.id));
  const now = Date.now();
  let pend = getPend().filter(p => !applied.has(p.id) && now - toLocalTime(p.at || now) < 48 * 3600 * 1000);
  setPend(pend);
  if (now - liveLastResend > 8000) {
    const lost = pend.filter(p => !onServer.has(p.id));
    if (lost.length) { liveLastResend = now; lost.forEach(postPedido); }
  }
}

// A lista como quem assiste deve ver: a do jogo mais os pedidos que ainda não foram aplicados
function effectiveList(st) {
  const f = st.full || {};
  const list = (f.players || []).map(n => ({ nome: n, pay: (f.payments || {})[n] || 'none', pend: false }));
  const applied = new Set((f.linkActions || []).map(a => a.id));
  const seen = new Set();
  const pend = liveViewPedidos.concat(getPend()).filter(p => {
    if (applied.has(p.id) || seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
  const find = n => list.find(x => normTeamName(x.nome) === normTeamName(n));
  pend.forEach(p => {
    const x = find(p.nome);
    if (p.tipo === 'entrar' && !x && f.listOpen !== false) list.push({ nome: p.nome, pay: 'none', pend: true });
    if (p.tipo === 'sair' && x) x.saindo = true;
    if (p.tipo === 'paguei' && x && x.pay !== 'pago' && x.pay !== 'cortesia') { x.pay = 'aconfirmar'; x.payPend = true; }
    if (p.tipo === 'cheguei' && x) x.arrPend = true;
  });
  return list;
}

function viewerWhere(st, name) {
  const f = st.full || {};
  for (let i = 0; i < (st.courts || []).length; i++) {
    const c = st.courts[i];
    if ((c.teamA || []).includes(name)) return { tipo: 'quadra', ci: i, time: c.nameA };
    if ((c.teamB || []).includes(name)) return { tipo: 'quadra', ci: i, time: c.nameB };
  }
  const q = f.playerQueue || [];
  const qi = q.indexOf(name);
  if (qi !== -1) return { tipo: 'fila', grupo: Math.floor(qi / (st.playersPerTeam || 6)) };
  if ((f.inactivePlayers || []).includes(name)) return { tipo: 'banco' };
  return null;
}

function meCardHtml(st) {
  const me = getSouEu();
  const f = st.full;
  if (!f) return '';
  const fase = st.fase || (f.draftStarted ? 'jogo' : 'montando');
  const list = effectiveList(st);
  if (!me) {
    if (!list.length) return '';
    return `<section class="card me-card quiet"><p>Toque no seu nome na <button class="btn-link inline" onclick="showLiveTab('lista')">lista</button> para ver quando é a sua vez${f.payOn !== false ? ' e avisar que pagou' : ''}.</p></section>`;
  }
  const meJs = escapeJs(me);
  const item = list.find(x => normTeamName(x.nome) === normTeamName(me));
  const lines = [];
  let actions = '';
  if (!item || item.saindo) {
    lines.push(item && item.saindo ? '<strong>Você pediu para sair da lista.</strong> Quem organiza recebe já.' : `<strong>${escapeHtml(me)} não está na lista.</strong>`);
    if (!item && f.listOpen !== false) actions += `<button class="btn-primary" onclick="sendPedido('entrar', '${meJs}')">Entrar na lista</button>`;
  } else if (item.pend) {
    lines.push('<strong>Seu nome foi enviado.</strong> Aparece na lista assim que o celular de quem organiza receber.');
  } else {
    const pos = list.indexOf(item) + 1;
    const w = fase !== 'montando' ? viewerWhere(st, item.nome) : null;
    const multi = (st.courts || []).length > 1;
    if (fase === 'montando') lines.push(`<strong>Você é o ${pos}º da lista.</strong> Os times ainda vão ser sorteados.`);
    else if (w && w.tipo === 'quadra') lines.push(`<strong>${fase === 'jogo' ? 'Você está jogando' : 'Você começa jogando'}${multi ? ` na Quadra ${w.ci + 1}` : ''}</strong>, no ${escapeHtml(w.time)}.`);
    else if (w && w.tipo === 'fila') lines.push(w.grupo === 0 ? '<strong>Você entra no próximo jogo.</strong>' : `<strong>Faltam ${w.grupo} time${w.grupo > 1 ? 's' : ''} antes do seu.</strong>`);
    else if (w && w.tipo === 'banco') lines.push('<strong>Você está no banco.</strong> Fale com quem organiza para voltar.');
    else lines.push(`<strong>Você está na lista</strong> (${pos}º).`);
    const here = (f.arrived || []).some(n => normTeamName(n) === normTeamName(item.nome));
    if (here) lines.push('Chegada marcada ✓');
    else if (item.arrPend) lines.push('Você avisou que chegou. Aparece assim que quem organiza receber.');
    else if (!(w && w.tipo === 'quadra')) { lines.push('Já está no local? Avise para entrar no sorteio e na fila.'); actions += `<button class="btn-primary" onclick="sendPedido('cheguei', '${meJs}')">Cheguei</button>`; }
    if (f.payOn !== false) {
      if (item.pay === 'pago') lines.push('Pagamento confirmado ✓');
      else if (item.pay === 'cortesia') lines.push('Você está como cortesia, não precisa pagar.');
      else if (item.pay === 'aconfirmar') lines.push('Você avisou que pagou. Falta quem organiza confirmar.');
      else { lines.push('Você ainda não avisou o pagamento.'); actions += `<button class="btn-primary" onclick="sendPedido('paguei', '${meJs}')">Já paguei</button>`; }
    }
    if (fase === 'montando' && f.listOpen !== false) actions += `<button class="btn-secondary" onclick="askLeaveList('${meJs}')">Sair da lista</button>`;
  }
  return `<section class="card me-card">
    <div class="me-head"><span class="me-name">${escapeHtml(me)}</span><button class="btn-link" onclick="notMe()">Não sou eu</button></div>
    ${lines.map(l => `<p>${l}</p>`).join('')}
    ${actions ? `<div class="btn-row">${actions}</div>` : ''}
  </section>`;
}

async function askLeaveList(name) {
  if (!await uiConfirm(`Tirar ${name} da lista?`, { okText: 'Sair da lista', danger: true })) return;
  sendPedido('sair', name);
}
function notMe() { setSouEu(null); showLiveTab('lista'); }

async function pickMe(name) {
  if (getSouEu() === name) return;
  if (!await uiConfirm(`Você é ${name}? Este celular vai mostrar quando é a sua vez.`, { okText: 'Sou eu' })) return;
  setSouEu(name);
}

async function joinList() {
  const input = document.getElementById('joinName');
  const name = (input ? input.value : '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!name) { if (input) input.focus(); return; }
  const st = liveViewState;
  const list = st ? effectiveList(st) : [];
  const x = list.find(i => normTeamName(i.nome) === normTeamName(name));
  if (x) {
    if (await uiConfirm(`${x.nome} já está na lista. É você?`, { okText: 'Sou eu' })) setSouEu(x.nome);
    return;
  }
  store.setItem(souEuKey(), name);
  await sendPedido('entrar', name);
}

function liveListHtml(st) {
  const f = st.full;
  if (!f) return '<div class="card live-empty">A lista aparece aqui quando quem organiza abrir o jogo.</div>';
  const fase = st.fase || (f.draftStarted ? 'jogo' : 'montando');
  const list = effectiveList(st);
  const me = getSouEu();
  const inList = me && list.some(x => normTeamName(x.nome) === normTeamName(me) && !x.saindo);
  let html = '';
  if (f.listOpen !== false && !inList) {
    html += `<section class="card join-card">
      <h2 class="card-title">${fase === 'montando' ? 'Vai jogar? Coloque seu nome' : 'Chegou agora? Entre na fila'}</h2>
      <div class="player-input">
        <input type="text" id="joinName" placeholder="Seu nome" maxlength="40" enterkeyhint="done" autocomplete="off" onkeydown="if(event.key==='Enter') joinList()">
        <button aria-label="Entrar na lista" onclick="joinList()">+</button>
      </div>
      ${fase !== 'montando' ? '<p class="hint">Os times já foram sorteados. Você entra no fim da fila.</p>' : ''}
    </section>`;
  } else if (f.listOpen === false && !inList) {
    html += '<p class="hint center">Quem organiza fechou a lista. Para entrar, fale com ele.</p>';
  }
  const payOnV = f.payOn !== false;
  const paid = list.filter(x => x.pay === 'pago').length;
  const payers = list.filter(x => x.pay !== 'cortesia').length;
  html += `<section class="card"><h2 class="card-title">Lista <span class="count">${list.length}</span></h2>
    ${payOnV && list.length ? `<p class="hint">${paid} de ${payers} já pagaram.</p>` : ''}
    <div class="plist">${list.map((x, i) => {
      const mine = me && normTeamName(me) === normTeamName(x.nome);
      const payTxt = { pago: 'pago ✓', aconfirmar: 'pagou, falta confirmar', cortesia: 'cortesia', none: '' }[x.pay] || '';
      const tag = x.pend ? '<span class="ptag">enviando…</span>' : x.saindo ? '<span class="ptag">saindo…</span>' : '';
      return `<div class="prow${mine ? ' is-me' : ''}">
        <span class="ppos">${i + 1}</span>
        <button class="pname" onclick="pickMe('${escapeJs(x.nome)}')"><span class="pname-text">${(st.stars || []).includes(x.nome) ? '⭐ ' : ''}${escapeHtml(x.nome)}</span>${mine ? '<span class="ptag me">você</span>' : ''}${tag}</button>
        ${payOnV && payTxt ? `<span class="pay-pill pay-${x.pay} static">${payTxt}</span>` : ''}
      </div>`;
    }).join('') || '<p class="hint">Ninguém na lista ainda.</p>'}</div>
    ${!me && list.length ? '<p class="hint">Toque no seu nome para este celular saber quem é você.</p>' : ''}
  </section>`;
  return html;
}

function liveFilterHistory(ci) { liveHistoryFilter = ci; renderLiveView(); }
function liveSetRanking(v) { liveRankingView = v; renderLiveView(); }

function renderLiveView() {
  const box = document.getElementById('liveContent');
  const meBox = document.getElementById('meCard');
  const st = liveViewState;
  if (st && st.closed) {
    if (meBox) meBox.innerHTML = '';
    box.innerHTML = '<div class="card live-empty">Quem criou o jogo parou de compartilhar.</div>';
    return;
  }
  if (!st) {
    if (meBox) meBox.innerHTML = '';
    box.innerHTML = '<div class="card live-empty">O jogo ainda não começou. Esta tela se atualiza sozinha.</div>';
    return;
  }
  if (meBox && liveRole === 'viewer') meBox.innerHTML = meCardHtml(st);
  if (liveTab === 'lista') { box.innerHTML = liveListHtml(st); return; }
  const fase = st.fase || 'jogo';
  if (!st.courts || !st.courts.length || fase === 'montando') {
    box.innerHTML = `<div class="card live-empty"><p>Os times ainda não foram sorteados.</p><button class="btn-secondary" onclick="showLiveTab('lista')">Ver a lista</button></div>`;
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
  const nextGroup = st.queue && st.queue[0];
  const nextNames = nextGroup ? nextGroup.players.map(escapeHtml).join(', ') : '';
  const me = getSouEu();
  let html = `<div class="courts-board${multi ? ' multi' : ''}">` + st.courts.map((c, i) => {
    const state = courtTimerState(c);
    const lastMin = state === 'running' && courtSecondsLeft(c) <= 60;
    const next = state === 'ended'
      ? `<div class="court-next"><strong>Acabou o tempo.</strong> ${nextGroup ? `Entra ${nextGroup.label.startsWith('Próximo · ') ? escapeHtml(nextGroup.label.slice(10)) : 'o próximo time'}: ${nextNames}` : 'Ninguém na fila: quem perder volta.'}</div>`
      : '';
    return `<article id="live-court-${i}" class="court-card ro st-${state}${lastMin ? ' last-min' : ''}">
      <span class="last-min-tag">Último minuto</span>
      ${courtCardHtml(c, i, { readOnly: true, totalCourts: st.courts.length, gameNo: log.filter(m => m.court === i).length + 1 + (multi ? 0 : offset), stars: st.stars || [], me })}
      ${next}</article>`;
  }).join('') + '</div>';
  const star = p => (st.stars || []).includes(p) ? '⭐ ' : '';
  if (st.queue && st.queue.length) {
    const total = st.queue.reduce((n, g) => n + g.players.length, 0);
    html += `<section class="card match-queue"><h3>Fila de espera <span class="count">${total}</span></h3>` +
      st.queue.map((g, i) => `<div class="queue-group${i === 0 ? ' is-next' : ''}"><div class="queue-group-label">${escapeHtml(g.label)}</div>${g.players.map(p => `<span class="player-swap${me === p ? ' is-me' : ''}">${star(p)}${escapeHtml(p)}</span>`).join('')}</div>`).join('') +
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
      const secs = courtSecondsLeft(c);
      if (el) el.textContent = fmtClock(secs);
      const card = document.getElementById('live-court-' + i);
      if (card) card.classList.toggle('last-min', !!c.timerRunning && secs <= 60);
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
    const desde = liveViewState && liveViewState.full ? (liveViewState.full.pedidoSeq || 0) : 0;
    const res = await fetch(`${LIVE_API}/jogos/${encodeURIComponent(codigo)}?desde=${desde}`, { cache: 'no-store' });
    if (res.status === 404) {
      liveViewState = null;
      document.getElementById('meCard').innerHTML = '';
      document.getElementById('liveContent').innerHTML = '<div class="card live-empty">Não achei esse jogo. Pode ter acabado ou o link está errado.</div>';
      liveStatusText(true, 'Jogo não encontrado');
      return;
    }
    const data = await res.json();
    noteServerClock(data.agora, t0, Date.now());
    liveStatusText(true);
    liveViewPedidos = data.pedidos || [];
    const raw = JSON.stringify([data.estado || null, liveViewPedidos.map(p => p.id), getPend().map(p => p.id)]);
    const firstTime = liveTab === null;
    if (raw === liveViewRaw && !firstTime) { tidyPend(liveViewState); return; }
    liveViewRaw = raw;
    const faseAntes = liveViewState ? liveViewState.fase : null;
    liveViewState = localizeViewState(upgradeLiveState(data.estado));
    if (liveViewState && !liveViewState.fase) liveViewState.fase = liveViewState.full && !liveViewState.full.draftStarted ? 'montando' : 'jogo';
    tidyPend(liveViewState);
    // Primeira vez: antes do sorteio abre na Lista. Quando o jogo começa, vai para Jogos.
    const fase = liveViewState ? liveViewState.fase : null;
    if (firstTime) { showLiveTab(fase === 'montando' ? 'lista' : 'game'); }
    else if (faseAntes === 'montando' && fase && fase !== 'montando' && liveTab === 'lista') { showLiveTab('game'); }
    else if (!isTypingJoin()) renderLiveView();
    liveTickClocks();
  } catch (e) {
    liveStatusText(false);
  }
}

// Não redesenha a lista por baixo de quem está digitando o nome
function isTypingJoin() {
  const el = document.getElementById('joinName');
  return !!el && document.activeElement === el && !!el.value;
}

// Botão para ligar o som (o navegador só deixa tocar depois de um toque)
function enableViewerSound() {
  testWhistle();
  keepScreenOn();
  updateSoundButtons();
}

function startLiveViewer(codigo) {
  liveRole = 'viewer';
  liveViewCode = codigo;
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
  const dono = new URLSearchParams(location.search).get('dono');
  if (dono) { startOwnerLink(dono.trim().toUpperCase()); return; }
  loadLiveSession();
  renderLiveShare();
  renderSteppers();
  renderListExtras();
});
