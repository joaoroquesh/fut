// ---------- Colar a lista do grupo e ver o que muda ----------
// Lê a lista numerada do WhatsApp: nomes novos entram, ✅ marca como pago,
// ⛪ marca como cortesia. Nada muda antes de a pessoa ver e confirmar.

const SYNC_PAID = /[\u2705\u2714\u2611]/;           // ✅ ✔ ☑
const SYNC_CORT = /\u26EA/;                          // ⛪
const SYNC_INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

let syncPlan = null;

function syncKey(n) {
  return String(n || '').replace(SYNC_INVISIBLE, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

function syncCleanName(line) {
  let s = line.replace(SYNC_INVISIBLE, '').trim();
  s = s.replace(/^\d+\s*[\.\)\-:]?\s*/, '');
  s = s.replace(/^[\-\u2013\u2014\u2022*]+\s*/, '');
  s = s.replace(/\s*\([^)]*\)/g, '');
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}\u2611\u2714]/gu, '');
  return s.replace(/\s+/g, ' ').trim();
}

function syncParse(text) {
  const out = [];
  const seen = new Set();
  String(text || '').split(/\r?\n/).forEach(line => {
    const nome = syncCleanName(line);
    if (!nome || !/[\p{L}]/u.test(nome)) return;
    const k = syncKey(nome);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ nome, key: k, pago: SYNC_PAID.test(line), cortesia: SYNC_CORT.test(line) });
  });
  return out;
}

function syncLev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

// Quanto parece a mesma pessoa (0 = não parece). Ygor/Igor, Mateus/Matheus, Miguel/Miguel Doroteu
function syncSimilar(a, b) {
  const sk = s => s.replace(/th/g, 't').replace(/y/g, 'i').replace(/ph/g, 'f').replace(/(.)\1/g, '$1');
  const x = sk(a), y = sk(b);
  if (x === y) return 3;
  if (Math.min(a.length, b.length) >= 4 && syncLev(a, b) <= (Math.min(a.length, b.length) >= 8 ? 2 : 1)) return 2;
  if (Math.min(x.length, y.length) >= 4 && syncLev(x, y) <= 1) return 2;
  const ta = a.split(' '), tb = b.split(' ');
  if ((ta.length === 1 || tb.length === 1) && ta[0] === tb[0] && ta[0].length >= 3) return 1;
  return 0;
}

function syncBuild(text) {
  const items = syncParse(text);
  const siteByKey = new Map(players.map(p => [syncKey(p), p]));
  const matched = new Set();
  const plan = { add: [], similar: [], pay: [], cort: [], remove: [], keptPaid: [], total: items.length };
  const marks = (site, it) => {
    const st = payState(site);
    if (it.cortesia && st !== 'cortesia') plan.cort.push({ nome: site, on: true, de: st });
    else if (it.pago && !it.cortesia && st !== 'pago') plan.pay.push({ nome: site, on: true, de: st });
    else if (!it.pago && !it.cortesia && st === 'pago') plan.keptPaid.push(site);
  };
  const pending = [];
  items.forEach(it => {
    const site = siteByKey.get(it.key);
    if (site) { matched.add(site); marks(site, it); }
    else pending.push(it);
  });
  const free = () => players.filter(p => !matched.has(p));
  // Junta cada nome do site que sobrou com o nome novo mais parecido
  const pairs = [];
  free().forEach(site => pending.forEach((it, idx) => {
    const sc = syncSimilar(syncKey(site), it.key);
    if (sc) pairs.push({ site, idx, sc });
  }));
  pairs.sort((a, b) => b.sc - a.sc || a.idx - b.idx);
  const simOf = new Map();
  pairs.forEach(pr => {
    if (matched.has(pr.site) || simOf.has(pr.idx)) return;
    matched.add(pr.site);
    simOf.set(pr.idx, pr.site);
  });
  pending.forEach((it, idx) => {
    if (simOf.has(idx)) plan.similar.push({ nome: it.nome, site: simOf.get(idx), item: it, escolha: '' });
    else plan.add.push({ nome: it.nome, item: it, on: true });
  });
  free().forEach(p => {
    const jogando = draftStarted && whereIs(p) === 'quadra';
    plan.remove.push({ nome: p, on: false, jogando });
  });
  return plan;
}

