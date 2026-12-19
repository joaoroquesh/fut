// ===========================================
// people.js — Etapas, pagamento, o que chega pelo link e desfazer
// ===========================================

// Quem está neste celular: dono (criou o jogo), edição (ajuda) ou ver (só o link da galera)
function isEditorRole() { return typeof liveRole !== 'undefined' && liveRole === 'editor'; }
function isOwnerRole() { return typeof liveRole === 'undefined' || (liveRole !== 'editor' && liveRole !== 'viewer'); }

// ---------- Desfazer ----------

function undoSnapshot() { return JSON.parse(JSON.stringify(serializeState())); }

function restoreSnapshot(snap) {
  if (!snap) return;
  const tab = typeof currentMatchTab !== 'undefined' ? currentMatchTab : 'game';
  loadStateV2(snap);
  if (snap.currentScreen === 'screen-match' && typeof showMatchTab === 'function') showMatchTab(tab);
  renderListExtras();
  saveState();
  uiToast('Pronto, voltou como estava.');
}

let undoTimer = null;
function offerUndo(msg, snap) {
  let t = document.getElementById('undoToast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'undoToast';
    t.className = 'undo-toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.innerHTML = `<span></span><button type="button">Desfazer</button>`;
  t.querySelector('span').textContent = msg;
  t.querySelector('button').onclick = () => { hideUndo(); restoreSnapshot(snap); };
  t.classList.add('show');
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, 7000);
}
function hideUndo() {
  const t = document.getElementById('undoToast');
  if (t) t.classList.remove('show');
}

// ---------- Etapas: regras > lista > times > jogo ----------

const STEPS = [
  { n: 1, label: 'Regras', screen: 'screen-setup' },
  { n: 2, label: 'Lista', screen: 'screen-list' },
  { n: 3, label: 'Times', screen: 'screen-teams' },
  { n: 4, label: 'Jogo', screen: 'screen-match' }
];

function stepAvailable(n) {
  if (n <= 2) return true;
  if (n === 3) return draftStarted && courts.length > 0;
  return draftStarted && gameStarted && courts.length > 0;
}

function goStep(n) {
  if (!stepAvailable(n)) {
    uiToast(n === 3 ? 'Os times ainda não foram sorteados.' : 'O jogo ainda não começou.');
    return;
  }
  if (n === 1) { showScreen('screen-setup'); syncSetupInputs(); }
  if (n === 2) { renderPlayerList(); showScreen('screen-list'); }
  if (n === 3) { renderTeamsScreen(); showScreen('screen-teams'); }
  if (n === 4) backToMatch();
  saveState();
  window.scrollTo(0, 0);
}

function syncSetupInputs() {
  const payEl = document.getElementById('payOn');
  if (payEl) payEl.checked = payOn;
  syncPriceInputs();
}

function renderSteppers() {
  const active = document.querySelector('.screen.active');
  const cur = STEPS.find(s => active && s.screen === active.id);
  document.querySelectorAll('.stepper').forEach(nav => {
    nav.innerHTML = STEPS.map(s => {
      const on = cur && cur.n === s.n;
      const done = cur && s.n < cur.n;
      const can = stepAvailable(s.n);
      return `<button class="stp${on ? ' on' : ''}${done ? ' done' : ''}" ${can ? '' : 'disabled'} ${on ? 'aria-current="step"' : ''} onclick="goStep(${s.n})"><span class="stp-n">${s.n}</span><span class="stp-l">${s.label}</span></button>`;
    }).join('');
  });
}

// Toda troca de tela atualiza as etapas e os botões da tela que abriu
const _showScreenBase = showScreen;
showScreen = function (id) {
  _showScreenBase(id);
  renderSteppers();
  if (id === 'screen-list') renderListExtras();
  if (id === 'screen-teams') renderTeamsActions();
};

