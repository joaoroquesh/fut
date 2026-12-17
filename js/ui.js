// ===========================================
// ui.js — Diálogos na própria página e armazenamento seguro
// (substitui alert/confirm/prompt, que no celular são feios
//  e em alguns navegadores embutidos nem funcionam)
// ===========================================

const store = {
  getItem(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  setItem(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } },
  removeItem(k) { try { localStorage.removeItem(k); } catch (e) { /* sem armazenamento */ } }
};

function openDialog({ title, message, input, okText = 'OK', cancelText = 'Cancelar', danger = false }) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-overlay dialog-overlay';
    wrap.innerHTML = `
      <div class="modal-content dialog" role="dialog" aria-modal="true">
        ${title ? `<h3 class="dialog-title"></h3>` : ''}
        ${message ? `<p class="dialog-msg"></p>` : ''}
        ${input !== undefined ? `<input class="dialog-input" type="text" autocomplete="off">` : ''}
        <div class="dialog-actions">
          ${cancelText ? `<button class="btn-secondary" data-act="cancel"></button>` : ''}
          <button class="${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok"></button>
        </div>
      </div>`;
    if (title) wrap.querySelector('.dialog-title').textContent = title;
    if (message) wrap.querySelector('.dialog-msg').textContent = message;
    const field = wrap.querySelector('.dialog-input');
    if (field) field.value = input || '';
    const ok = wrap.querySelector('[data-act=ok]');
    ok.textContent = okText;
    const cancel = wrap.querySelector('[data-act=cancel]');
    if (cancel) cancel.textContent = cancelText;

    const close = val => { wrap.remove(); document.removeEventListener('keydown', onKey); resolve(val); };
    const onKey = e => {
      if (e.key === 'Escape') close(input !== undefined ? null : false);
      if (e.key === 'Enter') ok.click();
    };
    ok.onclick = () => close(field ? field.value : true);
    if (cancel) cancel.onclick = () => close(input !== undefined ? null : false);
    wrap.onclick = e => { if (e.target === wrap) close(input !== undefined ? null : false); };
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    (field || ok).focus();
    if (field) field.select();
  });
}

function uiConfirm(message, opts = {}) {
  return openDialog({ message, okText: opts.okText || 'Confirmar', danger: opts.danger });
}

function uiPrompt(title, value) {
  return openDialog({ title, input: value || '', okText: 'Salvar' });
}

function uiAlert(message) {
  return openDialog({ message, okText: 'Entendi', cancelText: '' });
}

async function confirmClearAll() {
  const ok = await uiConfirm('Apagar todos os jogadores, times e o histórico?', { okText: 'Apagar tudo', danger: true });
  if (ok) clearAll();
}

// Segurar o dedo num jogador abre as opções dele, e não o menu do navegador
document.addEventListener('contextmenu', e => {
  if (e.target.closest && e.target.closest('.player-swap')) e.preventDefault();
});
