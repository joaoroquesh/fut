// ===========================================
// state.js — Estado global e persistência
// ===========================================

// Quem abre o link de edição guarda o jogo à parte, sem mexer no racha deste celular
const EDIT_CODE = (() => {
  try { const c = new URLSearchParams(location.search).get('editar'); return c ? c.trim().toUpperCase() : null; } catch (e) { return null; }
})();
const STATE_KEY = EDIT_CODE ? 'futEditor_' + EDIT_CODE : 'futDaGalera';
if (EDIT_CODE) document.documentElement.classList.add('editor-mode');

// Global state (shared across courts)
let players = [];
let playersPerTeam = 6;
let gameTimeMinutes = 7;
let numCourts = 1;
let playerQueue = [];
let draftStarted = false;
let starPlayers = [];

// Courts (each court has its own match state)
let courts = [];
let activeCourtIndex = 0;

// Swap mode
let swapSource = null;

// Long-press
let longPressTimer = null;
let longPressTriggered = false;

// Match config temp state
let tempPlayersPerTeam = null;
let tempGameTime = null;
let tempGoalsPerMatch = null;

// Pending result (pre-computed for confirmation modal)
let pendingResult = null;

// Sprint 1: new configs
let goalsPerMatch = 0; // 0 = no limit
let courtNames = []; // [{nameA, nameB}] per court
let inactivePlayers = [];
let prioritizeArrival = false;
let arrivalMixFactor = 70; // 0-100 slider

// Pontos do ranking
let pointsWin = 3;
let pointsDraw = 1;

// Todos os jogos encerrados do dia, de todas as quadras (histórico e ranking)
let gameLog = [];

// Etapa 1: pagamento, lista aberta pelo link e o que foi feito por quem só tem o link de ver
let payOn = true;            // controlar quem pagou
let pricePerson = 15;        // quanto cada um paga (R$)
let priceHour = 0;           // quanto custa a hora de uma quadra (R$); 0 = não informado
let payments = {};           // nome -> 'aconfirmar' | 'pago' (sem nada = não pagou)
let listOpen = true;         // quem tem o link de ver pode entrar na lista
let linkActions = [];        // [{ id, tipo, nome, quem, at, undone, ignorado, prev }]
let scorers = [];           // gols e assistências do dia: [{ id, at, court, name, tipo: 'gol' | 'assist' }]
const POINTS_GOAL = 2, POINTS_ASSIST = 1;
let arrived = [];           // quem já chegou no local (check-in); vazio = sorteio com a lista toda
let pedidoSeq = 0;           // último pedido do link já aplicado
let gameStarted = false;     // já apertaram "Começar o jogo" depois do sorteio

// --- Court factory ---

function createCourt(index) {
  return {
    id: index,
    teamA: null,
    teamB: null,
    nameA: 'Time A',
    nameB: 'Time B',
    goalsA: 0,
    goalsB: 0,
    matchHistory: [],
    timerSeconds: gameTimeMinutes * 60,
    timerRunning: false,
    timerEndsAt: null,   // quando o relógio chega a zero (enquanto corre)
    startedAt: null,     // quando este jogo da quadra começou
    endedAt: null,       // quando o tempo acabou (para o aviso de fim de tempo)
    ended: false
  };
}

function activeCourt() {
  return courts[activeCourtIndex];
}

// --- Persistence ---

function serializeState() {
  return {
    version: 2,
    players,
    playersPerTeam,
    gameTimeMinutes,
    numCourts,
    playerQueue,
    draftStarted,
    starPlayers,
    activeCourtIndex,
    courts: courts.map(c => ({
      id: c.id,
      teamA: c.teamA,
      teamB: c.teamB,
      nameA: c.nameA,
      nameB: c.nameB,
      goalsA: c.goalsA,
      goalsB: c.goalsB,
      matchHistory: c.matchHistory,
      timerSeconds: c.timerSeconds,
      timerRunning: c.timerRunning,
      timerEndsAt: c.timerEndsAt,
      startedAt: c.startedAt,
      endedAt: c.endedAt || null,
      ended: c.ended
    })),
    currentScreen: document.querySelector('.screen.active')?.id || 'screen-setup',
    goalsPerMatch,
    courtNames,
    inactivePlayers,
    prioritizeArrival,
    arrivalMixFactor,
    teamMode,
    teamNames,
    fixedRosters,
    pointsWin,
    pointsDraw,
    gameLog,
    payOn,
    pricePerson,
    priceHour,
    payments,
    listOpen,
    linkActions,
    pedidoSeq,
    arrived,
    scorers,
    gameStarted
  };
}

