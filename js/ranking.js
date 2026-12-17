// ===========================================
// ranking.js — Pontos por pessoa (vitória e empate) a partir do histórico
// ===========================================

let rankingView = 'pessoas'; // 'pessoas' | 'times'

// Função pura: serve para quem organiza e para quem só assiste
function computeRanking(log, pw, pd) {
  const map = new Map();
  const row = name => {
    if (!map.has(name)) map.set(name, { name, j: 0, v: 0, e: 0, d: 0, pts: 0 });
    return map.get(name);
  };
  (log || []).forEach(m => {
    const sides = [['A', m.playersA || []], ['B', m.playersB || []]];
    sides.forEach(([side, list]) => list.forEach(p => {
      const r = row(p);
      r.j++;
      if (m.result === 'draw') { r.e++; r.pts += pd; }
      else if (m.result === side) { r.v++; r.pts += pw; }
      else r.d++;
    }));
  });
  return sortRanking([...map.values()]);
}

function computeTeamRanking(log, pw, pd) {
  const map = new Map();
  const row = name => {
    if (!map.has(name)) map.set(name, { name, j: 0, v: 0, e: 0, d: 0, pts: 0, gp: 0, gc: 0 });
    return map.get(name);
  };
  (log || []).forEach(m => {
    const a = row(m.teamA), b = row(m.teamB);
    a.j++; b.j++;
    a.gp += m.goalsA || 0; a.gc += m.goalsB || 0;
    b.gp += m.goalsB || 0; b.gc += m.goalsA || 0;
    if (m.result === 'draw') { a.e++; b.e++; a.pts += pd; b.pts += pd; }
    else if (m.result === 'A') { a.v++; b.d++; a.pts += pw; }
    else { b.v++; a.d++; b.pts += pw; }
  });
  return sortRanking([...map.values()]);
}

// Desempate: pontos, vitórias, menos jogos, nome
function sortRanking(rows) {
  return rows.sort((x, y) => y.pts - x.pts || y.v - x.v || x.j - y.j || x.name.localeCompare(y.name, 'pt-BR'));
}

function rankingTableHtml(rows, opts = {}) {
  if (!rows.length) return '<p class="history-empty">O ranking aparece quando o primeiro jogo for encerrado.</p>';
  let pos = 0, prevKey = null;
  const body = rows.map((r, i) => {
    const key = `${r.pts}|${r.v}|${r.j}`;
    if (key !== prevKey) pos = i + 1;
    prevKey = key;
    const medal = pos === 1 ? ' gold' : pos === 2 ? ' silver' : pos === 3 ? ' bronze' : '';
    const star = opts.stars && opts.stars.includes(r.name) ? '⭐ ' : '';
    return `<tr><td class="rk-pos${medal}">${pos}</td><td class="rk-name">${star}${escapeHtml(r.name)}</td><td>${r.j}</td><td>${r.v}</td><td>${r.e}</td><td>${r.d}</td><td class="rk-pts">${r.pts}</td></tr>`;
  }).join('');
  return `<div class="rk-wrap"><table class="rk-table">
    <thead><tr><th scope="col" aria-label="Posição">#</th><th scope="col">${opts.teams ? 'Time' : 'Jogador'}</th><th scope="col" title="Jogos">J</th><th scope="col" title="Vitórias">V</th><th scope="col" title="Empates">E</th><th scope="col" title="Derrotas">D</th><th scope="col" title="Pontos">Pts</th></tr></thead>
    <tbody>${body}</tbody></table></div>
    <p class="hint">J jogos · V vitórias · E empates · D derrotas · Pts pontos</p>`;
}

function setRankingView(v) { rankingView = v; renderRanking(); }

function adjustPoints(which, delta) {
  if (which === 'win') pointsWin = Math.max(0, Math.min(10, pointsWin + delta));
  else pointsDraw = Math.max(0, Math.min(10, pointsDraw + delta));
  renderRanking();
  saveState();
}

async function clearDayHistory() {
  if (!gameLog.length) return;
  if (!await uiConfirm(`Zerar o histórico e o ranking? Os ${gameLog.length} jogos de hoje saem da lista. Os times e a fila continuam como estão.`, { okText: 'Zerar', danger: true })) return;
  gameLog = [];
  renderMatchScreen();
  saveState();
}

function renderRanking() {
  const box = document.getElementById('matchRankingView');
  if (!box) return;
  const showTeams = isFixedMode() && rankingView === 'times';
  const rows = showTeams ? computeTeamRanking(gameLog, pointsWin, pointsDraw) : computeRanking(gameLog, pointsWin, pointsDraw);
  const toggle = isFixedMode() ? `<div class="chips" role="group" aria-label="Ver ranking de">
      <button class="chip${!showTeams ? ' on' : ''}" onclick="setRankingView('pessoas')">Jogadores</button>
      <button class="chip${showTeams ? ' on' : ''}" onclick="setRankingView('times')">Times</button></div>` : '';
  box.innerHTML = `<section class="card">
      <h2 class="card-title">Ranking do dia</h2>
      <p class="hint">${gameLog.length ? `Conta ${gameLog.length} jogo${gameLog.length > 1 ? 's' : ''} encerrado${gameLog.length > 1 ? 's' : ''}.` : ''} Cada jogador ganha os pontos do resultado do time em que jogou.</p>
      ${toggle}
      ${rankingTableHtml(rows, { teams: showTeams, stars: starPlayers })}
    </section>
    <section class="card">
      <h2 class="card-title">Quanto vale cada resultado</h2>
      <div class="config-grid">
        <div class="config-section"><label>Vitória</label>
          <div class="number-control"><button aria-label="Menos pontos por vitória" onclick="adjustPoints('win', -1)">−</button><span>${pointsWin}</span><button aria-label="Mais pontos por vitória" onclick="adjustPoints('win', 1)">+</button></div></div>
        <div class="config-section"><label>Empate</label>
          <div class="number-control"><button aria-label="Menos pontos por empate" onclick="adjustPoints('draw', -1)">−</button><span>${pointsDraw}</span><button aria-label="Mais pontos por empate" onclick="adjustPoints('draw', 1)">+</button></div></div>
      </div>
      <p class="hint">Derrota vale 0. Mudar aqui recalcula o ranking inteiro.</p>
      ${gameLog.length ? '<button class="btn-link btn-link-danger owner-only" onclick="clearDayHistory()">Zerar histórico e ranking</button>' : ''}
    </section>`;
}
