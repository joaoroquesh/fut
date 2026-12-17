// ===========================================
// teams.js — Times rotativos ou fixos
// ===========================================
// Rotativo (padrão): quem perde volta para a fila e o próximo time sai da
// ordem da fila. Os times não têm nome, só a cor do lado da quadra.
// Fixo: cada time é sorteado uma vez, ganha um nome único e joga junto até o fim.

let teamMode = 'rotativo';   // 'rotativo' | 'fixo'
let teamNames = [];          // nomes digitados na configuração (modo fixo)
let fixedRosters = [];       // [{ name, players }] gravado no sorteio (modo fixo)

const SIDE_LABELS = { A: 'Laranja', B: 'Azul' };

function isFixedMode() { return teamMode === 'fixo'; }

function defaultTeamName(i) {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return 'Time ' + s;
}

function normTeamName(n) { return (n || '').trim().toLocaleLowerCase('pt-BR'); }

// Quantos times a configuração vai formar (pelo menos 2 por quadra)
function plannedTeamCount() {
  return Math.max(numCourts * 2, Math.floor(players.length / playersPerTeam));
}

// Nomes efetivos: o que foi digitado ou o padrão (Time A, Time B...)
function effectiveTeamNames(count) {
  const names = [];
  for (let i = 0; i < count; i++) {
    const typed = (teamNames[i] || '').trim();
    names.push(typed || defaultTeamName(i));
  }
  return names;
}

// Índices dos nomes repetidos (ignora maiúsculas e espaços)
function duplicateNameIndexes(names) {
  const seen = {};
  names.forEach((n, i) => {
    const k = normTeamName(n);
    (seen[k] = seen[k] || []).push(i);
  });
  const dup = new Set();
  Object.values(seen).forEach(idx => { if (idx.length > 1) idx.forEach(i => dup.add(i)); });
  return dup;
}

// Nome padrão que ainda não está em uso
function uniqueDefaultName(used) {
  const taken = new Set(used.map(normTeamName));
  for (let i = 0; ; i++) {
    const n = defaultTeamName(i);
    if (!taken.has(normTeamName(n))) return n;
  }
}

// Qual time fixo é este grupo de jogadores? (maioria dos jogadores)
function rosterNameFor(team) {
  if (!team || !team.length || !fixedRosters.length) return null;
  let best = null, bestHits = 0;
  fixedRosters.forEach(r => {
    const set = new Set(r.players);
    const hits = team.filter(p => set.has(p)).length;
    if (hits > bestHits) { best = r; bestHits = hits; }
  });
  return best && bestHits * 2 >= team.length ? best.name : null;
}

// Tamanho do começo da fila formado por times fixos completos
function namedQueuePrefixLength(queue) {
  let len = 0;
  for (let start = 0; start + playersPerTeam <= queue.length; start += playersPerTeam) {
    if (!rosterNameFor(queue.slice(start, start + playersPerTeam))) break;
    len = start + playersPerTeam;
  }
  return len;
}

// Coloca um time inteiro no fim da fila. No modo fixo ele entra depois dos
// outros times completos e antes de quem está avulso, para não misturar times.
function insertTeamInQueue(queue, team) {
  if (!isFixedMode()) return [...queue, ...team];
  const at = namedQueuePrefixLength(queue);
  return [...queue.slice(0, at), ...team, ...queue.slice(at)];
}

// Grava os times fixos a partir dos times sorteados
function buildFixedRosters(teams) {
  const names = effectiveTeamNames(teams.length);
  fixedRosters = [];
  teams.forEach((t, i) => {
    let name = names[i];
    if (fixedRosters.some(r => normTeamName(r.name) === normTeamName(name))) {
      name = uniqueDefaultName(fixedRosters.map(r => r.name).concat(names));
    }
    fixedRosters.push({ name, players: [...t] });
  });
}

