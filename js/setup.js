// ===========================================
// setup.js — Tela de configuração e sorteio
// ===========================================

function sameName(a, b) { return normTeamName(a) === normTeamName(b); }
function findPlayer(name) { return players.find(p => sameName(p, name)); }

// Onde a pessoa está depois do sorteio: 'quadra', 'fila', 'banco' ou null
function whereIs(name) {
  if (courts.some(c => (c.teamA || []).includes(name) || (c.teamB || []).includes(name))) return 'quadra';
  if (playerQueue.includes(name)) return 'fila';
  if (inactivePlayers.includes(name)) return 'banco';
  return null;
}

// Check-in: quando alguém já foi marcado como presente, só quem chegou entra no sorteio e na fila
function checkinActive() { return arrived.length > 0; }
function isHere(name) { return arrived.includes(name); }
// Depois do sorteio, quem entra na lista vai para o fim da fila (com check-in, só depois de chegar)
function queueIfHere(name) {
  if (!draftStarted || playerQueue.includes(name) || whereIs(name)) return;
  if (checkinActive() && !isHere(name)) return;
  playerQueue.push(name);
}
function toggleArrived(name) {
  const snap = undoSnapshot();
  if (isHere(name)) {
    if (draftStarted && whereIs(name) === 'quadra') {
      arrived = arrived.filter(n => n !== name);
      offerUndo(`${name} desmarcado (continua em quadra)`, snap);
    } else {
      arrived = arrived.filter(n => n !== name);
      if (draftStarted) playerQueue = playerQueue.filter(n => n !== name);
      offerUndo(`${name}: chegada desmarcada`, snap);
    }
  } else {
    arrived.push(name);
    queueIfHere(name);
    offerUndo(draftStarted ? `${name} chegou e foi para a fila` : `${name} chegou`, snap);
  }
  rerenderPeople();
  if (draftStarted && courts.length && typeof renderMatchScreen === 'function') { renderTeamsScreen(); renderMatchScreen(); }
  saveState();
}
// Durante o jogo: quem estava na lista chegou agora e vai para o fim da fila
function arriveNow(name) {
  const snap = undoSnapshot();
  if (!isHere(name)) arrived.push(name);
  if (draftStarted && !whereIs(name)) playerQueue.push(name);
  rerenderPeople();
  if (draftStarted && courts.length) { renderTeamsScreen(); renderMatchScreen(); }
  saveState();
  offerUndo(`${name} chegou e foi para a fila`, snap);
}
function arrivedHintHtml() {
  const n = players.filter(isHere).length;
  if (!n) return `<p class="hint arr-hint">Para sortear só com quem já está no local, toque em "chegou?" ao lado de cada nome. Sem ninguém marcado, o sorteio usa a lista toda.</p>`;
  const per = playersPerTeam * 2;
  const quadras = Math.floor(n / per);
  let t = `<strong>Chegaram ${n} de ${players.length}.</strong> Só quem chegou entra no sorteio e na fila.`;
  if (quadras < 1) t += ` Faltam ${per - n} para o primeiro jogo.`;
  else {
    const falta = (quadras + 1) * per - n;
    t += ` Dá para ${quadras} quadra${quadras > 1 ? 's' : ''}. Com mais ${falta} dá para ${quadras + 1}.`;
  }
  return `<p class="arr-summary">${t}</p>`;
}

function addPlayer() {
  const input = document.getElementById('playerName');
  const name = input.value.trim();
  if (!name) return;
  if (findPlayer(name)) {
    showError(`${findPlayer(name)} já está na lista`);
    return;
  }
  players.push(name);
  queueIfHere(name);   // depois do sorteio, entra no fim da fila
  input.value = '';
  input.focus();
  renderPlayerList();
  clearError();
  saveState();
}

// Tira da lista (e da fila ou do banco, se já sorteou). Quem está em quadra sai pela tela do jogo.
function dropPlayer(name) {
  players = players.filter(p => p !== name);
  starPlayers = starPlayers.filter(p => p !== name);
  playerQueue = playerQueue.filter(p => p !== name);
  inactivePlayers = inactivePlayers.filter(p => p !== name);
  delete payments[name];
  arrived = arrived.filter(p => p !== name);
}

function removePlayer(name) {
  if (draftStarted && whereIs(name) === 'quadra') {
    uiAlert(`${name} está jogando agora. Para tirar, segure o nome na tela do jogo.`);
    return;
  }
  const snap = undoSnapshot();
  dropPlayer(name);
  renderPlayerList();
  saveState();
  offerUndo(`${name} saiu da lista`, snap);
}

