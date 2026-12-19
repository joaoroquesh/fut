// Fut Shalom — link ao vivo (versão 2)
// Worker do Cloudflare que guarda o jogo por um código curto.
//
// Três links, sem login:
//   dono     chave do dono: grava o jogo e pode trocar a chave de edição
//   edição   chave de edição: grava o jogo (para quem ajuda a marcar)
//   ver      só o código: lê o jogo e manda pedidos (entrar na lista, "paguei"),
//            que quem edita aplica no jogo e pode desfazer
//
// Rotas:
//   POST /jogos                       cria código, chave do dono e chave de edição
//   GET  /jogos/:codigo               lê o jogo e os pedidos (?desde=N só os mais novos)
//   PUT  /jogos/:codigo               grava o jogo (Bearer chave do dono ou de edição)
//   POST /jogos/:codigo/chaves        devolve a chave de edição (Bearer chave do dono)
//   POST /jogos/:codigo/edicao        troca a chave de edição (Bearer chave do dono)
//   POST /jogos/:codigo/pedidos       quem tem o link de ver pede para entrar, sair ou avisa que pagou
//
// Precisa de um KV ligado com o nome JOGOS.
// Jogos criados na versão 1 (só "chave") continuam funcionando.

const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I/L
const MINUSCULAS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const VALIDADE = 60 * 60 * 48;                    // some depois de 2 dias parado
const TAMANHO_MAX = 100 * 1024;
const PEDIDOS_MAX = 300;
const TIPOS = ['entrar', 'sair', 'paguei', 'cheguei'];
const CACHE_MS = 1500;                            // vários celulares lendo ao mesmo tempo leem uma vez só

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400'
};

const cache = new Map(); // codigo -> { ate, registro, pedidos }

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS }
  });
}

function aleatorio(tam, alfabeto) {
  const bytes = crypto.getRandomValues(new Uint8Array(tam));
  return Array.from(bytes, b => alfabeto[b % alfabeto.length]).join('');
}

async function hash(texto) {
  const dig = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(dig), b => b.toString(16).padStart(2, '0')).join('');
}