function backToMatch() {
  if (!courts.length) return;
  renderMatchScreen();
  showScreen('screen-match');
  showMatchTab(currentMatchTab || 'game');
}

// Botões do rodapé da lista
function renderListActions() {
  const box = document.getElementById('listActions');
  if (!box) return;
  if (!draftStarted) {
    box.innerHTML = isEditorRole()
      ? '<p class="hint center">Quem criou o jogo é quem sorteia os times. Sua tela muda sozinha quando sortear.</p>'
      : '<button class="btn-primary btn-big" onclick="startDraft()">Sortear times ›</button>';
    return;
  }
  box.innerHTML = gameStarted
    ? '<button class="btn-primary btn-big" onclick="goStep(4)">Voltar ao jogo ›</button>'
    : '<button class="btn-primary btn-big" onclick="goStep(3)">Ver os times sorteados ›</button>';
}

// Botões do rodapé dos times sorteados
function renderTeamsActions() {
  const box = document.getElementById('teamsActions');
  if (!box) return;
  const redraw = isOwnerRole() ? '<button class="btn-secondary" onclick="redrawTeams()">Sortear de novo</button>' : '';
  box.innerHTML = gameStarted
    ? `${redraw}<button class="btn-primary btn-big" onclick="backToMatch()">Voltar ao jogo ›</button>`
    : `${redraw}<button class="btn-primary btn-big" onclick="startMatch()">Começar o jogo ›</button>`;
}

async function redrawTeams() {
  if (!isOwnerRole()) return;
  const msg = gameStarted
    ? 'Sortear de novo? Os jogos que estão rolando param e os times de agora somem. O histórico do dia continua.'
    : 'Sortear os times de novo? Os times de agora somem.';
  if (!await uiConfirm(msg, { okText: 'Sortear de novo' })) return;
  const snap = undoSnapshot();
  courts.forEach(c => { c.timerRunning = false; });
  startDraft();
  if (draftStarted) offerUndo('Times sorteados de novo', snap);
}

// ---------- Pagamento ----------

function setPayOn(v) {
  payOn = !!v;
  syncPriceInputs();
  renderPlayerList();
  renderPayBadge();
  if (!payOn && typeof currentMatchTab !== 'undefined' && currentMatchTab === 'pay') showMatchTab('game');
  saveState();
}

// ---------- Conta da quadra ----------