function saveState() {
  store.setItem(STATE_KEY, JSON.stringify(serializeState()));
}

function loadState() {
  const raw = store.getItem(STATE_KEY);
  if (!raw) return false;

  try {
    const state = JSON.parse(raw);

    // Detect v1 (no version field) vs v2
    if (!state.version || state.version < 2) {
      return loadStateV1(state);
    }

    return loadStateV2(state);
  } catch (e) {
    return false;
  }
}

function loadStateV1(state) {
  // Migration from v1 (flat structure) to v2 (courts)
  players = state.players || [];
  playersPerTeam = state.playersPerTeam || 6;
  gameTimeMinutes = state.gameTimeMinutes || 7;
  numCourts = 1;
  playerQueue = state.playerQueue || [];
  draftStarted = state.draftStarted || false;
  starPlayers = state.starPlayers || [];
  activeCourtIndex = 0;

  // Create single court from v1 data
  courts = [];
  if (draftStarted && state.currentTeamA && state.currentTeamB) {
    const court = createCourt(0);
    court.teamA = state.currentTeamA;
    court.teamB = state.currentTeamB;
    court.nameA = state.teamNameA || 'Time A';
    court.nameB = state.teamNameB || 'Time B';
    court.matchHistory = state.matchHistory || [];
    courts = [court];
    gameLog = court.matchHistory.map(m => ({ ...m, court: 0, at: null }));
    applyCourtLabels();
  }

  // Update UI
  document.getElementById('playersPerTeam').textContent = playersPerTeam;
  document.getElementById('gameTime').textContent = gameTimeMinutes;
  const numCourtsEl = document.getElementById('numCourts');
  if (numCourtsEl) numCourtsEl.textContent = numCourts;
  renderPlayerList();

  if (draftStarted && courts.length > 0) {
    renderTeamsScreen();
    const screen = state.currentScreen;
    if (screen === 'screen-match') {
      resetTimerState();
      renderMatchScreen();
      showScreen('screen-match');
      showMatchTab('game');
    } else {
      showScreen('screen-teams');
    }
  }

  // Save as v2 immediately to complete migration
  saveState();
  return true;
}

function loadStateV2(state) {
  players = state.players || [];
  playersPerTeam = state.playersPerTeam || 6;
  gameTimeMinutes = state.gameTimeMinutes || 7;
  numCourts = state.numCourts || 1;
  playerQueue = state.playerQueue || [];
  draftStarted = state.draftStarted || false;
  starPlayers = state.starPlayers || [];
  activeCourtIndex = state.activeCourtIndex || 0;
  goalsPerMatch = state.goalsPerMatch || 0;
  courtNames = state.courtNames || [];
  inactivePlayers = state.inactivePlayers || [];
  prioritizeArrival = state.prioritizeArrival || false;
  arrivalMixFactor = state.arrivalMixFactor != null ? state.arrivalMixFactor : 70;
  teamMode = state.teamMode === 'fixo' ? 'fixo' : 'rotativo';
  teamNames = state.teamNames || [];
  fixedRosters = state.fixedRosters || [];
  pointsWin = state.pointsWin != null ? state.pointsWin : 3;
  pointsDraw = state.pointsDraw != null ? state.pointsDraw : 1;
  payOn = state.payOn !== false;
  if (state.pricePerson != null) pricePerson = state.pricePerson;
  if (state.priceHour != null) priceHour = state.priceHour;
  payments = state.payments || {};
  listOpen = state.listOpen !== false;
  linkActions = state.linkActions || [];
  pedidoSeq = state.pedidoSeq || 0;
  arrived = Array.isArray(state.arrived) ? state.arrived : [];
  scorers = Array.isArray(state.scorers) ? state.scorers : [];
  gameStarted = state.gameStarted != null ? !!state.gameStarted : (!!state.draftStarted && state.currentScreen === 'screen-match');

  // Restore courts
  courts = (state.courts || []).map(c => {
    const court = createCourt(c.id);
    court.teamA = c.teamA;
    court.teamB = c.teamB;
    court.nameA = c.nameA || 'Time A';
    court.nameB = c.nameB || 'Time B';
    court.goalsA = c.goalsA || 0;
    court.goalsB = c.goalsB || 0;
    court.matchHistory = c.matchHistory || [];
    court.timerSeconds = c.timerSeconds != null ? c.timerSeconds : gameTimeMinutes * 60;
    court.startedAt = c.startedAt || null;
    court.endedAt = c.endedAt || null;
    court.ended = !!c.ended;
    // Relógio que estava correndo continua; se acabou com o app fechado, fica como encerrado
    if (c.timerRunning && c.timerEndsAt) {
      if (c.timerEndsAt > Date.now()) {
        court.timerRunning = true;
        court.timerEndsAt = c.timerEndsAt;
      } else {
        court.timerSeconds = 0;
        court.endedAt = c.timerEndsAt;
        court.ended = true;
      }
    }
    return court;
  });

  // Histórico único; versões antigas guardavam um por quadra
  if (Array.isArray(state.gameLog)) {
    gameLog = state.gameLog;
  } else {
    gameLog = [];
    courts.forEach((c, ci) => (c.matchHistory || []).forEach(m => gameLog.push({ ...m, court: ci, at: null })));
  }

  applyCourtLabels();

  // Clamp activeCourtIndex
  if (activeCourtIndex >= courts.length) {
    activeCourtIndex = Math.max(0, courts.length - 1);
  }

  // Update UI
  document.getElementById('playersPerTeam').textContent = playersPerTeam;
  document.getElementById('gameTime').textContent = gameTimeMinutes;
  const numCourtsEl = document.getElementById('numCourts');
  if (numCourtsEl) numCourtsEl.textContent = numCourts;
  const gpmEl = document.getElementById('goalsPerMatch');
  if (gpmEl) gpmEl.textContent = goalsPerMatch === 0 ? '∞' : goalsPerMatch;
  const paEl = document.getElementById('prioritizeArrival');
  if (paEl) paEl.checked = prioritizeArrival;
  const mixSection = document.getElementById('mixSliderSection');
  if (mixSection) mixSection.classList.toggle('hidden', !prioritizeArrival);
  const mixSlider = document.getElementById('arrivalMixSlider');
  if (mixSlider) mixSlider.value = arrivalMixFactor;
  const mixLabel = document.getElementById('mixValueLabel');
  if (mixLabel) mixLabel.textContent = arrivalMixFactor + '%';
  const payEl = document.getElementById('payOn');
  if (payEl) payEl.checked = payOn;
  if (typeof syncPriceInputs === 'function') syncPriceInputs();
  if (typeof renderTeamNameInputs === 'function') renderTeamNameInputs();
  renderPlayerList();

  if (draftStarted && courts.length > 0) {
    renderTeamsScreen();
    const screen = state.currentScreen;
    if (screen === 'screen-match') {
      renderMatchScreen();
      showScreen('screen-match');
      showMatchTab('game');
      resumeTimersAfterLoad();
    } else {
      showScreen('screen-teams');
    }
  } else {
    showScreen(state.currentScreen === 'screen-list' ? 'screen-list' : 'screen-setup');
  }
  return true;
}