function renderPlayerList() {
  const container = document.getElementById('playerList');
  const fromLink = new Set(linkActions.filter(a => a.tipo === 'entrar' && !a.undone && !a.ignorado).map(a => a.nome));
  container.innerHTML = players.map((p, i) => {
    const isStar = starPlayers.includes(p);
    const where = draftStarted ? whereIs(p) : null;
    const tags = [];
    if (fromLink.has(p)) tags.push('pelo link');
    if (where === 'quadra') tags.push('em quadra');
    if (where === 'banco') tags.push('no banco');
    return `<div class="prow${isStar ? ' is-star' : ''}">
      <span class="ppos">${i + 1}</span>
      <button class="pname" onclick="toggleStar('${escapeJs(p)}')" aria-label="${escapeHtml(p)}: marcar ou desmarcar craque">
        <span class="pname-text">${isStar ? '⭐ ' : ''}${escapeHtml(p)}</span>
        ${tags.map(t => `<span class="ptag">${t}</span>`).join('')}
      </button>
      <button class="arr-pill ${isHere(p) ? 'arr-on' : 'arr-off'}" aria-label="${isHere(p) ? escapeHtml(p) + ' chegou. Desmarcar' : 'Marcar que ' + escapeHtml(p) + ' chegou'}" onclick="toggleArrived('${escapeJs(p)}')">${isHere(p) ? 'chegou ✓' : 'chegou?'}</button>
      ${payOn ? payPillHtml(p) : ''}
      <button class="pmore" aria-label="Mais opções de ${escapeHtml(p)}" onclick="openListPlayerMenu('${escapeJs(p)}')">⋯</button>
    </div>`;
  }).join('');

  const arrBox = document.getElementById('arrSummary');
  if (arrBox) arrBox.innerHTML = players.length ? arrivedHintHtml() : '';

  const sum = document.getElementById('paySummary');
  if (sum) sum.innerHTML = payOn && players.length ? paySummaryHtml() : '';
  if (typeof renderPayMath === 'function') renderPayMath();

  // Update player count with team math
  const countEl = document.getElementById('playerCount');
  if (countEl) {
    if (players.length > 0) {
      const numTeams = Math.floor(players.length / playersPerTeam);
      const sobra = players.length % playersPerTeam;
      let text = `${players.length} jogador${players.length !== 1 ? 'es' : ''}`;

      if (numTeams >= 2) {
        text += ` · ${numTeams} times`;
        if (sobra > 0) text += ` + ${sobra} avulso${sobra !== 1 ? 's' : ''}`;
        if (numCourts > 1) {
          const possibleCourts = Math.floor(numTeams / 2);
          text += possibleCourts < numCourts
            ? ` · ${possibleCourts}/${numCourts} quadras`
            : ` · ${numCourts} quadras`;
        }
      }

      const starCount = starPlayers.filter(s => players.includes(s)).length;
      if (starCount > 0) {
        text += ` · ⭐ ${starCount}`;
      }
      countEl.textContent = text;
    } else {
      countEl.textContent = '';
    }
  }

  // No modo de times fixos, a quantidade de nomes acompanha os jogadores
  if (typeof isFixedMode === 'function' && isFixedMode()) {
    const shown = document.querySelectorAll('#teamNamesSection .team-name-input').length;
    if (shown !== plannedTeamCount()) renderTeamNameInputs();
  }
  if (typeof renderListExtras === 'function') renderListExtras();
}

// --- Bulk Import ---

function toggleBulkImport() {
  const section = document.getElementById('bulkImportSection');
  section.classList.toggle('hidden');
  if (!section.classList.contains('hidden')) {
    document.getElementById('bulkImportText').focus();
  }
}

function processBulkImport() {
  const textarea = document.getElementById('bulkImportText');
  const text = textarea.value;
  if (!text.trim()) return;

  const names = text.split('\n')
    .map(n => {
      let cleaned = n.trim();
      cleaned = cleaned.replace(/^\d+[\.\)\-\s]\s*/, '');     // "1.", "2)", "3-"
      cleaned = cleaned.replace(/^[\-\u2013\u2014]+\s*/, '');  // leading hyphens/dashes
      cleaned = cleaned.replace(/\s*\([^)]*\)/g, '');          // text in parentheses
      cleaned = cleaned.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu, '');  // emojis + skin tones + flags
      return cleaned.trim();
    })
    .filter(n => n.length > 0);

  let added = 0;
  names.forEach(name => {
    if (!findPlayer(name)) {
      players.push(name);
      queueIfHere(name);
      added++;
    }
  });

  textarea.value = '';
  document.getElementById('bulkImportSection').classList.add('hidden');
  renderPlayerList();
  clearError();
  if (added > 0) {
    saveState();
  }
}

// --- Draft ---