function chaveDe(req) {
  const auth = req.headers.get('Authorization') || '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

function texto(v, max) {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '';
}

async function lerPedidos(env, codigo) {
  const bruto = await env.JOGOS.get('pedidos:' + codigo);
  if (!bruto) return { seq: 0, itens: [] };
  try { return JSON.parse(bruto); } catch (e) { return { seq: 0, itens: [] }; }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const url = new URL(req.url);
    const partes = url.pathname.split('/').filter(Boolean);
    if (partes[0] !== 'jogos') return json({ erro: 'não encontrado' }, 404);

    // Criar um jogo novo
    if (req.method === 'POST' && partes.length === 1) {
      for (let tentativa = 0; tentativa < 5; tentativa++) {
        const codigo = aleatorio(6, LETRAS);
        if (await env.JOGOS.get('jogo:' + codigo)) continue;
        const chave = aleatorio(32, MINUSCULAS);
        const chaveEdicao = aleatorio(24, MINUSCULAS);
        const registro = { chave: await hash(chave), edicao: chaveEdicao, estado: null, atualizado: Date.now() };
        await env.JOGOS.put('jogo:' + codigo, JSON.stringify(registro), { expirationTtl: VALIDADE });
        return json({ codigo, chave, chaveEdicao }, 201);
      }
      return json({ erro: 'tente de novo' }, 503);
    }

    const codigo = (partes[1] || '').toUpperCase();
    if (partes.length < 2 || partes.length > 3 || !/^[A-Z0-9]{6}$/.test(codigo)) return json({ erro: 'código inválido' }, 400);
    const acao = partes[2] || '';

    // Ler (com uma memória curta para não ler o KV a cada celular)
    if (req.method === 'GET' && !acao) {
      let c = cache.get(codigo);
      if (!c || c.ate < Date.now()) {
        const bruto = await env.JOGOS.get('jogo:' + codigo);
        if (!bruto) { cache.delete(codigo); return json({ erro: 'jogo não encontrado' }, 404); }
        const registro = JSON.parse(bruto);
        const pedidos = await lerPedidos(env, codigo);
        c = { ate: Date.now() + CACHE_MS, registro, pedidos };
        cache.set(codigo, c);
        if (cache.size > 200) cache.delete(cache.keys().next().value);
      }
      const desde = +url.searchParams.get('desde') || 0;
      return json({
        codigo,
        estado: c.registro.estado,
        atualizado: c.registro.atualizado,
        agora: Date.now(),
        pedidos: c.pedidos.itens.filter(p => p.seq > desde),
        pedidoSeq: c.pedidos.seq
      });
    }

    const bruto = await env.JOGOS.get('jogo:' + codigo);
    if (!bruto) return json({ erro: 'jogo não encontrado' }, 404);
    const registro = JSON.parse(bruto);
    const chave = chaveDe(req);
    const ehDono = !!chave && (await hash(chave)) === registro.chave;
    const ehEditor = !!chave && !!registro.edicao && chave === registro.edicao;

    // Gravar o jogo
    if (req.method === 'PUT' && !acao) {
      if (!ehDono && !ehEditor) return json({ erro: 'sem permissão' }, 403);
      const corpo = await req.text();
      if (corpo.length > TAMANHO_MAX) return json({ erro: 'grande demais' }, 413);
      let estado;
      try { estado = JSON.parse(corpo).estado; } catch (e) { return json({ erro: 'formato inválido' }, 400); }
      registro.estado = estado;
      registro.atualizado = Date.now();
      await env.JOGOS.put('jogo:' + codigo, JSON.stringify(registro), { expirationTtl: VALIDADE });
      cache.delete(codigo);
      return json({ ok: true, atualizado: registro.atualizado, papel: ehDono ? 'dono' : 'edicao' });
    }

    // Dono busca a chave de edição (ao abrir o link de dono em outro celular)
    if (req.method === 'POST' && acao === 'chaves') {
      if (!ehDono) return json({ erro: 'sem permissão' }, 403);
      return json({ codigo, chaveEdicao: registro.edicao || null });
    }

    // Dono troca a chave de edição: o link de edição antigo para de funcionar
    if (req.method === 'POST' && acao === 'edicao') {
      if (!ehDono) return json({ erro: 'sem permissão' }, 403);
      const resposta = { codigo };
      if (!registro.edicao) {
        // Jogo da versão 1: o link de edição era a própria chave do dono, então ela também muda
        const novaDono = aleatorio(32, MINUSCULAS);
        registro.chave = await hash(novaDono);
        resposta.chave = novaDono;
      }
      registro.edicao = aleatorio(24, MINUSCULAS);
      resposta.chaveEdicao = registro.edicao;
      await env.JOGOS.put('jogo:' + codigo, JSON.stringify(registro), { expirationTtl: VALIDADE });
      cache.delete(codigo);
      return json(resposta);
    }

    // Pedidos de quem só tem o link de ver
    if (req.method === 'POST' && acao === 'pedidos') {
      const corpo = await req.text();
      if (corpo.length > 2000) return json({ erro: 'grande demais' }, 413);
      let p;
      try { p = JSON.parse(corpo); } catch (e) { return json({ erro: 'formato inválido' }, 400); }
      const pedido = {
        id: texto(p.id, 40),
        tipo: texto(p.tipo, 10),
        nome: texto(p.nome, 40),
        quem: texto(p.quem, 40)
      };
      if (!pedido.id || !pedido.nome || !TIPOS.includes(pedido.tipo)) return json({ erro: 'pedido inválido' }, 400);
      const pedidos = await lerPedidos(env, codigo);
      const ja = pedidos.itens.find(x => x.id === pedido.id);
      if (ja) return json({ ok: true, seq: ja.seq });
      pedidos.seq = (pedidos.seq || 0) + 1;
      pedido.seq = pedidos.seq;
      pedido.at = Date.now();
      pedidos.itens.push(pedido);
      if (pedidos.itens.length > PEDIDOS_MAX) pedidos.itens = pedidos.itens.slice(-PEDIDOS_MAX);
      await env.JOGOS.put('pedidos:' + codigo, JSON.stringify(pedidos), { expirationTtl: VALIDADE });
      cache.delete(codigo);
      return json({ ok: true, seq: pedido.seq }, 201);
    }

    return json({ erro: 'método não aceito' }, 405);
  }
};