function clearAll() {
  // Clear all court timers
  courts.forEach(c => { c.timerRunning = false; });

  store.removeItem(STATE_KEY);
  store.removeItem('futWaiting');
  players = [];
  playerQueue = [];
  gameLog = [];
  courts = [];
  activeCourtIndex = 0;
  numCourts = 1;
  draftStarted = false;
  starPlayers = [];
  playersPerTeam = 6;
  gameTimeMinutes = 7;
  goalsPerMatch = 0;
  courtNames = [];
  teamMode = 'rotativo';
  teamNames = [];
  fixedRosters = [];
  inactivePlayers = [];
  prioritizeArrival = false;
  arrivalMixFactor = 70;
  pointsWin = 3;
  pointsDraw = 1;
  payOn = true;
  payments = {};
  listOpen = true;
  linkActions = [];
  arrived = [];
  scorers = [];
  gameStarted = false;
  const payEl = document.getElementById('payOn');
  if (payEl) payEl.checked = true;
  if (typeof syncPriceInputs === 'function') syncPriceInputs();
  document.getElementById('playersPerTeam').textContent = '6';
  document.getElementById('gameTime').textContent = '7';
  const numCourtsEl = document.getElementById('numCourts');
  if (numCourtsEl) numCourtsEl.textContent = '1';
  const gpmEl = document.getElementById('goalsPerMatch');
  if (gpmEl) gpmEl.textContent = '∞';
  const paEl = document.getElementById('prioritizeArrival');
  if (paEl) paEl.checked = false;
  const mixSection = document.getElementById('mixSliderSection');
  if (mixSection) mixSection.classList.add('hidden');
  const mixSlider = document.getElementById('arrivalMixSlider');
  if (mixSlider) mixSlider.value = 70;
  const mixLabel = document.getElementById('mixValueLabel');
  if (mixLabel) mixLabel.textContent = '70%';
  renderPlayerList();
  renderTeamNameInputs();
  clearError();
  showScreen('screen-setup');
}

// --- Init ---
document.addEventListener('DOMContentLoaded', () => {
  loadState();
  renderTeamNameInputs();
});