function openSyncPreview() {
  const ta = document.getElementById('bulkImportText');
  const text = ta ? ta.value : '';
  if (!text.trim()) { uiToast('Cole a lista do grupo primeiro.'); return; }
  syncPlan = syncBuild(text);
  if (!syncPlan.total) { uiToast('Não achei nomes nessa lista.'); return; }
  renderSyncPreview();
  document.getElementById('syncModal').classList.remove('hidden');
}

function closeSyncPreview() {
  document.getElementById('syncModal').classList.add('hidden');
}

function syncCount(p) {
  if (!p) return 0;
  return p.add.filter(x => x.on).length + p.similar.filter(x => x.escolha && x.escolha !== 'pular').length +
    p.pay.filter(x => x.on).length + p.cort.filter(x => x.on).length + p.remove.filter(x => x.on).length;
}

function syncToggle(group, i) {
  const x = syncPlan && syncPlan[group] && syncPlan[group][i];
  if (!x || x.jogando) return;
  x.on = !x.on;
  renderSyncPreview();
}

function syncChoose(i, escolha) {
  const x = syncPlan && syncPlan.similar[i];
  if (!x) return;
  x.escolha = escolha;
  renderSyncPreview();
}

function renderSyncPreview() {
  const p = syncPlan;
  const body = document.getElementById('syncBody');
  if (!p || !body) return;
  const esc = escapeHtml;
  const payTxt = { none: 'não pagou', aconfirmar: 'falta confirmar', pago: 'pago', cortesia: 'cortesia' };
  const check = (group, x, i, label, extra) => `<label class="sync-row${x.jogando ? ' off' : ''}">
      <input type="checkbox" ${x.on ? 'checked' : ''} ${x.jogando ? 'disabled' : ''} onchange="syncToggle('${group}', ${i})">
      <span class="sync-name">${label}</span>${extra ? `<span class="sync-extra">${extra}</span>` : ''}</label>`;
  const marksTxt = it => it.cortesia ? 'cortesia' : it.pago ? 'pago' : '';
  let html = `<p class="hint">Li ${p.total} nome${p.total === 1 ? '' : 's'} na lista. Confira e desmarque o que não quiser.</p>`;

  if (p.similar.length) {
    html += `<h4 class="sync-h">Nomes parecidos <span class="count">${p.similar.length}</span></h4>
      <p class="hint">Escolha se é a mesma pessoa. Sem escolha, fica como está.</p>`;
    html += p.similar.map((x, i) => `<div class="sync-sim">
        <div class="sync-sim-q"><b>${esc(x.nome)}</b> na lista do grupo. No site tem <b>${esc(x.site)}</b>.</div>
        <div class="sync-sim-opts">
          <button class="${x.escolha === 'mesma' ? 'on' : ''}" onclick="syncChoose(${i}, 'mesma')">É o ${esc(x.site)}</button>
          <button class="${x.escolha === 'outra' ? 'on' : ''}" onclick="syncChoose(${i}, 'outra')">Outra pessoa</button>
          <button class="${x.escolha === 'pular' ? 'on' : ''}" onclick="syncChoose(${i}, 'pular')">Pular</button>
        </div></div>`).join('');
  }
  if (p.add.length) {
    html += `<h4 class="sync-h">Entram na lista <span class="count">${p.add.length}</span></h4>`;
    html += p.add.map((x, i) => check('add', x, i, esc(x.nome), marksTxt(x.item))).join('');
    if (draftStarted) html += '<p class="hint">Os times já foram sorteados, então quem entra vai para o fim da fila.</p>';
  }
  if (p.pay.length) {
    html += `<h4 class="sync-h">Marcar como pago <span class="count">${p.pay.length}</span></h4>`;
    html += p.pay.map((x, i) => check('pay', x, i, esc(x.nome), `era: ${payTxt[x.de] || x.de}`)).join('');
  }
  if (p.cort.length) {
    html += `<h4 class="sync-h">Marcar como cortesia (⛪) <span class="count">${p.cort.length}</span></h4>`;
    html += p.cort.map((x, i) => check('cort', x, i, esc(x.nome), `era: ${payTxt[x.de] || x.de}`)).join('');
  }
  if (p.remove.length) {
    html += `<h4 class="sync-h">Não estão na lista do grupo <span class="count">${p.remove.length}</span></h4>
      <p class="hint">Só saem do site se você marcar.</p>`;
    html += p.remove.map((x, i) => check('remove', x, i, `Tirar ${esc(x.nome)}`, x.jogando ? 'está jogando' : '')).join('');
  }
  if (p.keptPaid.length) {
    html += `<p class="hint sync-note">Pagos no site e sem ✅ no grupo, continuam pagos: ${p.keptPaid.map(esc).join(', ')}.</p>`;
  }
  const n = syncCount(p);
  if (!n && !p.similar.length && !p.remove.length) html += '<p class="sync-same">O site já está igual à lista do grupo.</p>';
  body.innerHTML = html;
  const btn = document.getElementById('syncApplyBtn');
  btn.textContent = n ? `Aplicar ${n} mudança${n === 1 ? '' : 's'}` : 'Nada para mudar';
  btn.disabled = !n;
}