// Refaz os times fixos depois de uma redistribuição, mantendo os nomes em ordem
function rebuildRostersFromCurrent() {
  if (!isFixedMode()) return;
  const oldNames = fixedRosters.map(r => r.name);
  const teams = [];
  courts.forEach(c => { if (c.teamA) teams.push(c.teamA); if (c.teamB) teams.push(c.teamB); });
  for (let s = 0; s + playersPerTeam <= playerQueue.length; s += playersPerTeam) {
    teams.push(playerQueue.slice(s, s + playersPerTeam));
  }
  fixedRosters = teams.map((t, i) => ({ name: oldNames[i] || null, players: [...t] }));
  fixedRosters.forEach(r => {
    if (!r.name) r.name = uniqueDefaultName(fixedRosters.map(x => x.name).filter(Boolean));
  });
  applyCourtLabels();
}

// Atualiza o nome mostrado em cada lado das quadras
function applyCourtLabels() {
  courts.forEach(court => {
    if (isFixedMode()) {
      court.nameA = rosterNameFor(court.teamA) || court.nameA;
      court.nameB = rosterNameFor(court.teamB) || court.nameB;
    } else {
      court.nameA = SIDE_LABELS.A;
      court.nameB = SIDE_LABELS.B;
    }
  });
}

// --- Configuração (tela inicial) ---

function setTeamMode(mode) {
  teamMode = mode === 'fixo' ? 'fixo' : 'rotativo';
  renderTeamNameInputs();
  clearError();
  saveState();
}

function onTeamNameInput(i, value) {
  teamNames[i] = value;
  markDuplicateNames();
}

function onTeamNameChange(i, value) {
  teamNames[i] = value.trim();
  markDuplicateNames();
  saveState();
}

function markDuplicateNames() {
  const inputs = document.querySelectorAll('#teamNamesSection .team-name-input');
  const names = effectiveTeamNames(inputs.length);
  const dup = duplicateNameIndexes(names);
  inputs.forEach((el, i) => el.classList.toggle('is-dup', dup.has(i)));
  const msg = document.getElementById('teamNamesError');
  if (msg) msg.classList.toggle('hidden', dup.size === 0);
  return dup.size === 0;
}

// Antes do sorteio: confere se cada time tem um nome diferente
function validateTeamNames() {
  if (!isFixedMode()) return true;
  const dup = duplicateNameIndexes(effectiveTeamNames(plannedTeamCount()));
  if (dup.size > 0) {
    showError('Cada time precisa de um nome diferente.');
    markDuplicateNames();
    return false;
  }
  return true;
}

function renderTeamNameInputs() {
  const section = document.getElementById('teamNamesSection');
  const hint = document.getElementById('teamModeHint');
  document.querySelectorAll('.team-mode-option').forEach(b => {
    const on = b.dataset.mode === teamMode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  if (hint) {
    hint.textContent = isFixedMode()
      ? 'Cada time é sorteado uma vez e joga junto até o fim. Dê um nome diferente para cada um.'
      : 'Quem perde volta para a fila e o próximo time sai da ordem de chegada. Os times não têm nome.';
  }
  if (!section) return;
  if (!isFixedMode()) {
    section.classList.add('hidden');
    section.innerHTML = '';
    return;
  }
  section.classList.remove('hidden');
  const count = plannedTeamCount();
  let html = '<div class="team-names-grid">';
  for (let i = 0; i < count; i++) {
    const value = teamNames[i] || '';
    html += `<input type="text" class="team-name-input" maxlength="24" autocomplete="off"
      aria-label="Nome do ${i + 1}º time" placeholder="${escapeHtml(defaultTeamName(i))}"
      value="${escapeHtml(value)}"
      oninput="onTeamNameInput(${i}, this.value)" onchange="onTeamNameChange(${i}, this.value)">`;
  }
  html += '</div>';
  html += `<p class="hint">${count} times com os jogadores de agora. Se deixar em branco, fica ${escapeHtml(defaultTeamName(0))}, ${escapeHtml(defaultTeamName(1))} e assim por diante.</p>`;
  html += '<p id="teamNamesError" class="field-error hidden">Tem nome repetido. Cada time precisa de um nome diferente.</p>';
  section.innerHTML = html;
  markDuplicateNames();
}