function parseMoney(v) {
  const t = String(v == null ? '' : v).replace(/[^0-9,.]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = parseFloat(t);
  return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

function fmtMoney(n) {
  const cents = Math.round(n * 100);
  return 'R$ ' + (cents % 100 ? (cents / 100).toFixed(2).replace('.', ',') : String(cents / 100));
}

function moneyInputText(n) { return n ? String(n).replace('.', ',') : ''; }

function syncPriceInputs() {
  const sec = document.getElementById('priceSection');
  const hint = document.getElementById('priceHint');
  if (sec) sec.classList.toggle('hidden', !payOn);
  if (hint) hint.classList.toggle('hidden', !payOn);
  const a = document.getElementById('pricePerson');
  const b = document.getElementById('priceHour');
  if (a && document.activeElement !== a) a.value = moneyInputText(pricePerson);
  if (b && document.activeElement !== b) b.value = moneyInputText(priceHour);
}

function setPrices(typing) {
  const a = document.getElementById('pricePerson');
  const b = document.getElementById('priceHour');
  if (a) pricePerson = parseMoney(a.value);
  if (b) priceHour = parseMoney(b.value);
  if (!typing) syncPriceInputs();
  renderPayMath();
  saveState();
}

// Tempo em blocos de meia hora: 3 -> "1h30"
function fmtBlocks(b) {
  const h = Math.floor(b / 2), m = b % 2 ? '30' : '';
  if (!h) return '30 min';
  return h + 'h' + m;
}

// Quanto tempo o dinheiro de N pagantes paga em X quadras
function courtTime(payers, courtsN) {
  const money = payers * pricePerson;
  const half = priceHour * courtsN / 2;          // meia hora em X quadras
  const blocks = Math.floor(money / half + 1e-9);
  const next = (blocks + 1) * half;              // quanto custa a próxima meia hora
  const need = Math.max(0, Math.ceil(next / pricePerson - 1e-9) - payers);
  return { money, blocks, nextBlocks: blocks + 1, need, sobra: money - blocks * half };
}

function payMathHtml() {
  if (!payOn || !pricePerson || !priceHour) return '';
  const c = payCounts();
  const row = (n, payers) => {
    const t = courtTime(payers, n);
    const label = n === 1 ? '1 quadra' : n + ' quadras';
    const val = t.blocks ? fmtBlocks(t.blocks) : 'ainda não dá';
    const next = `com mais ${t.need}, dá ${fmtBlocks(t.nextBlocks)}`;
    return `<div class="pm-row"><span class="pm-l">${label}</span><span class="pm-v">${val}</span><span class="pm-n">${next}</span></div>`;
  };
  const rows = payers => [1, 2].map(n => row(n, payers)).join('');
  const head = c.pago
    ? `<b>${fmtMoney(c.pago * pricePerson)}</b> de ${c.pago} pagamento${c.pago === 1 ? '' : 's'} confirmado${c.pago === 1 ? '' : 's'} paga:`
    : 'Ninguém com pagamento confirmado ainda.';
  let html = `<div class="pm-head">${head}</div>${rows(c.pago)}`;
  if (c.wait) {
    const tot = c.pago + c.wait;
    html += `<details class="pm-more"><summary>Contando ${c.wait === 1 ? 'quem' : 'os ' + c.wait + ' que'} ainda falta confirmar (${fmtMoney(tot * pricePerson)})</summary>${rows(tot)}</details>`;
  }
  html += `<p class="pm-foot">Cada um paga ${fmtMoney(pricePerson)}, a hora da quadra é ${fmtMoney(priceHour)}. <button class="btn-link inline" onclick="goStep(1)">Mudar</button></p>`;
  return html;
}

function renderPayMath() {
  const html = payMathHtml();
  document.querySelectorAll('.pay-math').forEach(el => { el.innerHTML = html; });
}

function payState(name) { return payments[name] || 'none'; }

function payPillHtml(name) {
  const st = payState(name);
  const txt = { none: 'não pagou', aconfirmar: 'pagou? confirmar', pago: 'pago ✓', cortesia: 'cortesia' }[st] || 'não pagou';
  const aria = { none: `Marcar ${name} como pago`, aconfirmar: `${name} disse que pagou. Confirmar`, pago: `${name} pagou. Desmarcar`, cortesia: `${name} é cortesia. Opções` }[st];
  return `<button class="pay-pill pay-${st}" aria-label="${escapeHtml(aria)}" onclick="payTap('${escapeJs(name)}')">${txt}</button>`;
}

function payTap(name) {
  const st = payState(name);
  if (st === 'cortesia') { openListPlayerMenu(name); return; }
  const snap = undoSnapshot();
  if (st === 'pago') {
    delete payments[name];
    offerUndo(`Pagamento de ${name} desmarcado`, snap);
  } else {
    payments[name] = 'pago';
    offerUndo(st === 'aconfirmar' ? `Pagamento de ${name} confirmado` : `${name} marcado como pago`, snap);
  }
  rerenderPeople();
  saveState();
}

function payCounts() {
  let pago = 0, wait = 0, cortesia = 0;
  players.forEach(p => { const s = payState(p); if (s === 'pago') pago++; else if (s === 'aconfirmar') wait++; else if (s === 'cortesia') cortesia++; });
  const naoVeio = players.filter(p => payState(p) === 'none' && !cameToPlay(p)).length;
  return { pago, wait, cortesia, naoVeio, falta: players.length - pago - wait - cortesia - naoVeio };
}

// Com check-in, só é cobrado quem veio: marcou que chegou ou está no jogo (quadra, fila, banco)
function cameToPlay(p) {
  if (typeof checkinActive !== 'function' || !checkinActive()) return true;
  return arrived.includes(p) || (draftStarted && !!whereIs(p));
}

// Quem ainda deve: não pagou ou falta confirmar (cortesia e quem não veio não entram)
function owingPlayers() { return players.filter(p => { const s = payState(p); return (s === 'none' || s === 'aconfirmar') && cameToPlay(p); }); }

function paySummaryHtml() {
  const c = payCounts();
  const parts = [`<span class="ps ps-ok">${c.pago} pag${c.pago === 1 ? 'ou' : 'aram'}</span>`];
  if (c.wait) parts.push(`<span class="ps ps-wait">${c.wait} para confirmar</span>`);
  parts.push(`<span class="ps">${c.falta} sem pagar</span>`);
  if (c.naoVeio) parts.push(`<span class="ps">${c.naoVeio} não ${c.naoVeio === 1 ? 'veio' : 'vieram'}</span>`);
  if (c.cortesia) parts.push(`<span class="ps ps-cort">${c.cortesia} cortesia</span>`);
  return parts.join('');
}

// Cartão de pagamento na aba Pagamento do jogo
function payWhereTag(p) {
  if (!draftStarted) return '';
  const w = whereIs(p);
  if (w === 'quadra') return '<span class="ptag ptag-hot">jogando</span>';
  if (w === 'fila') return '<span class="ptag">na fila</span>';
  if (w === 'banco') return '<span class="ptag">no banco</span>';
  return '';
}

function renderPayCard() {
  const box = document.getElementById('payCard');
  if (!box) return;
  renderPayBadge();
  if (!payOn || !players.length) {
    box.innerHTML = `<p class="hint">${payOn ? 'Ninguém na lista ainda.' : 'O controle de pagamento está desligado. Dá para ligar em Regras.'}</p>`;
    return;
  }
  const order = { aconfirmar: 0, none: 1, pago: 2, cortesia: 3 };
  const list = [...players].sort((a, b) => order[payState(a)] - order[payState(b)]);
  const owing = new Set(owingPlayers());
  const open = list.filter(p => owing.has(p));
  const absent = list.filter(p => ['none', 'aconfirmar'].includes(payState(p)) && !owing.has(p));
  const paid = list.filter(p => payState(p) === 'pago');
  const cort = list.filter(p => payState(p) === 'cortesia');
  const row = p => `<div class="prow compact"><button class="pname" onclick="openListPlayerMenu('${escapeJs(p)}')"><span class="pname-text">${escapeHtml(p)}</span>${payWhereTag(p)}</button>${payPillHtml(p)}</div>`;
  box.innerHTML = `<h2 class="card-title">Pagamento</h2>
    <div class="pay-summary">${paySummaryHtml()}</div>
    <div class="pay-math">${payMathHtml()}</div>
    ${open.length ? `<h3 class="sub-title">Falta pagar <span class="count">${open.length}</span></h3>${open.map(row).join('')}
      <button class="btn-secondary btn-small copy-owing" onclick="copyOwing()">Copiar quem falta pagar</button>` : '<p class="hint">Todo mundo pagou.</p>'}
    ${paid.length ? `<details class="more"><summary>Já pagaram (${paid.length})</summary>${paid.map(row).join('')}</details>` : ''}
    ${cort.length ? `<details class="more"><summary>Cortesia (${cort.length})</summary>${cort.map(row).join('')}</details>` : ''}
    ${absent.length ? `<details class="more"><summary>Não vieram, sem cobrança (${absent.length})</summary>${absent.map(row).join('')}</details>` : ''}
    <p class="hint">Toque em "não pagou" para marcar como pago. Toque no nome para mais opções, como cortesia.</p>`;
}

function renderPayBadge() {
  const tab = document.getElementById('tabPay');
  if (tab) tab.classList.toggle('hidden', !payOn);
  const tabs = tab && tab.parentElement;
  if (tabs) tabs.classList.toggle('five', !!payOn);
  const b = document.getElementById('tabBadgePay');
  if (b) { const n = payOn ? owingPlayers().length : 0; b.textContent = n ? n : ''; }
}

function copyOwing() {
  const open = owingPlayers();
  if (!open.length) return;
  const txt = `Falta pagar o futebol (${fmtMoney(pricePerson || 0)}):\n` + open.map(p => `- ${p}${payState(p) === 'aconfirmar' ? ' (avisou, falta confirmar)' : ''}`).join('\n');
  copyText(txt, 'Lista de quem falta pagar copiada.');
}

// ---------- Menu de um nome na lista ----------

function openListPlayerMenu(name) {
  if (!players.includes(name)) return;
  const modal = document.getElementById('playerActionModal');
  document.getElementById('playerActionTitle').textContent = name;
  const star = starPlayers.includes(name);
  const st = payState(name);
  const js = escapeJs(name);
  let html = '';
  html += `<button class="action-option" onclick="closePlayerActionModal(); toggleStar('${js}'); rerenderPeople()">${star ? 'Tirar o ⭐ de craque' : '⭐ Marcar como craque'}</button>`;
  if (payOn) {
    if (st === 'aconfirmar') html += `<button class="action-option" onclick="closePlayerActionModal(); payTap('${js}')">✓ Confirmar que pagou</button>`;
    if (st === 'none') html += `<button class="action-option" onclick="closePlayerActionModal(); payTap('${js}')">✓ Marcar como pago</button>`;
    if (st === 'pago' || st === 'aconfirmar') html += `<button class="action-option" onclick="closePlayerActionModal(); setPayNone('${js}')">Ainda não pagou</button>`;
    if (st !== 'cortesia') html += `<button class="action-option" onclick="closePlayerActionModal(); setCortesia('${js}', true)">🎁 Marcar como cortesia (não paga)</button>`;
    else html += `<button class="action-option" onclick="closePlayerActionModal(); setCortesia('${js}', false)">Tirar a cortesia</button>`;
  }
  html += `<button class="action-option" onclick="renameFromList('${js}')">✏️ Corrigir o nome</button>`;
  html += `<hr class="modal-divider"><button class="action-option danger" onclick="closePlayerActionModal(); removePlayer('${js}')">Tirar da lista</button>`;
  document.getElementById('playerActionList').innerHTML = html;
  modal.classList.remove('hidden');
}

function setCortesia(name, on) {
  const snap = undoSnapshot();
  if (on) payments[name] = 'cortesia'; else delete payments[name];
  rerenderPeople();
  saveState();
  offerUndo(on ? `${name} é cortesia` : `${name} não é mais cortesia`, snap);
}

function setPayNone(name) {
  const snap = undoSnapshot();
  delete payments[name];
  rerenderPeople();
  saveState();
  offerUndo(`${name} ficou como não pagou`, snap);
}

function renameAnywhere(oldName, newName) {
  const swap = arr => (arr || []).map(p => p === oldName ? newName : p);
  courts.forEach(c => { c.teamA = c.teamA ? swap(c.teamA) : c.teamA; c.teamB = c.teamB ? swap(c.teamB) : c.teamB; });
  playerQueue = swap(playerQueue);
  inactivePlayers = swap(inactivePlayers);
  arrived = swap(arrived);
  renameEverywhere(oldName, newName);
}

async function renameFromList(oldName) {
  closePlayerActionModal();
  const n = await askNewName(oldName);
  if (!n) return;
  const snap = undoSnapshot();
  renameAnywhere(oldName, n);
  rerenderPeople();
  if (draftStarted) { renderTeamsScreen(); if (courts.length) renderMatchScreen(); }
  saveState();
  offerUndo(`${oldName} agora é ${n}`, snap);
}

function rerenderPeople() {
  renderPlayerList();
  if (document.getElementById('screen-match').classList.contains('active')) { renderPayCard(); renderLinkLog(); if (typeof renderWaitingList === 'function') renderWaitingList(); }
  renderPayBadge();
}

// ---------- Lista: link para a galera e o que chegou por ele ----------

function renderListExtras() {
  renderListShare();
  renderLinkLog();
  renderListActions();
}

function renderListShare() {
  const box = document.getElementById('listShare');
  if (!box) return;
  const sess = typeof liveSession !== 'undefined' ? liveSession : null;
  if (!sess) {
    box.innerHTML = isOwnerRole() ? `<section class="card list-share">
      <p><strong>A galera pode se colocar na lista.</strong> Crie um link, mande no grupo e cada um entra com o próprio nome.</p>
      <button id="btnCreateLiveList" class="btn-secondary" onclick="startLiveShare()">Criar link da lista</button>
    </section>` : '';
    return;
  }
  box.innerHTML = `<section class="card list-share">
    <p class="share-on"><span class="live-dot"></span>Lista no link · código <strong>${escapeHtml(sess.codigo)}</strong></p>
    <div class="btn-row">
      <button class="btn-primary" onclick="sendLiveLink()">Mandar no grupo</button>
      <button class="btn-secondary" onclick="copyLiveLink()">Copiar</button>
    </div>
    <label class="toggle-option">
      <input type="checkbox" ${listOpen ? 'checked' : ''} onchange="setListOpen(this.checked)">
      <span>Quem tem o link pode se colocar na lista</span>
    </label>
  </section>`;
}

function setListOpen(v) {
  listOpen = !!v;
  saveState();
  uiToast(listOpen ? 'A galera pode entrar na lista pelo link.' : 'Lista fechada: pelo link ninguém mais entra.');
}

const ACTION_TEXT = {
  entrar: a => `${a.nome} entrou na lista`,
  sair: a => `${a.nome} saiu da lista`,
  paguei: a => `${a.nome} disse que pagou`,
  cheguei: a => `${a.nome} disse que chegou`
};
const IGNORE_TEXT = {
  cortesia: 'é cortesia',
  fechada: 'a lista estava fechada',
  repetido: 'já estava na lista',
  naoachou: 'não estava na lista',
  quadra: 'estava jogando',
  jaPago: 'já estava confirmado',
  jaChegou: 'já estava marcado'
};

function renderLinkLog() {
  const list = linkActions.filter(a => a.tipo).slice(-15).reverse();
  ['linkLog', 'linkLogMatch'].forEach(id => {
    const box = document.getElementById(id);
    if (!box) return;
    if (!list.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    box.innerHTML = `<h3>Feito pelo link da galera</h3>
      <p class="hint">Se alguém se enganou, é só desfazer.</p>
      ${list.map(a => {
        const who = a.quem && !sameName(a.quem, a.nome) ? ` (por ${escapeHtml(a.quem)})` : '';
        let right;
        if (a.undone) right = '<span class="la-state">desfeito</span>';
        else if (a.ignorado) right = `<span class="la-state">não entrou: ${IGNORE_TEXT[a.ignorado] || 'sem efeito'}</span>`;
        else right = `<button class="btn-secondary btn-small la-undo" onclick="undoLinkAction('${escapeJs(a.id)}')">Desfazer</button>`;
        return `<div class="la-row"><div class="la-main"><span>${escapeHtml((ACTION_TEXT[a.tipo] || (() => a.nome))(a))}${who}</span><span class="la-time">${fmtHour(a.at)}</span></div>${right}</div>`;
      }).join('')}`;
  });
}

function undoLinkAction(id) {
  const a = linkActions.find(x => x.id === id);
  if (!a || a.undone || a.ignorado) return;
  const snap = undoSnapshot();
  if (a.tipo === 'entrar') {
    const name = findPlayer(a.nome);
    if (name && draftStarted && whereIs(name) === 'quadra') {
      uiAlert(`${name} já está jogando. Para tirar, segure o nome na tela do jogo.`);
      return;
    }
    if (name) dropPlayer(name);
  } else if (a.tipo === 'sair') {
    if (!findPlayer(a.nome)) {
      const prev = a.prev || {};
      const at = Math.min(prev.index != null ? prev.index : players.length, players.length);
      players.splice(at, 0, a.nome);
      queueIfHere(a.nome);
      if (prev.pay) payments[a.nome] = prev.pay;
      if (prev.star && !starPlayers.includes(a.nome)) starPlayers.push(a.nome);
    }
  } else if (a.tipo === 'paguei') {
    const name = findPlayer(a.nome) || a.nome;
    const prev = (a.prev || {}).pay;
    if (prev) payments[name] = prev; else delete payments[name];
  } else if (a.tipo === 'cheguei') {
    const name = findPlayer(a.nome) || a.nome;
    arrived = arrived.filter(n => n !== name);
    if (draftStarted && whereIs(name) === 'fila') playerQueue = playerQueue.filter(n => n !== name);
  }
  a.undone = true;
  rerenderPeople();
  if (draftStarted && courts.length) { renderTeamsScreen(); renderMatchScreen(); }
  saveState();
  offerUndo('Desfeito', snap);
}

// Aplica o que chegou pelo link de ver. Cada pedido tem um id e só vale uma vez.
function applyPedidos(pedidos) {
  if (!Array.isArray(pedidos) || !pedidos.length) return false;
  const done = new Set(linkActions.map(a => a.id));
  let changed = false;
  pedidos.filter(p => p && p.seq > pedidoSeq).sort((a, b) => a.seq - b.seq).forEach(p => {
    pedidoSeq = Math.max(pedidoSeq, p.seq);
    changed = true;
    if (done.has(p.id)) return;
    done.add(p.id);
    const nome = String(p.nome || '').trim().slice(0, 40);
    const act = { id: p.id, tipo: p.tipo, nome, quem: p.quem || '', at: p.at || Date.now() };
    const found = findPlayer(nome);
    if (!nome) act.ignorado = 'naoachou';
    else if (p.tipo === 'entrar') {
      if (!listOpen) act.ignorado = 'fechada';
      else if (found) act.ignorado = 'repetido';
      else {
        players.push(nome);
        queueIfHere(nome);
      }
    } else if (p.tipo === 'sair') {
      if (!found) act.ignorado = 'naoachou';
      else if (draftStarted && whereIs(found) === 'quadra') act.ignorado = 'quadra';
      else {
        act.nome = found;
        act.prev = { index: players.indexOf(found), pay: payments[found] || null, star: starPlayers.includes(found) };
        dropPlayer(found);
      }
    } else if (p.tipo === 'paguei') {
      if (!found) act.ignorado = 'naoachou';
      else if (payments[found] === 'pago') { act.nome = found; act.ignorado = 'jaPago'; }
      else if (payments[found] === 'cortesia') { act.nome = found; act.ignorado = 'cortesia'; }
      else {
        act.nome = found;
        act.prev = { pay: payments[found] || null };
        payments[found] = 'aconfirmar';
      }
    } else if (p.tipo === 'cheguei') {
      if (!found) act.ignorado = 'naoachou';
      else if (isHere(found)) { act.nome = found; act.ignorado = 'jaChegou'; }
      else { act.nome = found; arrived.push(found); queueIfHere(found); }
    } else return;
    linkActions.push(act);
  });
  if (linkActions.length > 120) linkActions = linkActions.slice(-120);
  return changed;
}

document.addEventListener('DOMContentLoaded', () => { syncPriceInputs(); renderPayMath(); });