function applySync() {
  const p = syncPlan;
  if (!p || !syncCount(p)) return;
  const snap = undoSnapshot();
  const setPay = (nome, it) => {
    if (it.cortesia) payments[nome] = 'cortesia';
    else if (it.pago) payments[nome] = 'pago';
  };
  let feitos = { entrou: 0, pago: 0, cort: 0, saiu: 0, nome: 0 };
  p.similar.forEach(x => {
    if (x.escolha === 'mesma') {
      if (x.nome !== x.site && !findPlayer(x.nome)) { renameAnywhere(x.site, x.nome); feitos.nome++; }
      const nome = findPlayer(x.nome) || x.site;
      const st = payState(nome);
      if (x.item.cortesia && st !== 'cortesia') { payments[nome] = 'cortesia'; feitos.cort++; }
      else if (x.item.pago && !x.item.cortesia && st !== 'pago') { payments[nome] = 'pago'; feitos.pago++; }
    } else if (x.escolha === 'outra' && !findPlayer(x.nome)) {
      players.push(x.nome);
      if (draftStarted) playerQueue.push(x.nome);
      setPay(x.nome, x.item);
      feitos.entrou++;
    }
  });
  p.add.filter(x => x.on).forEach(x => {
    if (findPlayer(x.nome)) return;
    players.push(x.nome);
    if (draftStarted) playerQueue.push(x.nome);
    setPay(x.nome, x.item);
    feitos.entrou++;
  });
  p.pay.filter(x => x.on).forEach(x => { if (players.includes(x.nome)) { payments[x.nome] = 'pago'; feitos.pago++; } });
  p.cort.filter(x => x.on).forEach(x => { if (players.includes(x.nome)) { payments[x.nome] = 'cortesia'; feitos.cort++; } });
  p.remove.filter(x => x.on && !x.jogando).forEach(x => {
    if (draftStarted && whereIs(x.nome) === 'quadra') return;
    dropPlayer(x.nome); feitos.saiu++;
  });
  syncPlan = null;
  closeSyncPreview();
  const ta = document.getElementById('bulkImportText');
  if (ta) ta.value = '';
  document.getElementById('bulkImportSection').classList.add('hidden');
  rerenderPeople();
  if (draftStarted && typeof renderMatchScreen === 'function' && document.getElementById('screen-match').classList.contains('active')) renderMatchScreen();
  saveState();
  const parts = [];
  if (feitos.entrou) parts.push(`${feitos.entrou} entr${feitos.entrou === 1 ? 'ou' : 'aram'}`);
  if (feitos.pago) parts.push(`${feitos.pago} pago${feitos.pago === 1 ? '' : 's'}`);
  if (feitos.cort) parts.push(`${feitos.cort} cortesia`);
  if (feitos.nome) parts.push(`${feitos.nome} nome${feitos.nome === 1 ? '' : 's'} corrigido${feitos.nome === 1 ? '' : 's'}`);
  if (feitos.saiu) parts.push(feitos.saiu === 1 ? '1 saiu' : `${feitos.saiu} saíram`);
  offerUndo('Lista atualizada: ' + (parts.join(', ') || 'nada mudou'), snap);
}
