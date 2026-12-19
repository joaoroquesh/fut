// ===========================================
// match.js — Tela do jogo: quadras lado a lado, fila, histórico
// ===========================================

let currentMatchTab = 'game';
let courtPlayersOpen = {};   // quadra -> lista de jogadores aberta?
let historyFilter = -1;      // -1 = todas as quadras


// --- Navegação ---

function startMatch() {
  courts.forEach(c => resetCourtForNewMatch(c));
  activeCourtIndex = 0;
  swapSource = null;
  courtPlayersOpen = {};
  gameStarted = true;
  renderMatchScreen();
  showScreen('screen-match');
  showMatchTab('game');
  saveState();
}

async function goBack() {
  if (courts.some(c => c.timerRunning) &&
      !await uiConfirm('Voltar para os times sorteados? Os relógios que estão correndo vão pausar.', { okText: 'Voltar' })) return;
  courts.forEach((c, i) => { if (c.timerRunning) pauseCourtTimer(i); });
  swapSource = null;
  showScreen('screen-teams');
  renderTeamsScreen();
  saveState();
}

function goBackToSetup() {
  draftStarted = false;
  gameStarted = false;
  saveState();
  showScreen('screen-setup');
}

// --- Abas da tela do jogo ---

function showMatchTab(tab) {
  currentMatchTab = tab;
  if (tab === 'pay' && !payOn) tab = 'game';
  currentMatchTab = tab;
  const views = { game: 'matchGameView', queue: 'matchQueueView', pay: 'matchPayView', history: 'matchHistoryView', ranking: 'matchRankingView' };
  Object.entries(views).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', k !== tab);
  });
  document.querySelectorAll('#screen-match .match-tab').forEach(t => {
    const on = t.dataset.tab === tab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (tab === 'history') renderHistory();
  if (tab === 'ranking') renderRanking();
  if (tab === 'queue') { renderQueueDisplay(); renderInactiveSection(); }
  if (tab === 'pay' && typeof renderPayCard === 'function') renderPayCard();
  renderTimeUpBar();
  window.scrollTo(0, 0);
}

function renderTabBadges() {
  const q = document.getElementById('tabBadgeQueue');
  if (q) q.textContent = playerQueue.length ? playerQueue.length : '';
  const h = document.getElementById('tabBadgeHistory');
  if (h) h.textContent = gameLog.length ? gameLog.length : '';
}

// --- Quadras ---

function courtGameNumber(ci) {
  return gameLog.filter(m => m.court === ci).length + 1;
}

function playersOpen(ci) {
  if (courtPlayersOpen[ci] !== undefined) return courtPlayersOpen[ci];
  return courts.length === 1;
}

function toggleCourtPlayers(ci) {
  courtPlayersOpen[ci] = !playersOpen(ci);
  renderCourtCard(ci);
}

// HTML de um cartão de quadra. readOnly = tela de quem só assiste.
function courtCardHtml(c, ci, opts = {}) {
  const ro = !!opts.readOnly;
  const total = opts.totalCourts || 1;
  const st = opts.state || courtTimerState(c);
  const secs = opts.secondsLeft != null ? opts.secondsLeft : courtSecondsLeft(c);
  const gameNo = opts.gameNo || 1;
  const stars = opts.stars || starPlayers;
  const statusText = { idle: 'Pronto para começar', running: 'Rolando', paused: 'Pausado', ended: 'Tempo esgotado' }[st];
  const title = total > 1 ? `Quadra ${ci + 1}` : 'Jogo';
  const open = ro ? true : playersOpen(ci);
  const sel = (team, i) => !ro && swapSource && swapSource.court === ci && swapSource.team === team && swapSource.index === i;

  const player = (name, team, i) => {
    const star = stars.includes(name) ? '⭐ ' : '';
    if (ro) return `<span class="player-swap${opts.me && opts.me === name ? ' is-me' : ''}">${star}${escapeHtml(name)}</span>`;
    const g = scorers.filter(e => e.name === name && e.tipo === 'gol').length;
    const a = scorers.filter(e => e.name === name && e.tipo === 'assist').length;
    const badge = (g ? ` <span class="sc-badge">⚽${g > 1 ? g : ''}</span>` : '') + (a ? ` <span class="sc-badge">A${a > 1 ? a : ''}</span>` : '');
    return `<span class="cp-row"><span class="player-swap${sel(team, i) ? ' selected' : ''}"
      onclick="selectPlayerForSwap(${ci}, '${team}', ${i})"
      onmousedown="startLongPress(${ci}, '${team}', ${i})" onmouseup="cancelLongPress()" onmouseleave="cancelLongPress()"
      ontouchstart="startLongPress(${ci}, '${team}', ${i})" ontouchend="cancelLongPress()" ontouchmove="cancelLongPress()" ontouchcancel="cancelLongPress()"
    >${star}${escapeHtml(name)}${badge}</span><button class="cp-more" aria-label="Gol ou assistência de ${escapeHtml(name)}" onclick="openScorerMenu(${ci}, '${team}', ${i})">⋯</button></span>`;
  };

  const teamName = side => {
    const name = side === 'A' ? c.nameA : c.nameB;
    if (!ro && isFixedMode()) return `<button class="cs-name" onclick="editTeamName(${ci}, '${side}')">${escapeHtml(name)}<span class="edit-ico" aria-hidden="true">✎</span></button>`;
    return `<span class="cs-name">${escapeHtml(name)}</span>`;
  };

  const goals = side => {
    const g = side === 'A' ? c.goalsA : c.goalsB;
    if (ro) return `<span class="cs-goals">${g}</span>`;
    return `<span class="cs-goals">${g}</span>
      <div class="cs-ctrl">
        <button class="minus" aria-label="Tirar gol de ${escapeHtml(side === 'A' ? c.nameA : c.nameB)}" onclick="changeGoals(${ci}, '${side}', -1)">−</button>
        <button class="plus" aria-label="Gol de ${escapeHtml(side === 'A' ? c.nameA : c.nameB)}" onclick="changeGoals(${ci}, '${side}', 1)">+ Gol</button>
      </div>`;
  };

  let clockBtn = '';
  if (!ro) {
    if (st === 'running') clockBtn = `<button class="btn-secondary clock-btn" onclick="toggleCourtTimer(${ci})">Pausar</button>`;
    else if (st === 'paused') clockBtn = `<button class="btn-primary clock-btn" onclick="toggleCourtTimer(${ci})">▶ Continuar</button>`;
    else if (st === 'ended') clockBtn = `<button class="btn-primary clock-btn" onclick="openFinishMatch(${ci})">Encerrar jogo</button>`;
    else clockBtn = `<button class="btn-primary clock-btn" onclick="toggleCourtTimer(${ci})">▶ Começar</button>`;
  }

  return `
    <header class="court-head">
      <span class="court-title">${title}</span>
      <span class="court-status st-${st}"><span class="st-dot"></span>${statusText} · ${gameNo}º jogo</span>
      ${ro ? '' : `<button class="court-menu-btn" aria-label="Mais opções de ${title}" onclick="openCourtMenu(${ci})">⋯</button>`}
    </header>
    <div class="court-clock-row">
      <span class="court-clock" id="clock-${ci}">${fmtClock(secs)}</span>
      ${clockBtn}
    </div>
    <div class="court-score">
      <div class="cs-team side-a">${teamName('A')}${goals('A')}</div>
      <span class="cs-x">×</span>
      <div class="cs-team side-b">${teamName('B')}${goals('B')}</div>
    </div>
    ${ro ? '' : lancesHtml(currentLances(ci))}
    ${ro ? '' : `<div class="court-actions">
      <button class="btn-secondary btn-small" aria-expanded="${open}" onclick="toggleCourtPlayers(${ci})">${open ? 'Esconder jogadores' : 'Ver jogadores'}</button>
      ${st === 'ended' ? '' : `<button class="btn-secondary btn-small" onclick="openFinishMatch(${ci})">Encerrar jogo</button>`}
    </div>`}
    <div class="court-players${open ? '' : ' hidden'}">
      <div class="cp-col side-a"><div class="cp-head"><span class="team-dot"></span>${escapeHtml(c.nameA)}</div>${(c.teamA || []).map((p, i) => player(p, 'A', i)).join('')}</div>
      <div class="cp-col side-b"><div class="cp-head"><span class="team-dot"></span>${escapeHtml(c.nameB)}</div>${(c.teamB || []).map((p, i) => player(p, 'B', i)).join('')}</div>
    </div>
    ${!ro && open ? '<p class="hint center cp-hint">Toque em dois jogadores para trocar. Segure um nome para mais opções.</p>' : ''}`;
}

function renderCourtCard(ci) {
  const el = document.getElementById('court-' + ci);
  const c = courts[ci];
  if (!el || !c) { renderCourtsBoard(); return; }
  const st = courtTimerState(c);
  el.className = `court-card st-${st}`;
  el.innerHTML = courtCardHtml(c, ci, { totalCourts: courts.length, gameNo: courtGameNumber(ci) });
  renderTimeUpBar();
}

function renderCourtsBoard() {
  const board = document.getElementById('courtsBoard');
  if (!board) return;
  board.classList.toggle('multi', courts.length > 1);
  board.innerHTML = courts.map((c, i) => `<article id="court-${i}" class="court-card st-${courtTimerState(c)}"></article>`).join('');
  courts.forEach((c, i) => renderCourtCard(i));
}

function renderNextUp() {
  const box = document.getElementById('nextUp');
  if (!box) return;
  if (!playerQueue.length) {
    box.innerHTML = '<span class="next-label">Fila vazia</span><span class="next-names">Quem perder volta para a fila</span>';
    return;
  }
  const chunk = playerQueue.slice(0, playersPerTeam);
  const name = isFixedMode() ? rosterNameFor(chunk) : null;
  const label = chunk.length < playersPerTeam ? `Próximo (${chunk.length}/${playersPerTeam})` : (name ? `Próximo · ${name}` : 'Próximo time');
  box.innerHTML = `<span class="next-label">${escapeHtml(label)}</span><span class="next-names">${chunk.map(escapeHtml).join(', ')}</span><span class="next-go" aria-hidden="true">›</span>`;
}

// --- Abrir e fechar quadras ---

function addCourt() {
  if (playerQueue.length < playersPerTeam * 2) {
    uiAlert(`Para abrir outra quadra, a fila precisa de ${playersPerTeam * 2} jogadores. Agora tem ${playerQueue.length}.`);
    return;
  }
  const newCourt = createCourt(courts.length);
  if (isFixedMode()) {
    newCourt.teamA = playerQueue.splice(0, playersPerTeam);
    newCourt.teamB = playerQueue.splice(0, playersPerTeam);
  } else {
    const pooled = playerQueue.splice(0, playersPerTeam * 2);
    const { teams, remaining } = balancedDistribute(pooled, starPlayers, playersPerTeam);
    if (teams.length < 2) {
      playerQueue.unshift(...pooled);
      uiAlert('Não consegui montar os dois times. Os jogadores voltaram para a fila.');
      return;
    }
    newCourt.teamA = teams[0];
    newCourt.teamB = teams[1];
    if (remaining.length) playerQueue.unshift(...remaining);
  }
  courts.push(newCourt);
  numCourts = courts.length;
  courtPlayersOpen = {};
  applyCourtLabels();
  renderMatchScreen();
  saveState();
  const el = document.getElementById('court-' + (courts.length - 1));
  if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// Chamado pelas Regras: fecha as últimas quadras (jogadores voltam para a fila) ou abre outra se a fila deixar
function setRunningCourts(n) {
  const snap = typeof undoSnapshot === 'function' ? undoSnapshot() : null;
  if (n < courts.length) {
    while (courts.length > Math.max(1, n)) {
      const ci = courts.length - 1, c = courts[ci];
      c.timerRunning = false;
      playerQueue = insertTeamInQueue(playerQueue, [...(c.teamA || [])]);
      playerQueue = insertTeamInQueue(playerQueue, [...(c.teamB || [])]);
      courts.pop();
      gameLog.forEach(m => { if (m.court === ci) m.closedCourt = true; });
    }
    numCourts = courts.length;
    courtPlayersOpen = {};
    swapSource = null;
    activeCourtIndex = 0;
    if (typeof releaseScreenIfIdle === 'function') releaseScreenIfIdle();
    applyCourtLabels();
    saveState();
    if (snap && typeof offerUndo === 'function') offerUndo(`Agora é ${numCourts} quadra${numCourts > 1 ? 's' : ''}. Quem estava na outra voltou para a fila.`, snap);
  } else {
    while (courts.length < n && playerQueue.length >= playersPerTeam * 2) addCourt();
    numCourts = courts.length;
    const el = document.getElementById('numCourts');
    if (el) el.textContent = numCourts;
    saveState();
    if (courts.length < n) uiAlert(`Para abrir outra quadra, a fila precisa de ${playersPerTeam * 2} jogadores. Agora tem ${playerQueue.length}.`);
  }
  const el = document.getElementById('numCourts');
  if (el) el.textContent = numCourts;
  if (typeof renderPlayerList === 'function') renderPlayerList();
}

async function removeCourt(ci) {
  if (courts.length <= 1) { uiAlert('Precisa ficar pelo menos uma quadra.'); return; }
  const c = courts[ci];
  if (!c) return;
  if (!await uiConfirm(`Fechar a Quadra ${ci + 1}? Os jogadores voltam para a fila e o jogo em andamento não conta.`, { okText: 'Fechar quadra', danger: true })) return;
  playerQueue = insertTeamInQueue(playerQueue, [...(c.teamA || [])]);
  playerQueue = insertTeamInQueue(playerQueue, [...(c.teamB || [])]);
  courts.splice(ci, 1);
  // O histórico continua; as quadras seguintes mudam de número
  gameLog.forEach(m => { if (m.court > ci) m.court--; else if (m.court === ci) m.closedCourt = true; });
  courts.forEach((x, i) => x.id = i);
  numCourts = courts.length;
  courtPlayersOpen = {};
  swapSource = null;
  activeCourtIndex = 0;
  releaseScreenIfIdle();
  renderMatchScreen();
  saveState();
}

function openCourtMenu(ci) {
  const c = courts[ci];
  if (!c) return;
  activeCourtIndex = ci;
  const modal = document.getElementById('playerActionModal');
  document.getElementById('playerActionTitle').textContent = courts.length > 1 ? `Quadra ${ci + 1}` : 'Jogo';
  let html = '';
  html += `<button class="action-option" onclick="closePlayerActionModal(); restartCourtTimer(${ci})">↺ Voltar o relógio para ${fmtClock(gameTimeMinutes * 60)}</button>`;
  html += `<button class="action-option" onclick="closePlayerActionModal(); clearCourtScore(${ci})">0 × 0 Zerar o placar</button>`;
  if (c.timerRunning || courtTimerState(c) === 'paused') {
    html += `<button class="action-option" onclick="closePlayerActionModal(); addMinute(${ci})">＋1 minuto no relógio</button>`;
  }
  if (courts.length > 1) {
    html += `<hr class="modal-divider"><button class="action-option danger" onclick="closePlayerActionModal(); removeCourt(${ci})">Fechar esta quadra</button>`;
  }
  document.getElementById('playerActionList').innerHTML = html;
  modal.classList.remove('hidden');
}

async function clearCourtScore(ci) {
  const c = courts[ci];
  if (!c) return;
  if ((c.goalsA || c.goalsB) && !await uiConfirm(`Zerar o placar ${c.goalsA} × ${c.goalsB}?`, { okText: 'Zerar' })) return;
  c.goalsA = 0; c.goalsB = 0;
  renderCourtCard(ci);
  saveState();
}

function addMinute(ci) {
  const c = courts[ci];
  if (!c) return;
  if (c.timerRunning) c.timerEndsAt += 60000;
  else { c.timerSeconds += 60; c.ended = false; c.endedAt = null; }
  renderCourtCard(ci);
  saveState();
}

// --- Tela do jogo inteira ---

function renderMatchScreen() {
  if (!courts.length) return;
  renderCourtsBoard();
  renderNextUp();

  const mgmt = document.getElementById('courtManagement');
  if (mgmt) {
    const canOpen = playerQueue.length >= playersPerTeam * 2;
    mgmt.classList.toggle('hidden', !canOpen);
  }

  const mpt = document.getElementById('matchPlayersPerTeam');
  const mgt = document.getElementById('matchGameTime');
  const mgpm = document.getElementById('matchGoalsPerMatch');
  if (mpt) mpt.textContent = playersPerTeam;
  if (mgt) mgt.textContent = gameTimeMinutes;
  if (mgpm) mgpm.textContent = goalsPerMatch === 0 ? '∞' : goalsPerMatch;

  renderQueueDisplay();
  renderInactiveSection();
  renderTabBadges();
  if (currentMatchTab === 'history') renderHistory();
  if (currentMatchTab === 'ranking') renderRanking();
  if (timerTicker === null && courts.some(c => c.timerRunning)) ensureTicker();
  renderTimeUpBar();
  if (typeof renderPayCard === 'function') { renderPayCard(); renderLinkLog(); }
  renderWaitingList();
}

// Quem está na lista mas ainda não entrou no jogo: um toque marca que chegou e põe na fila
function renderWaitingList() {
  const box = document.getElementById('matchWaiting');
  if (!box) return;
  const input = document.getElementById('queuePlayerName');
  const q = input ? normTeamName(input.value.trim()) : '';
  const fora = players.filter(p => !whereIs(p));
  const shown = q ? fora.filter(p => normTeamName(p).includes(q)) : fora;
  if (!fora.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3>Da lista, ainda fora do jogo <span class="count">${fora.length}</span></h3>
    ${shown.length ? shown.map(p => `<div class="wait-row">
      <span class="wait-name">${escapeHtml(p)}</span>
      ${payOn ? payPillHtml(p) : ''}
      <button class="btn-secondary btn-small" onclick="arriveNow('${escapeJs(p)}')">Chegou</button>
    </div>`).join('') : '<p class="hint">Ninguém da lista com esse nome. Toque em + para pôr como nome novo.</p>'}`;
}

function renderQueueDisplay() {
  const queueContainer = document.getElementById('matchQueue');
  if (!queueContainer) return;
  if (!playerQueue.length) {
    queueContainer.innerHTML = '<h3>Fila de espera</h3><p class="hint">Ninguém esperando. Quem perder volta para cá.</p>';
    return;
  }
  let html = `<h3>Fila de espera <span class="count">${playerQueue.length}</span></h3>`;
  html += renderQueueGroups((p, i) => {
    const isSelected = swapSource && swapSource.queueIdx === i;
    const isStar = starPlayers.includes(p);
    return `<div class="queue-player-row">
      <span class="queue-player-pos">${i + 1}</span>
      <span class="player-swap${isSelected ? ' selected' : ''}"
        onclick="selectQueuePlayerForSwap(${i})"
        onmousedown="startQueueLongPress(${i})" onmouseup="cancelLongPress()" onmouseleave="cancelLongPress()"
        ontouchstart="startQueueLongPress(${i})" ontouchend="cancelLongPress()" ontouchmove="cancelLongPress()" ontouchcancel="cancelLongPress()"
      >${isStar ? '⭐ ' : ''}${escapeHtml(p)}</span>
      <button class="cp-more" aria-label="Opções de ${escapeHtml(p)}: pausar, subir, descer" onclick="showQueuePlayerActionModal(playerQueue[${i}], ${i})">⋯</button>
    </div>`;
  });
  html += '<p class="hint">Toque em dois nomes para trocar de lugar, até com quem está em quadra. Toque em ⋯ para subir, descer ou pausar.</p>';
  queueContainer.innerHTML = html;
}

// --- Nome do time (times fixos) ---

async function editTeamName(ci, team) {
  if (!isFixedMode()) return;
  const court = courts[ci];
  if (!court) return;
  const current = team === 'A' ? court.nameA : court.nameB;
  const input = await uiPrompt('Nome do time:', current);
  if (input === null) return;
  const newName = input.trim();
  if (!newName || newName === current) return;
  const taken = fixedRosters.some(r => r.name !== current && normTeamName(r.name) === normTeamName(newName));
  if (taken) { uiAlert(`Já existe um time chamado ${newName}. Cada time precisa de um nome diferente.`); return; }
  const roster = fixedRosters.find(r => r.name === current);
  if (roster) {
    roster.name = newName;
    const idx = fixedRosters.indexOf(roster);
    if (idx > -1) teamNames[idx] = newName;
  }
  if (team === 'A') court.nameA = newName; else court.nameB = newName;
  renderMatchScreen();
  saveState();
}

// --- Gols ---

function changeGoals(ci, team, delta) {
  const c = courts[ci];
  if (!c) return;
  if (team === 'A') c.goalsA = Math.max(0, c.goalsA + delta);
  else c.goalsB = Math.max(0, c.goalsB + delta);
  if (delta > 0 && navigator.vibrate) navigator.vibrate(40);
  renderCourtCard(ci);
  saveState();
  if (goalsPerMatch > 0 && delta > 0 && (c.goalsA >= goalsPerMatch || c.goalsB >= goalsPerMatch)) {
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    setTimeout(() => openFinishMatch(ci, c.goalsA >= goalsPerMatch ? 'A' : 'B'), 300);
  }
}

// --- Quem fez o gol e quem deu a assistência ---

function scorerDialog(title, buttons) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-overlay dialog-overlay';
    wrap.innerHTML = `<div class="modal-content dialog sc-dialog" role="dialog" aria-modal="true">
      <h3 class="dialog-title"></h3><div class="sc-options"></div></div>`;
    wrap.querySelector('.dialog-title').textContent = title;
    const box = wrap.querySelector('.sc-options');
    const close = v => { wrap.remove(); resolve(v); };
    buttons.forEach(b => {
      const el = document.createElement('button');
      el.className = b.cls || 'btn-secondary';
      el.textContent = b.label;
      el.onclick = () => close(b.value);
      box.appendChild(el);
    });
    wrap.onclick = e => { if (e.target === wrap) close(null); };
    document.body.appendChild(wrap);
  });
}

async function openScorerMenu(ci, team, i) {
  const c = courts[ci];
  const arr = c && (team === 'A' ? c.teamA : c.teamB);
  const name = arr && arr[i];
  if (!name) return;
  const choice = await scorerDialog(name, [
    { label: '⚽ Fez gol', value: 'gol', cls: 'btn-primary' },
    { label: 'Deu assistência', value: 'assist' },
    { label: 'Mais opções (trocar, pausar)', value: 'mais' },
    { label: 'Cancelar', value: null, cls: 'btn-link' }
  ]);
  if (choice === 'mais') { activeCourtIndex = ci; showPlayerActionModal(name, team, i); return; }
  if (!choice) return;
  const snap = undoSnapshot();
  const ev = tipo => ({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), court: ci, name: tipo === 'gol' ? name : null, tipo });
  if (choice === 'assist') {
    scorers.push({ ...ev('assist'), name });
    renderCourtCard(ci); saveState();
    offerUndo(`Assistência de ${name}`, snap);
    return;
  }
  // Gol: soma no placar e pergunta quem deu a assistência
  const golEv = ev('gol');
  scorers.push(golEv);
  const mates = arr.filter(p => p !== name);
  const assist = mates.length ? await scorerDialog(`Gol de ${name}. Quem deu a assistência?`, [
    ...mates.map(p => ({ label: p, value: p })),
    { label: 'Sem assistência', value: '', cls: 'btn-link' }
  ]) : '';
  if (assist) scorers.push({ ...ev('assist'), name: assist, of: golEv.id });
  changeGoals(ci, team, 1);
  offerUndo(assist ? `Gol de ${name}, assistência de ${assist}` : `Gol de ${name}`, snap);
}

// Lances do jogo que está rolando numa quadra (depois do último jogo encerrado nela)
function currentLances(ci) {
  let since = 0;
  gameLog.forEach(m => { if (m.court === ci && !m.closedCourt && m.at > since) since = m.at; });
  return scorers.filter(e => e.court === ci && e.at > since);
}

// Uma linha por lance: "⚽ Gol: Fulano · Assist.: Beltrano"
function lancesHtml(evs) {
  if (!evs || !evs.length) return '';
  const lines = [];
  const used = new Set();
  evs.forEach(e => {
    if (e.tipo !== 'gol') return;
    const a = evs.find(x => x.tipo === 'assist' && x.of === e.id);
    if (a) used.add(a.id);
    lines.push(`⚽ Gol: ${escapeHtml(e.name)}${a ? ` · Assist.: ${escapeHtml(a.name)}` : ''}`);
  });
  evs.forEach(e => { if (e.tipo === 'assist' && !used.has(e.id)) lines.push(`Assist.: ${escapeHtml(e.name)}`); });
  return `<ul class="lances">${lines.map(l => `<li>${l}</li>`).join('')}</ul>`;
}

// --- Chegou mais alguém (entra no fim da fila) ---

function addPlayerToQueue() {
  const input = document.getElementById('queuePlayerName');
  const name = input.value.trim();
  if (!name) return;
  const everyone = [];
  courts.forEach(c => everyone.push(...(c.teamA || []), ...(c.teamB || [])));
  everyone.push(...playerQueue, ...inactivePlayers);
  if (everyone.some(p => normTeamName(p) === normTeamName(name))) {
    input.classList.add('input-error');
    setTimeout(() => input.classList.remove('input-error'), 800);
    uiAlert(`${name} já está no jogo.`);
    return;
  }
  // Já estava na lista (escrito de outro jeito)? Usa o nome da lista
  const known = findPlayer(name);
  if (known) {
    if (!arrived.includes(known)) arrived.push(known);
    if (!playerQueue.includes(known) && !whereIs(known)) playerQueue.push(known);
    input.value = '';
    renderMatchScreen(); rerenderPeople(); saveState();
    uiToast(`${known} chegou e foi para a fila`);
    return;
  }
  players.push(name);
  if (checkinActive() && !arrived.includes(name)) arrived.push(name);
  const starCheckbox = document.getElementById('queuePlayerStar');
  if (starCheckbox && starCheckbox.checked) {
    if (!starPlayers.includes(name)) starPlayers.push(name);
    starCheckbox.checked = false;
  }
  playerQueue.push(name);
  input.value = '';
  input.focus();
  renderMatchScreen();
  saveState();
}

// --- Trocar jogadores (em quadra ou na fila) ---

function teamArr(ci, team) {
  const c = courts[ci];
  if (!c) return null;
  return team === 'A' ? c.teamA : c.teamB;
}

function swapLabel(src) {
  if (src.queueIdx !== undefined) return playerQueue[src.queueIdx];
  const arr = teamArr(src.court, src.team);
  return arr ? arr[src.index] : '';
}

function refreshAfterSwap() {
  renderMatchScreen();
}

function selectPlayerForSwap(ci, team, index) {
  if (longPressTriggered) { longPressTriggered = false; return; }
  const target = { court: ci, team, index };
  if (swapSource && swapSource.court === ci && swapSource.team === team && swapSource.index === index) {
    swapSource = null; refreshAfterSwap(); return;
  }
  if (swapSource) { doSwap(swapSource, target); return; }
  swapSource = target;
  refreshAfterSwap();
}

function selectQueuePlayerForSwap(queueIdx) {
  if (longPressTriggered) { longPressTriggered = false; return; }
  const target = { queueIdx };
  if (swapSource && swapSource.queueIdx === queueIdx) { swapSource = null; refreshAfterSwap(); return; }
  if (swapSource) { doSwap(swapSource, target); return; }
  swapSource = target;
  refreshAfterSwap();
  if (currentMatchTab === 'queue') uiToast('Agora toque em quem vai trocar de lugar com ' + playerQueue[queueIdx]);
}

function readSlot(s) {
  if (s.queueIdx !== undefined) return playerQueue[s.queueIdx];
  return teamArr(s.court, s.team)[s.index];
}
function writeSlot(s, name) {
  if (s.queueIdx !== undefined) playerQueue[s.queueIdx] = name;
  else teamArr(s.court, s.team)[s.index] = name;
}

async function doSwap(a, b) {
  const pA = readSlot(a), pB = readSlot(b);
  swapSource = null;
  if (pA === undefined || pB === undefined) { refreshAfterSwap(); return; }
  if (!await uiConfirm(`Trocar ${pA} com ${pB}?`, { okText: 'Trocar' })) { refreshAfterSwap(); return; }
  writeSlot(a, pB);
  writeSlot(b, pA);
  rosterSwap(pA, pB);
  refreshAfterSwap();
  saveState();
}

// Times fixos: o time continua com o mesmo nome quando alguém troca de lugar
function rosterSwap(pA, pB) {
  if (!isFixedMode()) return;
  fixedRosters.forEach(r => { r.players = (r.players || []).map(p => p === pA ? pB : p === pB ? pA : p); });
}
function rosterReplace(outName, inName) {
  if (!isFixedMode()) return;
  fixedRosters.forEach(r => { r.players = (r.players || []).filter(p => p !== inName).map(p => p === outName ? inName : p); });
}

// Mensagem curta no rodapé
function uiToast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(uiToast._t);
  uiToast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

// --- Segurar o nome: mais opções ---

function startLongPress(ci, team, index) {
  longPressTriggered = false;
  cancelLongPress();
  longPressTimer = setTimeout(() => {
    longPressTriggered = true;
    activeCourtIndex = ci;
    const arr = teamArr(ci, team);
    if (arr && arr[index] !== undefined) showPlayerActionModal(arr[index], team, index);
  }, 500);
}

function cancelLongPress() {
  if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
}

function showPlayerActionModal(playerName, team, index) {
  const modal = document.getElementById('playerActionModal');
  const court = activeCourt();
  document.getElementById('playerActionTitle').textContent = playerName;
  const star = p => starPlayers.includes(p) ? '⭐ ' : '';
  let html = '';
  const section = (label, items) => {
    html += `<div class="modal-expand-header" onclick="this.nextElementSibling.classList.toggle('hidden')"><span>${label}</span><span>▾</span></div>`;
    html += `<div class="modal-expand-list hidden">${items}</div>`;
  };
  if (playerQueue.length) {
    section(`Trocar com alguém da fila (${playerQueue.length})`,
      playerQueue.map((p, qi) => `<button class="action-option action-substitute" onclick="substitutePlayer('${team}', ${index}, ${qi})">${star(p)}${escapeHtml(p)}</button>`).join(''));
  }
  const otherTeam = team === 'A' ? 'B' : 'A';
  const otherArr = otherTeam === 'A' ? court.teamA : court.teamB;
  const otherName = otherTeam === 'A' ? court.nameA : court.nameB;
  if (otherArr && otherArr.length) {
    section(`Trocar com ${escapeHtml(otherName)}`,
      otherArr.map((p, ti) => `<button class="action-option action-substitute" onclick="swapTeamPlayers('${team}', ${index}, '${otherTeam}', ${ti})">${star(p)}${escapeHtml(p)}</button>`).join(''));
  }
  if (inactivePlayers.length) {
    section(`Pôr alguém que estava pausado (${inactivePlayers.length})`,
      inactivePlayers.map((p, ii) => `<button class="action-option action-substitute" onclick="substituteWithInactive('${team}', ${index}, ${ii})">${star(p)}${escapeHtml(p)}</button>`).join(''));
  }
  html += `<hr class="modal-divider">`;
  html += `<button class="action-option" onclick="renamePlayerAction('${team}', ${index})">✏️ Corrigir o nome</button>`;
  html += `<button class="action-option" onclick="deactivateTeamPlayer('${team}', ${index})">⏸ Pausar (sai do jogo até voltar)</button>`;
  document.getElementById('playerActionList').innerHTML = html;
  modal.classList.remove('hidden');
}

function closePlayerActionModal() {
  document.getElementById('playerActionModal').classList.add('hidden');
}

function renameEverywhere(oldName, newName) {
  const pi = players.indexOf(oldName); if (pi !== -1) players[pi] = newName;
  const si = starPlayers.indexOf(oldName); if (si !== -1) starPlayers[si] = newName;
  // O ranking segue a pessoa, então o histórico também muda
  gameLog.forEach(m => {
    m.playersA = (m.playersA || []).map(p => p === oldName ? newName : p);
    m.playersB = (m.playersB || []).map(p => p === oldName ? newName : p);
  });
  fixedRosters.forEach(r => { r.players = (r.players || []).map(p => p === oldName ? newName : p); });
  if (payments[oldName]) { payments[newName] = payments[oldName]; delete payments[oldName]; }
}

async function askNewName(oldName) {
  const v = await uiPrompt('Nome do jogador:', oldName);
  if (v === null) return null;
  const n = v.trim();
  if (!n || n === oldName) return null;
  const all = [...players, ...inactivePlayers];
  if (all.some(p => p !== oldName && normTeamName(p) === normTeamName(n))) { uiAlert(`Já tem alguém chamado ${n}.`); return null; }
  return n;
}

async function renamePlayerAction(team, index) {
  closePlayerActionModal();
  const arr = activeCourt()[team === 'A' ? 'teamA' : 'teamB'];
  const oldName = arr[index];
  const n = await askNewName(oldName);
  if (!n) return;
  arr[index] = n;
  renameEverywhere(oldName, n);
  renderMatchScreen();
  saveState();
}

async function substitutePlayer(team, index, queueIdx) {
  closePlayerActionModal();
  doSwap({ court: activeCourtIndex, team, index }, { queueIdx });
}

async function swapTeamPlayers(fromTeam, fromIndex, toTeam, toIndex) {
  closePlayerActionModal();
  doSwap({ court: activeCourtIndex, team: fromTeam, index: fromIndex }, { court: activeCourtIndex, team: toTeam, index: toIndex });
}

// --- Fila: subir, descer ---

function moveQueuePlayer(fromIdx, direction) {
  const toIdx = fromIdx + direction;
  if (toIdx < 0 || toIdx >= playerQueue.length) return;
  [playerQueue[fromIdx], playerQueue[toIdx]] = [playerQueue[toIdx], playerQueue[fromIdx]];
  renderMatchScreen(); saveState();
}
function moveQueuePlayerToTop(fromIdx) {
  if (fromIdx <= 0) return;
  playerQueue.unshift(playerQueue.splice(fromIdx, 1)[0]);
  renderMatchScreen(); saveState();
}
function moveQueuePlayerToBottom(fromIdx) {
  if (fromIdx >= playerQueue.length - 1) return;
  playerQueue.push(playerQueue.splice(fromIdx, 1)[0]);
  renderMatchScreen(); saveState();
}

function startQueueLongPress(queueIdx) {
  longPressTriggered = false;
  cancelLongPress();
  longPressTimer = setTimeout(() => {
    longPressTriggered = true;
    showQueuePlayerActionModal(playerQueue[queueIdx], queueIdx);
  }, 500);
}

function showQueuePlayerActionModal(playerName, queueIdx) {
  document.getElementById('playerActionTitle').textContent = playerName;
  let html = `<p class="action-subtitle">Lugar na fila: ${queueIdx + 1}º</p>
    <div class="action-move-row">
      <button class="action-move-btn" onclick="closePlayerActionModal(); moveQueuePlayer(${queueIdx}, -1)">⬆ Subir</button>
      <button class="action-move-btn" onclick="closePlayerActionModal(); moveQueuePlayer(${queueIdx}, 1)">⬇ Descer</button>
    </div>
    <div class="action-move-row">
      <button class="action-move-btn" onclick="closePlayerActionModal(); moveQueuePlayerToTop(${queueIdx})">⏫ Primeiro</button>
      <button class="action-move-btn" onclick="closePlayerActionModal(); moveQueuePlayerToBottom(${queueIdx})">⏬ Último</button>
    </div>
    <hr class="modal-divider">
    <button class="action-option" onclick="renameQueuePlayerAction(${queueIdx})">✏️ Corrigir o nome</button>
    <button class="action-option" onclick="deactivateQueuePlayer(${queueIdx})">⏸ Pausar (sai da fila até voltar)</button>`;
  document.getElementById('playerActionList').innerHTML = html;
  document.getElementById('playerActionModal').classList.remove('hidden');
}

async function renameQueuePlayerAction(queueIdx) {
  closePlayerActionModal();
  const oldName = playerQueue[queueIdx];
  const n = await askNewName(oldName);
  if (!n) return;
  playerQueue[queueIdx] = n;
  renameEverywhere(oldName, n);
  renderMatchScreen(); saveState();
}

// --- Banco (quem saiu do jogo) ---

async function deactivateTeamPlayer(team, index) {
  closePlayerActionModal();
  const arr = activeCourt()[team === 'A' ? 'teamA' : 'teamB'];
  const player = arr[index];
  const msg = playerQueue.length
    ? `${player} sai do jogo e ${playerQueue[0]}, o primeiro da fila, entra no lugar.`
    : `${player} sai do jogo. A fila está vazia, então o time fica com um a menos.`;
  if (!await uiConfirm(msg, { okText: 'Pausar' })) return;
  arr.splice(index, 1);
  inactivePlayers.push(player);
  if (playerQueue.length) {
    const sub = playerQueue.shift();
    arr.splice(index, 0, sub);
    rosterReplace(player, sub);
  }
  renderMatchScreen(); saveState();
}

function deactivateQueuePlayer(queueIdx) {
  closePlayerActionModal();
  const player = playerQueue[queueIdx];
  if (!player) return;
  const snap = undoSnapshot();
  playerQueue.splice(queueIdx, 1);
  inactivePlayers.push(player);
  renderMatchScreen(); saveState();
  offerUndo(`${player} pausado. Fica fora da fila até voltar.`, snap);
}

// Volta de quem estava pausado: em 2º da fila ou no fim
async function reactivatePlayer(inactiveIdx) {
  const player = inactivePlayers[inactiveIdx];
  if (!player) return;
  let where = 'fim';
  if (playerQueue.length >= 1) {
    where = await scorerDialog(`${player} volta para o jogo. Onde entra na fila?`, [
      { label: `Em 2º da fila (depois de ${playerQueue[0]})`, value: 'segundo', cls: 'btn-primary' },
      { label: `No fim da fila (${playerQueue.length + 1}º)`, value: 'fim' },
      { label: 'Cancelar', value: null, cls: 'btn-link' }
    ]);
    if (!where) return;
  }
  const snap = undoSnapshot();
  inactivePlayers.splice(inactivePlayers.indexOf(player), 1);
  if (where === 'segundo') playerQueue.splice(1, 0, player); else playerQueue.push(player);
  renderMatchScreen(); saveState();
  offerUndo(where === 'segundo' ? `${player} voltou em 2º da fila` : `${player} voltou no fim da fila`, snap);
}

function toggleInactiveList() {
  const list = document.getElementById('inactiveList');
  if (list) list.classList.toggle('hidden');
}

function renderInactiveSection() {
  const section = document.getElementById('inactiveSection');
  if (!section) return;
  if (!inactivePlayers.length) { section.classList.add('hidden'); return; }
  section.classList.remove('hidden');
  section.innerHTML = `<h3>Pausados <span class="count">${inactivePlayers.length}</span></h3>
    <p class="hint">Fora da fila até voltar. Toque em Voltar e escolha se entra em 2º ou no fim da fila.</p>
    <div id="inactiveList" class="inactive-list">${inactivePlayers.map((p, i) => `
      <div class="inactive-player-row"><span>${starPlayers.includes(p) ? '⭐ ' : ''}${escapeHtml(p)}</span>
      <button class="btn-secondary btn-small" aria-label="Voltar ${escapeHtml(p)} para a fila" onclick="reactivatePlayer(${i})">Voltar</button></div>`).join('')}</div>`;
}

async function substituteWithInactive(team, teamIndex, inactiveIdx) {
  closePlayerActionModal();
  const arr = activeCourt()[team === 'A' ? 'teamA' : 'teamB'];
  const playerOut = arr[teamIndex];
  const playerIn = inactivePlayers[inactiveIdx];
  if (!await uiConfirm(`${playerIn} entra e ${playerOut} vai para a fila?`, { okText: 'Confirmar' })) return;
  arr[teamIndex] = playerIn;
  inactivePlayers.splice(inactiveIdx, 1);
  playerQueue.push(playerOut);
  rosterReplace(playerOut, playerIn);
  renderMatchScreen(); saveState();
}

// --- Encerrar jogo e registrar o resultado ---

let finishChoice = null;

function openFinishMatch(ci, preset) {
  const c = courts[ci];
  if (!c) return;
  activeCourtIndex = ci;
  swapSource = null;
  finishChoice = preset || (c.goalsA > c.goalsB ? 'A' : c.goalsB > c.goalsA ? 'B' : 'draw');
  renderFinishModal();
  document.getElementById('resultConfirmModal').classList.remove('hidden');
}

function chooseFinish(result) {
  finishChoice = result;
  renderFinishModal();
}

function renderFinishModal() {
  const c = activeCourt();
  if (!c) return;
  pendingResult = computeNextState(finishChoice);
  const label = courts.length > 1 ? `Quadra ${activeCourtIndex + 1} · ` : '';
  const left = courtSecondsLeft(c);
  const played = Math.max(0, gameTimeMinutes * 60 - left);
  const playedTxt = !c.startedAt ? `${label}o relógio não foi usado` : played < 60 ? `${label}menos de 1 minuto jogado` : `${label}${Math.round(played / 60)} min jogados`;
  const playerList = list => list.map(p => `<div class="confirm-player-item">${starPlayers.includes(p) ? '⭐ ' : ''}${escapeHtml(p)}</div>`).join('');
  let nextA = pendingResult.nextNameA, nextB = pendingResult.nextNameB;
  if (!isFixedMode()) { nextA = finishChoice === 'draw' ? 'Entram' : 'Ficam'; nextB = 'Entram'; }
  const opt = (r, txt, cls) => `<button class="finish-opt ${cls}${finishChoice === r ? ' on' : ''}" aria-pressed="${finishChoice === r}" onclick="chooseFinish('${r}')">${txt}</button>`;
  const ptsLine = finishChoice === 'draw'
    ? `Os ${c.teamA.length + c.teamB.length} jogadores ganham ${pointsDraw} ponto${pointsDraw === 1 ? '' : 's'} cada.`
    : `Os ${(finishChoice === 'A' ? c.teamA : c.teamB).length} jogadores de ${escapeHtml(finishChoice === 'A' ? c.nameA : c.nameB)} ganham ${pointsWin} pontos cada.`;
  document.getElementById('resultConfirmBody').innerHTML = `
    <div class="confirm-court-label">${playedTxt}</div>
    <div class="confirm-score">${escapeHtml(c.nameA)} <strong>${c.goalsA} × ${c.goalsB}</strong> ${escapeHtml(c.nameB)}</div>
    <p class="confirm-next-title">Quem venceu?</p>
    <div class="finish-opts">
      ${opt('A', escapeHtml(c.nameA), 'side-a')}
      ${opt('draw', 'Empate', '')}
      ${opt('B', escapeHtml(c.nameB), 'side-b')}
    </div>
    <p class="hint center">${ptsLine}</p>
    <div class="confirm-divider"></div>
    <p class="confirm-next-title">Próximo jogo${courts.length > 1 ? ' nesta quadra' : ''}</p>
    <div class="confirm-teams">
      <div class="confirm-team"><strong>${escapeHtml(nextA)}</strong><div class="confirm-players">${playerList(pendingResult.nextTeamA)}</div></div>
      <span class="confirm-vs">×</span>
      <div class="confirm-team"><strong>${escapeHtml(nextB)}</strong><div class="confirm-players">${playerList(pendingResult.nextTeamB)}</div></div>
    </div>`;
}

function setResult(result) { openFinishMatch(activeCourtIndex, result); }
function showResultConfirmationModal(result) { openFinishMatch(activeCourtIndex, result); }

function confirmResult() {
  document.getElementById('resultConfirmModal').classList.add('hidden');
  if (pendingResult) applyPendingResult();
}

function applyPendingResult() {
  if (!pendingResult) return;
  const ci = pendingResult.courtIndex;
  const court = courts[ci];
  if (!court) return;
  const left = courtSecondsLeft(court);
  gameLog.push({
    court: ci,
    at: Date.now(),
    startedAt: court.startedAt || null,
    played: court.startedAt ? Math.max(0, gameTimeMinutes * 60 - left) : null,
    teamA: pendingResult.prevTeamA,
    teamB: pendingResult.prevTeamB,
    goalsA: pendingResult.goalsA,
    goalsB: pendingResult.goalsB,
    result: pendingResult.result,
    playersA: pendingResult.prevPlayersA,
    playersB: pendingResult.prevPlayersB,
    lances: currentLances(ci).map(e => ({ id: e.id, tipo: e.tipo, name: e.name, of: e.of || null }))
  });
  court.teamA = pendingResult.nextTeamA;
  court.teamB = pendingResult.nextTeamB;
  playerQueue = pendingResult.nextQueue;
  court.nameA = pendingResult.nextNameA;
  court.nameB = pendingResult.nextNameB;
  pendingResult = null;
  finishChoice = null;
  resetCourtForNewMatch(court);
  swapSource = null;
  releaseScreenIfIdle();
  renderMatchScreen();
  saveState();
  uiToast(courts.length > 1 ? `Jogo registrado. Quadra ${ci + 1} pronta para o próximo.` : 'Jogo registrado. Próximo jogo pronto.');
}

function cancelResult() {
  document.getElementById('resultConfirmModal').classList.add('hidden');
  pendingResult = null;
  finishChoice = null;
}

// --- Histórico: todos os jogos, de todas as quadras ---

function fmtHour(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function filterHistory(ci) {
  historyFilter = ci;
  renderHistory();
}

// Lista de cartões. Serve também para quem só assiste (readOnly).
function historyListHtml(log, opts = {}) {
  const ro = !!opts.readOnly;
  const filter = opts.filter != null ? opts.filter : -1;
  const multi = log.some(m => m.court > 0) || (opts.totalCourts || 1) > 1;
  const offset = opts.offset || 0;
  const items = log.map((m, i) => ({ m, n: offset + i + 1, i })).filter(x => filter < 0 || x.m.court === filter).reverse();
  if (!items.length) return '<p class="history-empty">Nenhum jogo encerrado ainda. Quando um jogo acabar, toque em Encerrar jogo e ele aparece aqui.</p>';
  return items.map(({ m, n, i }) => {
    const winA = m.result === 'A', winB = m.result === 'B';
    const badge = m.result === 'draw' ? '<span class="history-badge draw">Empate</span>'
      : `<span class="history-badge win">${escapeHtml(winA ? m.teamA : m.teamB)} venceu</span>`;
    const meta = [multi ? `Quadra ${m.court + 1}` : '', m.at ? fmtHour(m.at) : '', m.played != null ? `${Math.max(1, Math.round(m.played / 60))} min` : ''].filter(Boolean).join(' · ');
    return `<article class="history-card">
      <div class="history-header"><span class="history-num">Jogo ${n}${meta ? ` <span class="history-meta">· ${meta}</span>` : ''}</span>${badge}</div>
      <div class="history-score">
        <span class="history-team-name${winA ? ' won' : ''}">${escapeHtml(m.teamA)}</span>
        <span class="history-goals">${m.goalsA}</span><span class="history-x">×</span><span class="history-goals">${m.goalsB}</span>
        <span class="history-team-name${winB ? ' won' : ''}">${escapeHtml(m.teamB)}</span>
      </div>
      <div class="history-players"><span>${(m.playersA || []).map(escapeHtml).join(', ')}</span><span class="history-vs">×</span><span>${(m.playersB || []).map(escapeHtml).join(', ')}</span></div>
      ${lancesHtml(m.lances)}
      ${ro ? '' : `<button class="btn-link history-fix" onclick="openHistoryEntry(${i})">Corrigir</button>`}
    </article>`;
  }).join('');
}

function historyChipsHtml(log, totalCourts, filter, fn) {
  const courtsSeen = Math.max(totalCourts, ...log.map(m => m.court + 1), 1);
  if (courtsSeen < 2) return '';
  let html = `<div class="chips" role="group" aria-label="Filtrar por quadra"><button class="chip${filter < 0 ? ' on' : ''}" onclick="${fn}(-1)">Todas</button>`;
  for (let i = 0; i < courtsSeen; i++) html += `<button class="chip${filter === i ? ' on' : ''}" onclick="${fn}(${i})">Quadra ${i + 1}</button>`;
  return html + '</div>';
}

function renderHistory() {
  const box = document.getElementById('matchHistoryView');
  if (!box) return;
  const wins = gameLog.filter(m => m.result !== 'draw').length;
  const summary = gameLog.length ? `<p class="hint">${gameLog.length} jogo${gameLog.length > 1 ? 's' : ''} hoje · ${wins} com vencedor · ${gameLog.length - wins} empate${gameLog.length - wins === 1 ? '' : 's'}</p>` : '';
  box.innerHTML = `<section class="card"><h2 class="card-title">Histórico do dia</h2>${summary}
    ${historyChipsHtml(gameLog, courts.length, historyFilter, 'filterHistory')}
    <div class="history-list">${historyListHtml(gameLog, { filter: historyFilter, totalCourts: courts.length })}</div></section>`;
}

function openHistoryEntry(i) {
  const m = gameLog[i];
  if (!m) return;
  document.getElementById('playerActionTitle').textContent = `Jogo ${i + 1}: ${m.teamA} ${m.goalsA} × ${m.goalsB} ${m.teamB}`;
  document.getElementById('playerActionList').innerHTML = `
    <p class="action-subtitle">Corrigir muda só o placar e os pontos do ranking. Os times que já entraram depois continuam como estão.</p>
    <button class="action-option" onclick="editHistoryScore(${i})">✏️ Corrigir o placar</button>
    <button class="action-option" onclick="setHistoryResult(${i}, 'A')">Quem venceu foi ${escapeHtml(m.teamA)}</button>
    <button class="action-option" onclick="setHistoryResult(${i}, 'draw')">Foi empate</button>
    <button class="action-option" onclick="setHistoryResult(${i}, 'B')">Quem venceu foi ${escapeHtml(m.teamB)}</button>
    <hr class="modal-divider">
    <button class="action-option danger" onclick="deleteHistoryEntry(${i})">Apagar este jogo do histórico</button>`;
  document.getElementById('playerActionModal').classList.remove('hidden');
}

async function editHistoryScore(i) {
  closePlayerActionModal();
  const m = gameLog[i];
  const v = await uiPrompt(`Placar certo (${m.teamA} × ${m.teamB}), por exemplo 3x2:`, `${m.goalsA}x${m.goalsB}`);
  if (v === null) return;
  const parts = v.split(/[^0-9]+/).filter(Boolean).map(Number);
  if (parts.length !== 2) { uiAlert('Escreva os dois números, por exemplo 3x2.'); return; }
  m.goalsA = parts[0]; m.goalsB = parts[1];
  m.result = m.goalsA > m.goalsB ? 'A' : m.goalsB > m.goalsA ? 'B' : 'draw';
  renderHistory(); renderTabBadges(); saveState();
}

function setHistoryResult(i, r) {
  closePlayerActionModal();
  gameLog[i].result = r;
  renderHistory(); saveState();
}

async function deleteHistoryEntry(i) {
  closePlayerActionModal();
  if (!await uiConfirm(`Apagar o jogo ${i + 1} do histórico? Os pontos dele saem do ranking.`, { okText: 'Apagar', danger: true })) return;
  gameLog.splice(i, 1);
  renderHistory(); renderTabBadges(); saveState();
}

// --- Próximo jogo: quem fica e quem entra ---
/**
 * Pre-computes the next state (teams, queue, names) for a given result.
 * Operates on the active court with shared global queue.
 */
function computeNextState(result) {
  const court = activeCourt();
  const state = {
    result: result,
    courtIndex: activeCourtIndex,
    goalsA: court.goalsA,
    goalsB: court.goalsB,
    prevTeamA: court.nameA,
    prevTeamB: court.nameB,
    prevPlayersA: [...court.teamA],
    prevPlayersB: [...court.teamB]
  };

  // Times fixos: ninguém troca de time. Quem sai volta inteiro para a fila
  // e o próximo time da fila entra do jeito que está.
  if (isFixedMode()) {
    let queue = [...playerQueue];
    if (result === 'draw') {
      const leaving = Math.random() < 0.5 ? [court.teamA, court.teamB] : [court.teamB, court.teamA];
      queue = insertTeamInQueue(queue, [...leaving[0]]);
      queue = insertTeamInQueue(queue, [...leaving[1]]);
      state.nextTeamA = queue.splice(0, playersPerTeam);
      state.nextTeamB = queue.splice(0, playersPerTeam);
    } else {
      const winner = result === 'A' ? [...court.teamA] : [...court.teamB];
      const loser = result === 'A' ? [...court.teamB] : [...court.teamA];
      queue = insertTeamInQueue(queue, loser);
      state.nextTeamA = winner;
      state.nextTeamB = queue.splice(0, playersPerTeam);
    }
    state.nextQueue = queue;
    state.nextNameA = rosterNameFor(state.nextTeamA) || (result === 'B' ? court.nameB : court.nameA);
    state.nextNameB = rosterNameFor(state.nextTeamB) || 'Time sem nome';
    return state;
  }

  if (result === 'draw') {
    // Both teams out — shuffle among themselves and send to END of queue
    const matchPlayers = [...court.teamA, ...court.teamB];
    shuffleArray(matchPlayers);

    // Preserve FIFO: existing queue first, then the players who just played
    const tempQueue = [...playerQueue, ...matchPlayers];

    // Pull next 2 teams from the FRONT of the queue
    state.nextTeamA = tempQueue.splice(0, playersPerTeam);
    state.nextTeamB = tempQueue.splice(0, playersPerTeam);

    // Light star balancing — avoid 2+ stars on one team when other has 0
    const starSet = new Set(starPlayers);
    const starsA = state.nextTeamA.filter(p => starSet.has(p)).length;
    const starsB = state.nextTeamB.filter(p => starSet.has(p)).length;
    const diff = starsA - starsB;

    if (diff > 1) {
      // Team A has too many stars — swap star out for non-star from queue
      for (let att = 0; att < Math.ceil(diff / 2); att++) {
        const si = state.nextTeamA.findIndex(p => starSet.has(p));
        const ni = tempQueue.findIndex(p => !starSet.has(p));
        if (si !== -1 && ni !== -1) {
          const t = state.nextTeamA[si];
          state.nextTeamA[si] = tempQueue[ni];
          tempQueue[ni] = t;
        } else break;
      }
    } else if (diff < -1) {
      // Team B has too many stars — swap star out for non-star from queue
      for (let att = 0; att < Math.ceil(Math.abs(diff) / 2); att++) {
        const si = state.nextTeamB.findIndex(p => starSet.has(p));
        const ni = tempQueue.findIndex(p => !starSet.has(p));
        if (si !== -1 && ni !== -1) {
          const t = state.nextTeamB[si];
          state.nextTeamB[si] = tempQueue[ni];
          tempQueue[ni] = t;
        } else break;
      }
    }

    state.nextQueue = tempQueue;
    state.nextNameA = SIDE_LABELS.A;
    state.nextNameB = SIDE_LABELS.B;
  } else {
    const winner = result === 'A' ? [...court.teamA] : [...court.teamB];
    const loser = result === 'A' ? [...court.teamB] : [...court.teamA];

    // Loser goes to end of queue
    const tempQueue = [...playerQueue, ...loser];

    if (tempQueue.length >= playersPerTeam) {
      // Form balanced team from queue vs winner
      const newTeam = tempQueue.splice(0, playersPerTeam);
      const starSet = new Set(starPlayers);
      const winnerStars = winner.filter(p => starSet.has(p)).length;
      const newTeamStars = newTeam.filter(p => starSet.has(p)).length;
      const diff = newTeamStars - winnerStars;

      if (diff > 1) {
        for (let attempt = 0; attempt < Math.ceil(Math.abs(diff) / 2); attempt++) {
          const starIdx = newTeam.findIndex(p => starSet.has(p));
          const nonStarQueueIdx = tempQueue.findIndex(p => !starSet.has(p));
          if (starIdx !== -1 && nonStarQueueIdx !== -1) {
            const t = newTeam[starIdx];
            newTeam[starIdx] = tempQueue[nonStarQueueIdx];
            tempQueue[nonStarQueueIdx] = t;
          } else break;
        }
      } else if (diff < -1) {
        for (let attempt = 0; attempt < Math.ceil(Math.abs(diff) / 2); attempt++) {
          const nonStarIdx = newTeam.findIndex(p => !starSet.has(p));
          const starQueueIdx = tempQueue.findIndex(p => starSet.has(p));
          if (nonStarIdx !== -1 && starQueueIdx !== -1) {
            const t = newTeam[nonStarIdx];
            newTeam[nonStarIdx] = tempQueue[starQueueIdx];
            tempQueue[starQueueIdx] = t;
          } else break;
        }
      }

      state.nextTeamA = winner;
      state.nextTeamB = newTeam;
      state.nextQueue = tempQueue;
      state.nextNameA = SIDE_LABELS.A;
      state.nextNameB = SIDE_LABELS.B;
    } else {
      // Not enough for a full team
      const backPlayers = tempQueue.splice(0, tempQueue.length);
      state.nextTeamA = winner;
      state.nextTeamB = backPlayers.length === playersPerTeam ? backPlayers : loser;
      state.nextQueue = state.nextTeamB === loser ? [] : tempQueue;
      state.nextNameA = SIDE_LABELS.A;
      state.nextNameB = SIDE_LABELS.B;
    }
  }

  return state;
}
