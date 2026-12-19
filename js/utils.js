// ===========================================
// utils.js — Funções utilitárias
// ===========================================

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function escapeJs(text) {
  return text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

function showError(msg) {
  const el = document.getElementById('setupError');
  if (el) el.textContent = msg;
  // Se o aviso está numa tela escondida (ex.: "Sortear de novo" nos times), mostra na frente
  const scr = el && el.closest('.screen');
  if ((!scr || !scr.classList.contains('active')) && typeof uiAlert === 'function') uiAlert(msg);
}

function clearError() {
  document.getElementById('setupError').textContent = '';
}