function startDraft() {
  const minPlayers = playersPerTeam * numCourts * 2;
  const pool = checkinActive() ? players.filter(isHere) : [...players];
  if (checkinActive() && pool.length < minPlayers) {
    showError(`Chegaram ${pool.length}. Para ${numCourts > 1 ? numCourts + ' quadras' : 'começar'} precisa de ${minPlayers} (${playersPerTeam} por time). Marque quem chegou ou diminua os jogadores por time.`);
    return;
  }
  if (pool.length < minPlayers) {
    if (numCourts > 1) {
      showError(`Precisa de pelo menos ${minPlayers} jogadores (${playersPerTeam} × ${numCourts * 2} times)`);
    } else {
      showError(`Precisa de pelo menos ${minPlayers} jogadores (${playersPerTeam} por time × 2 times)`);
    }
    return;
  }

  if (!validateTeamNames()) return;

  // Use balanced distribution across ALL teams (including queue teams)
  const mix = prioritizeArrival ? arrivalMixFactor / 100 : -1;
  const { teams, remaining } = balancedDistribute(pool, starPlayers, playersPerTeam, mix);

  if (teams.length < numCourts * 2) {
    showError(`Não há jogadores suficientes para formar ${numCourts} jogo${numCourts > 1 ? 's' : ''}`);
    return;
  }

  // Histórico e ranking valem para o dia: um sorteio novo horas depois começa do zero
  const lastGame = gameLog.length ? gameLog[gameLog.length - 1].at : null;
  if (lastGame && Date.now() - lastGame > 10 * 3600 * 1000) { gameLog = []; scorers = []; }

  // Create courts
  courts = [];
  for (let i = 0; i < numCourts; i++) {
    const court = createCourt(i);
    court.teamA = teams[i * 2];
    court.teamB = teams[i * 2 + 1];
    courts.push(court);
  }

  // Times fixos ganham nome; times rotativos ficam só com a cor do lado
  if (isFixedMode()) {
    buildFixedRosters(teams);
  } else {
    fixedRosters = [];
  }
  applyCourtLabels();

  // Queue: remaining virtual teams flattened + leftover players
  playerQueue = [...teams.slice(numCourts * 2).flat(), ...remaining];

  activeCourtIndex = 0;
  draftStarted = true;
  gameStarted = false;

  renderTeamsScreen();
  showScreen('screen-teams');
  saveState();
}

function renderTeamsScreen() {
  const container = document.getElementById('teamsDisplay');
  let html = '';

  courts.forEach((court, i) => {
    if (courts.length > 1) {
      html += `<div class="court-heading">Quadra ${i + 1}</div>`;
    }
    html += '<div class="teams-pair">';
    html += renderTeamCard(court.nameA, court.teamA, 'a');
    html += renderTeamCard(court.nameB, court.teamB, 'b');
    html += '</div>';
  });

  container.innerHTML = html;

  const queueContainer = document.getElementById('queueDisplay');
  if (playerQueue.length > 0) {
    let qhtml = `<h3>Fila de espera <span class="count">${playerQueue.length}</span></h3>`;
    qhtml += renderQueueGroups((p, i) => {
      const isStar = starPlayers.includes(p);
      return `<div class="queue-player-item"><span class="queue-player-pos">${i + 1}</span><span class="qname">${isStar ? '⭐ ' : ''}${escapeHtml(p)}</span></div>`;
    });
    queueContainer.innerHTML = qhtml;
  } else {
    queueContainer.innerHTML = '';
  }
}

// --- Arrival Priority ---

function toggleArrivalPriority(checked) {
  prioritizeArrival = checked;
  document.getElementById('mixSliderSection').classList.toggle('hidden', !checked);
  saveState();
}

// Agrupa a fila em blocos do tamanho de um time, com um rótulo em cada bloco
function queueGroupLabel(g, size, chunk) {
  if (size < playersPerTeam) return `Esperando completar (${size}/${playersPerTeam})`;
  const name = isFixedMode() ? rosterNameFor(chunk) : null;
  if (name) return g === 0 ? `Próximo · ${escapeHtml(name)}` : escapeHtml(name);
  return g === 0 ? 'Próximo time' : `${g + 1}º time da fila`;
}

function renderQueueGroups(itemHtml) {
  let html = '';
  for (let start = 0, g = 0; start < playerQueue.length; start += playersPerTeam, g++) {
    const chunk = playerQueue.slice(start, start + playersPerTeam);
    html += `<div class="queue-group${g === 0 ? ' is-next' : ''}">
      <div class="queue-group-label">${queueGroupLabel(g, chunk.length, chunk)}</div>
      ${chunk.map((p, k) => itemHtml(p, start + k)).join('')}
    </div>`;
  }
  return html;
}

function renderTeamCard(title, teamPlayers, side) {
  return `
    <div class="team-card side-${side || 'a'}">
      <h3><span class="team-dot"></span>${escapeHtml(title)}</h3>
      <div class="players">
        ${teamPlayers.map(p => {
          const isStar = starPlayers.includes(p);
          return `<span class="${isStar ? 'is-star' : ''}">${isStar ? '⭐ ' : ''}${escapeHtml(p)}</span>`;
        }).join('')}
      </div>
    </div>
  `;
}
