/**
 * Finanças — Visão Planilha (v4.0)
 * Todos os meses lado a lado, edição direto na célula (estilo Sheets),
 * contas na célula (ex: 120+35), "aplicar daqui pra frente" e Modo Simulação.
 *
 * Depende de globais do app.js: state, activeUser, recalcularCascata, salvarMudancas,
 * renderApp, gravarSnapshot, formatMoney, mostrarToast, activeDesktopView, activeMobileSector.
 */

window.modoSimulacao = false;

const PL = {
  mostrarPassados: false,
  expandidos: new Set(),   // cartões com itens vinculados abertos
  sel: null,               // { row: rowId, mes: mesId }
  editando: null,          // { row, mes, input }
  novasLinhas: [],         // linhas criadas na UI que ainda não têm valor
  simBackup: null,
  linhas: [],              // ordem das linhas editáveis (para navegação por teclado)
  cols: [],                // ids dos meses visíveis
  rowsById: new Map()
};

// ---------- Utilidades ----------
const plBaseNome = (n) => (n || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();
const plKey = (n) => plBaseNome(n).toLowerCase();
const plEsc = (s) => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const plRound = (v) => Math.round(v * 100) / 100;
const plMoney = (v) => formatMoney(v);

function plMesRealId() {
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const d = new Date();
  return `${nomes[d.getMonth()]}-${String(d.getFullYear()).slice(-2)}`;
}

function plCarimbar(item) {
  item.atualizadoEm = new Date().toISOString();
  item.atualizadoPor = activeUser;
}

function plNovoId(prefixo) {
  return `${prefixo}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

// ---------- Avaliador de expressões (sem eval) ----------
// Aceita: 1.234,56 | 1234.56 | 120+35 | =3*59,90 | (100+50)/2 | R$ 80
function plAvaliar(texto) {
  let s = String(texto || '').trim();
  if (s === '' || s === '-') return null;
  s = s.replace(/^=/, '').replace(/R\$/gi, '').replace(/\s+/g, '');
  if (s === '') return null;

  const tokens = s.match(/\d[\d.,]*|[+\-*/()]/g);
  if (!tokens || tokens.join('') !== s) return NaN;

  const normNum = (t) => {
    if (t.includes(',')) return parseFloat(t.replace(/\./g, '').replace(',', '.'));
    if (/^\d{1,3}(\.\d{3})+$/.test(t)) return parseFloat(t.replace(/\./g, ''));
    return parseFloat(t);
  };

  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function term() {
    let v = factor();
    while (peek() === '*' || peek() === '/') {
      const op = next();
      const r = factor();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }
  function factor() {
    const t = next();
    if (t === '-') return -factor();
    if (t === '+') return factor();
    if (t === '(') {
      const v = expr();
      if (next() !== ')') throw new Error('parêntese');
      return v;
    }
    if (t !== undefined && /^\d/.test(t)) return normNum(t);
    throw new Error('token');
  }

  try {
    const v = expr();
    if (pos !== tokens.length || !isFinite(v)) return NaN;
    return plRound(v);
  } catch (e) {
    return NaN;
  }
}

// ---------- Acesso aos itens de uma linha em um mês ----------
function plItens(mes, row) {
  if (!mes) return [];
  switch (row.secao) {
    case 'rec':
      return (mes.receitas || []).filter(r => plKey(r.nome) === row.key);
    case 'sai':
      return (mes.custosFixos || []).filter(c => !c.cartaoVinculado && plKey(c.nome) === row.key);
    case 'cardItem':
      return (mes.custosFixos || []).filter(c =>
        c.cartaoVinculado && c.cartaoVinculado.toLowerCase() === row.cartaoKey && plKey(c.nome) === row.key);
    case 'card':
      return (mes.cartoes || []).filter(c => (c.cartao || '').toLowerCase() === row.key);
    default:
      return [];
  }
}

const plValorItem = (row, it) => Number(row.secao === 'card' ? it.fatura : it.valor) || 0;

function plValor(mes, row) {
  const itens = plItens(mes, row);
  if (!itens.length) return null;
  return plRound(itens.reduce((a, it) => a + plValorItem(row, it), 0));
}

function plSomaVinculados(mes, cartaoKey) {
  return plRound((mes.custosFixos || [])
    .filter(c => c.cartaoVinculado && c.cartaoVinculado.toLowerCase() === cartaoKey)
    .reduce((a, c) => a + (Number(c.valor) || 0), 0));
}

function plAjustePiso(mes) {
  const totalCartoes = (mes.cartoes || []).reduce((a, c) => a + (Number(c.fatura) || 0), 0);
  const cfg = (mes.estimativaCartoes !== undefined)
    ? mes.estimativaCartoes
    : (state.config?.estimativaCartoes || { ativa: true, valor: 2000 });
  if (cfg && cfg.ativa && Number(cfg.valor) > 0) return plRound(Math.max(0, Number(cfg.valor) - totalCartoes));
  return 0;
}

// ---------- Modelo: quais linhas e colunas aparecem ----------
function plMesesVisiveis() {
  const idxReal = state.meses.findIndex(m => m.id === plMesRealId());
  const inicio = (PL.mostrarPassados || idxReal < 0) ? 0 : idxReal;
  return { meses: state.meses.slice(inicio), inicio, idxReal };
}

function plMontarModelo(meses) {
  const rec = new Map();
  const sai = new Map();
  const cards = new Map();

  const addRow = (mapa, key, dados) => { if (!mapa.has(key)) mapa.set(key, dados); };

  meses.forEach(m => {
    (m.receitas || []).forEach(r => {
      const k = plKey(r.nome);
      addRow(rec, k, { secao: 'rec', key: k, nome: plBaseNome(r.nome) });
    });
    (m.cartoes || []).forEach(c => {
      const k = (c.cartao || '').toLowerCase();
      addRow(cards, k, { secao: 'card', key: k, nome: c.cartao, filhos: new Map() });
    });
    (m.custosFixos || []).forEach(c => {
      const k = plKey(c.nome);
      if (!c.cartaoVinculado) {
        addRow(sai, k, { secao: 'sai', key: k, nome: plBaseNome(c.nome) });
      } else {
        const ck = c.cartaoVinculado.toLowerCase();
        addRow(cards, ck, { secao: 'card', key: ck, nome: c.cartaoVinculado, filhos: new Map() });
        addRow(cards.get(ck).filhos, k, { secao: 'cardItem', key: k, nome: plBaseNome(c.nome), cartaoKey: ck, cartaoNome: cards.get(ck).nome });
      }
    });
  });

  // Linhas novas criadas na UI (ainda sem valor)
  PL.novasLinhas = PL.novasLinhas.filter(n => {
    const mapa = n.secao === 'rec' ? rec : n.secao === 'sai' ? sai : cards;
    if (mapa.has(n.key)) return false;
    mapa.set(n.key, n.secao === 'card' ? { ...n, filhos: new Map() } : { ...n });
    return true;
  });

  return { rec: [...rec.values()], sai: [...sai.values()], cards: [...cards.values()] };
}

const plRowId = (row) => `${row.secao}|${row.cartaoKey || ''}|${row.key}`;

// ---------- Renderização ----------
function renderPlanilha() {
  const root = document.getElementById('planilha-root');
  if (!root || !state.meses || !state.meses.length) return;

  // Não re-renderiza por baixo de uma célula em edição
  if (PL.editando) return;

  const { meses, idxReal } = plMesesVisiveis();
  const mesRealId = idxReal >= 0 ? state.meses[idxReal].id : null;
  const modelo = plMontarModelo(meses);
  const backupMap = PL.simBackup ? new Map(PL.simBackup.meses.map(m => [m.id, m])) : null;

  PL.linhas = [];
  PL.cols = meses.map(m => m.id);
  PL.rowsById = new Map();

  const colClass = (m) => (m.id === mesRealId ? ' pl-col-hoje' : '') + (m.id === state.mesAtivo ? ' pl-col-ativa' : '');

  const celulaValor = (m, row, extraClass = '') => {
    const itens = plItens(m, row);
    const id = plRowId(row);
    const sel = PL.sel && PL.sel.row === id && PL.sel.mes === m.id;
    let conteudo = '';
    let title = '';
    let cls = 'pl-cell pl-edit' + extraClass + colClass(m) + (sel ? ' pl-sel' : '');

    if (itens.length) {
      const v = plRound(itens.reduce((a, it) => a + plValorItem(row, it), 0));
      const it = itens[0];
      const parc = it.parcelas ? `<span class="pl-tag">${it.parcelas.atual}/${it.parcelas.total}</span>` : '';
      const pago = (it.pago || it.recebido) ? ' pl-pago' : '';
      cls += pago;
      conteudo = `${parc}<span class="pl-num">${plMoney(v)}</span>`;
      if (row.secao === 'card') {
        const vinc = plSomaVinculados(m, row.key);
        if (vinc > 0) title = `Parcelas/assinaturas neste cartão: R$ ${plMoney(vinc)}`;
      }
      if (itens.length > 1) title = `${itens.length} lançamentos com esse nome somados`;
      if (it.obs) title = (title ? title + ' — ' : '') + it.obs;
    } else {
      cls += ' pl-vazio';
      conteudo = '<span class="pl-num pl-dim">·</span>';
    }
    return `<td class="${cls}" data-row="${plEsc(id)}" data-mes="${m.id}"${title ? ` title="${plEsc(title)}"` : ''}>${conteudo}</td>`;
  };

  const linha = (row, opts = {}) => {
    const id = plRowId(row);
    PL.linhas.push(id);
    PL.rowsById.set(id, row);
    const caret = opts.caret !== undefined
      ? `<button class="pl-caret${opts.caret ? ' aberto' : ''}" data-toggle="${plEsc(row.key)}" title="Ver itens vinculados a este cartão">▸</button>`
      : '';
    return `<tr class="pl-row${opts.child ? ' pl-child' : ''}">
      <th class="pl-label" data-row="${plEsc(id)}" title="Duplo clique para renomear em todos os meses">
        <div class="pl-label-inner">${caret}<span class="pl-label-txt">${plEsc(row.nome)}</span>
        <button class="pl-del" data-del="${plEsc(id)}" title="Remover deste mês em diante">×</button></div>
      </th>
      ${meses.map(m => celulaValor(m, row)).join('')}
    </tr>`;
  };

  const secao = (titulo, classe, totais) => `<tr class="pl-sec ${classe}">
      <th class="pl-label"><div class="pl-label-inner"><span class="pl-sec-dot"></span>${titulo}</div></th>
      ${meses.map((m, i) => `<td class="pl-cell${colClass(m)}"><span class="pl-num">${plMoney(totais[i])}</span></td>`).join('')}
    </tr>`;

  const linhaAdd = (secaoId, placeholder) => `<tr class="pl-add">
      <th class="pl-label"><input class="pl-add-input" data-secao="${secaoId}" placeholder="${placeholder}" maxlength="60"></th>
      <td class="pl-cell pl-add-fill" colspan="${meses.length}"></td>
    </tr>`;

  const resumoRow = (rotulo, valores, classe = '', fmt = null) => `<tr class="pl-row pl-resumo ${classe}">
      <th class="pl-label"><div class="pl-label-inner"><span class="pl-label-txt">${rotulo}</span></div></th>
      ${meses.map((m, i) => {
        const v = valores[i];
        const neg = v < 0 ? ' pl-neg' : '';
        return `<td class="pl-cell${neg}${colClass(m)}">${fmt ? fmt(v, m, i) : `<span class="pl-num">${plMoney(v)}</span>`}</td>`;
      }).join('')}
    </tr>`;

  // Totais por coluna
  const totRec = meses.map(m => (m.receitas || []).reduce((a, r) => a + (Number(r.valor) || 0), 0));
  const totSai = meses.map(m => (m.custosFixos || []).filter(c => !c.cartaoVinculado).reduce((a, c) => a + (Number(c.valor) || 0), 0));
  const ajustes = meses.map(m => plAjustePiso(m));
  const totCards = meses.map((m, i) => (m.cartoes || []).reduce((a, c) => a + (Number(c.fatura) || 0), 0) + ajustes[i]);
  const despesas = meses.map(m => Number(m.despesasTotais) || 0);
  const ajustesSaldo = meses.map(m => Number(m.ajusteSaldo) || 0);
  const resultado = meses.map((m, i) => plRound(totRec[i] - despesas[i] + ajustesSaldo[i]));
  const saldoAnt = meses.map(m => Number(m.saldoAnterior) || 0);
  const saldoFim = meses.map(m => Number(m.saldoFinal) || 0);

  const menorSaldo = Math.min(...saldoFim);
  const idxMenor = saldoFim.indexOf(menorSaldo);

  let corpo = '';

  // ENTRADAS
  corpo += secao('Entradas', 'pl-sec-rec', totRec);
  modelo.rec.forEach(r => { corpo += linha(r); });
  corpo += linhaAdd('rec', '+ nova entrada');

  // SAÍDAS (fora do cartão)
  corpo += secao('Saídas', 'pl-sec-sai', totSai);
  modelo.sai.forEach(r => { corpo += linha(r); });
  corpo += linhaAdd('sai', '+ nova saída');

  // CARTÕES
  corpo += secao('Cartões', 'pl-sec-card', totCards);
  modelo.cards.forEach(card => {
    const aberto = PL.expandidos.has(card.key);
    corpo += linha(card, { caret: card.filhos.size ? aberto : undefined });
    if (aberto) card.filhos.forEach(f => { corpo += linha(f, { child: true }); });
  });
  if (ajustes.some(a => a > 0)) {
    corpo += resumoRow('Reserva até o piso', ajustes, 'pl-piso', (v) => v > 0
      ? `<span class="pl-num" title="Diferença até o piso estimado de cartões do mês">${plMoney(v)}</span>`
      : '<span class="pl-num pl-dim">·</span>');
  }
  corpo += linhaAdd('card', '+ novo cartão');

  // RESUMO
  corpo += `<tr class="pl-sec pl-sec-resumo"><th class="pl-label"><div class="pl-label-inner"><span class="pl-sec-dot"></span>Resumo</div></th>${meses.map(m => `<td class="pl-cell${colClass(m)}"></td>`).join('')}</tr>`;
  corpo += resumoRow('Saldo anterior', saldoAnt, 'pl-dim-row');
  corpo += resumoRow('Entradas', totRec, 'pl-pos-row');
  corpo += resumoRow('Saídas', despesas.map(v => -v), 'pl-neg-row');
  if (ajustesSaldo.some(a => a !== 0)) {
    corpo += resumoRow('Ajuste de saldo', ajustesSaldo, 'pl-dim-row', (v) => v
      ? `<span class="pl-num" title="Diferença informada à mão no saldo em conta">${plMoney(v)}</span>`
      : '<span class="pl-num pl-dim">·</span>');
  }
  corpo += resumoRow('Resultado do mês', resultado, 'pl-resultado');
  corpo += resumoRow('Saldo final', saldoFim, 'pl-saldo', (v, m, i) => {
    let delta = '';
    if (backupMap && backupMap.has(m.id)) {
      const d = plRound(v - (Number(backupMap.get(m.id).saldoFinal) || 0));
      if (Math.abs(d) >= 0.01) delta = `<span class="pl-delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${plMoney(Math.abs(d))}</span>`;
    }
    const pior = (i === idxMenor && meses.length > 1) ? ' pl-pior' : '';
    return `<span class="pl-num${pior}" ${pior ? 'title="Mês mais apertado do período"' : ''}>${plMoney(v)}</span>${delta}`;
  });

  const cabecalho = `<tr>
      <th class="pl-corner">Lançamento</th>
      ${meses.map(m => `<th class="pl-head${colClass(m)}" data-ir="${m.id}" title="Abrir ${plEsc(m.nome)} na visão detalhada">
        <span>${plEsc(m.nome)}</span>${m.id === mesRealId ? '<small>hoje</small>' : ''}</th>`).join('')}
      <th class="pl-head pl-head-add"><button id="pl-add-mes" title="Adicionar próximo mês">+ Mês</button></th>
    </tr>`;

  const sim = window.modoSimulacao;
  const scrollEl = root.querySelector('.pl-scroll');
  const scroll = scrollEl ? { l: scrollEl.scrollLeft, t: scrollEl.scrollTop } : null;

  root.innerHTML = `
    <div class="pl-toolbar">
      <div class="pl-title">
        <span class="dot-indicator ${sim ? 'amarelo' : 'roxo'}"></span>
        <h3>Planilha</h3>
        <span class="pl-hint">Clique para editar · <kbd>Enter</kbd> salva no mês · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> aplica daqui pra frente · aceita contas tipo <code>120+35</code></span>
      </div>
      <div class="pl-actions">
        <label class="pl-toggle"><input type="checkbox" id="pl-passados" ${PL.mostrarPassados ? 'checked' : ''}> Meses passados</label>
        <button id="pl-btn-sim" class="pl-btn ${sim ? 'ativo' : ''}" title="Testar cenários sem salvar nada">${sim ? 'Simulando…' : 'Simular cenário'}</button>
      </div>
    </div>
    ${sim ? `<div class="pl-sim-banner">
        <span><strong>Modo simulação.</strong> Mexa à vontade: nada é salvo nem sincronizado. Debaixo do saldo final aparece a diferença pro cenário real.</span>
        <div class="pl-sim-actions">
          <button id="pl-sim-descartar" class="pl-btn">Descartar</button>
          <button id="pl-sim-aplicar" class="pl-btn primario">Aplicar de verdade</button>
        </div>
      </div>` : ''}
    <div class="pl-scroll" tabindex="0">
      <table class="pl-table">
        <thead>${cabecalho}</thead>
        <tbody>${corpo}</tbody>
      </table>
    </div>`;

  const novoScroll = root.querySelector('.pl-scroll');
  if (scroll && novoScroll) { novoScroll.scrollLeft = scroll.l; novoScroll.scrollTop = scroll.t; }

  plLigarEventos(root);
}

// ---------- Eventos ----------
function plLigarEventos(root) {
  const scroll = root.querySelector('.pl-scroll');

  root.querySelector('#pl-passados')?.addEventListener('change', (e) => {
    PL.mostrarPassados = e.target.checked;
    renderPlanilha();
  });
  root.querySelector('#pl-btn-sim')?.addEventListener('click', () => window.modoSimulacao ? null : plIniciarSimulacao());
  root.querySelector('#pl-sim-descartar')?.addEventListener('click', plDescartarSimulacao);
  root.querySelector('#pl-sim-aplicar')?.addEventListener('click', plAplicarSimulacao);
  root.querySelector('#pl-add-mes')?.addEventListener('click', () => document.getElementById('btn-add-month')?.click());

  scroll.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const k = toggle.dataset.toggle;
      PL.expandidos.has(k) ? PL.expandidos.delete(k) : PL.expandidos.add(k);
      renderPlanilha();
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) { plRemoverLinha(del.dataset.del); return; }

    const head = e.target.closest('[data-ir]');
    if (head) {
      state.mesAtivo = head.dataset.ir;
      if (window.innerWidth <= 900) navegarSetorMobile('resumo');
      else alternarModoVisualizacao('colunas');
      renderApp();
      return;
    }

    const td = e.target.closest('td.pl-edit');
    if (!td) return;
    const jaSel = PL.sel && PL.sel.row === td.dataset.row && PL.sel.mes === td.dataset.mes;
    if (jaSel) plIniciarEdicao(td.dataset.row, td.dataset.mes);
    else plSelecionar(td.dataset.row, td.dataset.mes);
  });

  scroll.addEventListener('dblclick', (e) => {
    if (PL.editando) return;
    const label = e.target.closest('th.pl-label[data-row]');
    if (label && !e.target.closest('button')) { plRenomearLinha(label.dataset.row); return; }
    const td = e.target.closest('td.pl-edit');
    if (td) plIniciarEdicao(td.dataset.row, td.dataset.mes);
  });

  root.querySelectorAll('.pl-add-input').forEach(inp => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { inp.value = ''; inp.blur(); }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      plCriarLinha(inp.dataset.secao, inp.value.trim());
    });
  });
}

function plVisivel() {
  const q = document.getElementById('quadrante-planilha');
  return q && q.style.display !== 'none';
}

function plSelecionar(rowId, mesId, rolar = true) {
  PL.sel = { row: rowId, mes: mesId };
  const root = document.getElementById('planilha-root');
  if (!root) return;
  root.querySelectorAll('td.pl-sel').forEach(td => td.classList.remove('pl-sel'));
  const td = plCelulaEl(rowId, mesId);
  if (td) {
    td.classList.add('pl-sel');
    if (rolar) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  root.querySelector('.pl-scroll')?.focus({ preventScroll: true });
}

function plCelulaEl(rowId, mesId) {
  const root = document.getElementById('planilha-root');
  if (!root) return null;
  return [...root.querySelectorAll('td.pl-edit')].find(td => td.dataset.row === rowId && td.dataset.mes === mesId) || null;
}

function plMover(dLinha, dCol) {
  if (!PL.sel) {
    if (PL.linhas.length && PL.cols.length) plSelecionar(PL.linhas[0], PL.cols[0]);
    return;
  }
  const r = Math.min(PL.linhas.length - 1, Math.max(0, PL.linhas.indexOf(PL.sel.row) + dLinha));
  const c = Math.min(PL.cols.length - 1, Math.max(0, PL.cols.indexOf(PL.sel.mes) + dCol));
  plSelecionar(PL.linhas[r], PL.cols[c]);
}

function plIniciarEdicao(rowId, mesId, textoInicial = null) {
  const row = PL.rowsById.get(rowId);
  const mes = state.meses.find(m => m.id === mesId);
  const td = plCelulaEl(rowId, mesId);
  if (!row || !mes || !td) return;

  plSelecionar(rowId, mesId, true);
  const atual = plValor(mes, row);
  const input = document.createElement('input');
  input.className = 'pl-input';
  input.type = 'text';
  input.autocomplete = 'off';
  input.value = textoInicial !== null ? textoInicial : (atual !== null ? String(atual).replace('.', ',') : '');
  td.classList.add('pl-editando');
  td.innerHTML = '';
  td.appendChild(input);

  // Botão "daqui pra frente" (equivale a Ctrl+Enter; essencial no celular)
  const fwd = document.createElement('button');
  fwd.type = 'button';
  fwd.className = 'pl-input-fwd';
  fwd.textContent = '»';
  fwd.title = 'Aplicar neste mês e nos seguintes (Ctrl+Enter)';
  fwd.addEventListener('mousedown', (e) => e.preventDefault());
  fwd.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  fwd.addEventListener('touchend', (e) => { e.preventDefault(); plConfirmar(true, 0, 0); });
  fwd.addEventListener('click', (e) => { e.preventDefault(); plConfirmar(true, 0, 0); });
  td.appendChild(fwd);

  input.focus();
  if (textoInicial === null) input.select();

  PL.editando = { row: rowId, mes: mesId, input };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      plConfirmar(e.ctrlKey || e.metaKey, e.shiftKey ? -1 : 1, 0);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      plConfirmar(false, 0, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      PL.editando = null;
      renderPlanilha();
      plSelecionar(rowId, mesId, false);
    }
  });
  input.addEventListener('blur', () => {
    // Clique fora: salva só neste mês
    if (PL.editando && PL.editando.input === input) plConfirmar(false, 0, 0, false);
  });
}

function plConfirmar(propagar, dLinha, dCol, refocar = true) {
  const ed = PL.editando;
  if (!ed) return;
  PL.editando = null;

  const texto = ed.input.value;
  const valor = plAvaliar(texto);
  if (Number.isNaN(valor)) {
    mostrarToast(`Não entendi "${texto}". Use número ou conta tipo 120+35.`, false);
    renderPlanilha();
    plSelecionar(ed.row, ed.mes, false);
    return;
  }

  const row = PL.rowsById.get(ed.row);
  const mesIdx = state.meses.findIndex(m => m.id === ed.mes);
  const antes = plValor(state.meses[mesIdx], row);
  const mudou = propagar || (valor === null ? antes !== null : antes === null || Math.abs(antes - valor) >= 0.005);

  if (mudou) plGravarValor(mesIdx, row, valor, propagar);
  else renderPlanilha();

  if (refocar) {
    if (dLinha || dCol) plMover(dLinha, dCol);
    else plSelecionar(ed.row, ed.mes, false);
  }
}

// ---------- Gravação ----------
function plTemplate(row, mesIdx) {
  for (let d = 0; d < state.meses.length; d++) {
    for (const i of [mesIdx - d, mesIdx + d]) {
      if (i < 0 || i >= state.meses.length) continue;
      const it = plItens(state.meses[i], row)[0];
      if (it) return it;
    }
  }
  return null;
}

function plCriarItem(mes, row, valor, tpl) {
  if (row.secao === 'rec') {
    const item = {
      id: plNovoId('rec'),
      nome: tpl ? plBaseNome(tpl.nome) : row.nome,
      valor,
      obs: '',
      recebido: false,
      responsavel: tpl?.responsavel || activeUser
    };
    plCarimbar(item);
    (mes.receitas = mes.receitas || []).push(item);
  } else if (row.secao === 'card') {
    (mes.cartoes = mes.cartoes || []).push({
      cartao: tpl?.cartao || row.nome,
      fatura: valor,
      limite: Number(tpl?.limite) || 0,
      pago: false
    });
  } else {
    const tipo = (tpl && tpl.tipo && tpl.tipo !== 'parcelamento') ? tpl.tipo : 'custo-fixo';
    const item = {
      id: plNovoId('cf'),
      nome: tpl ? plBaseNome(tpl.nome) : row.nome,
      valor,
      parcelas: null,
      pago: false,
      cartaoVinculado: row.secao === 'cardItem' ? (tpl?.cartaoVinculado || row.cartaoNome) : null,
      obs: '',
      tipo,
      responsavel: tpl?.responsavel || activeUser
    };
    if (tpl && tpl.grupoId && !tpl.parcelas) item.grupoId = tpl.grupoId;
    if (tpl && tpl.vencimentoDia) item.vencimentoDia = tpl.vencimentoDia;
    plCarimbar(item);
    (mes.custosFixos = mes.custosFixos || []).push(item);
  }
}

function plRemoverItens(mes, row) {
  if (row.secao === 'rec') {
    mes.receitas = (mes.receitas || []).filter(r => plKey(r.nome) !== row.key);
  } else if (row.secao === 'card') {
    mes.cartoes = (mes.cartoes || []).filter(c => (c.cartao || '').toLowerCase() !== row.key);
  } else {
    const alvo = new Set(plItens(mes, row));
    mes.custosFixos = (mes.custosFixos || []).filter(c => !alvo.has(c));
  }
}

function plGravarValor(mesIdx, row, valor, propagar) {
  const alvos = propagar ? state.meses.slice(mesIdx) : [state.meses[mesIdx]];

  // Cartão com parcelas vinculadas não pode sumir (as parcelas deixariam de contar)
  if (row.secao === 'card' && valor === null) {
    const bloqueado = alvos.find(m => plItens(m, row).length && plSomaVinculados(m, row.key) > 0);
    if (bloqueado) {
      mostrarToast(`${row.nome} tem parcelas vinculadas em ${bloqueado.nome}. Remova-as antes.`, false);
      renderPlanilha();
      return;
    }
  }

  gravarSnapshot();
  const tpl = plTemplate(row, mesIdx);
  let afetados = 0;

  alvos.forEach((mes, j) => {
    const itens = plItens(mes, row);
    if (valor === null) {
      if (itens.length) { plRemoverItens(mes, row); afetados++; }
      return;
    }
    if (itens.length) {
      const outros = itens.slice(1).reduce((a, it) => a + plValorItem(row, it), 0);
      const novo = plRound(valor - outros);
      if (row.secao === 'card') itens[0].fatura = novo;
      else { itens[0].valor = novo; plCarimbar(itens[0]); }
      afetados++;
    } else if (j === 0) {
      plCriarItem(mes, row, valor, tpl);
      afetados++;
    }
  });

  const mesNome = state.meses[mesIdx].nome;
  let msg;
  if (valor === null) msg = propagar ? `${row.nome} removido de ${mesNome} em diante` : `${row.nome} removido de ${mesNome}`;
  else msg = propagar && afetados > 1
    ? `${row.nome}: R$ ${plMoney(valor)} em ${afetados} meses`
    : `${row.nome} em ${mesNome}: R$ ${plMoney(valor)}`;

  salvarMudancas(`Planilha: ${msg}`);
  renderApp();

  // Aviso se a fatura foi puxada pra cima pelas parcelas vinculadas
  if (row.secao === 'card' && valor !== null) {
    const vinc = plSomaVinculados(state.meses[mesIdx], row.key);
    if (vinc > valor) { mostrarToast(`Fatura ajustada para R$ ${plMoney(vinc)} (soma das parcelas no cartão)`, true); return; }
  }
  mostrarToast(window.modoSimulacao ? `Simulação · ${msg}` : msg, true);
}

function plCriarLinha(secaoId, nome) {
  if (!nome) return;
  const key = secaoId === 'card' ? nome.toLowerCase() : plKey(nome);
  const id = `${secaoId}||${key}`;
  if (PL.rowsById.has(id)) {
    mostrarToast(`"${nome}" já existe nessa seção.`, false);
    plSelecionar(id, plMesRealId());
    return;
  }
  PL.novasLinhas.push({ secao: secaoId, key, nome: secaoId === 'card' ? nome : plBaseNome(nome) });
  renderPlanilha();
  const mesInicial = PL.cols.includes(plMesRealId()) ? plMesRealId() : PL.cols[0];
  plIniciarEdicao(id, mesInicial);
}

function plRemoverLinha(rowId) {
  const row = PL.rowsById.get(rowId);
  if (!row) return;
  const { meses } = plMesesVisiveis();
  const idxReal = state.meses.findIndex(m => m.id === plMesRealId());
  const inicioIdx = idxReal >= 0 ? idxReal : state.meses.indexOf(meses[0]);
  const inicio = state.meses[inicioIdx];

  // Linha só existe na UI
  if (!state.meses.some(m => plItens(m, row).length)) {
    PL.novasLinhas = PL.novasLinhas.filter(n => !(n.secao === row.secao && n.key === row.key));
    renderPlanilha();
    return;
  }
  if (!confirm(`Remover "${row.nome}" de ${inicio.nome} em diante?\n(Meses anteriores ficam como estão. Dá pra desfazer com Ctrl+Z.)`)) return;
  plGravarValor(inicioIdx, row, null, true);
}

function plRenomearLinha(rowId) {
  const row = PL.rowsById.get(rowId);
  if (!row) return;
  const novo = (prompt(`Renomear "${row.nome}" em todos os meses para:`, row.nome) || '').trim();
  if (!novo || novo === row.nome) return;

  gravarSnapshot();
  state.meses.forEach(m => {
    plItens(m, row).forEach(it => {
      if (row.secao === 'card') {
        it.cartao = novo;
        (m.custosFixos || []).forEach(c => {
          if (c.cartaoVinculado && c.cartaoVinculado.toLowerCase() === row.key) c.cartaoVinculado = novo;
        });
      } else {
        const sufixo = (it.nome.match(/\s*\(\d+\/\d+\)\s*$/) || [''])[0];
        it.nome = novo + sufixo;
        plCarimbar(it);
      }
    });
  });
  if (row.secao === 'card' && PL.expandidos.has(row.key)) {
    PL.expandidos.delete(row.key);
    PL.expandidos.add(novo.toLowerCase());
  }
  PL.sel = null;
  salvarMudancas(`Planilha: "${row.nome}" renomeado para "${novo}"`);
  renderApp();
  mostrarToast(`Renomeado para "${novo}"`, true);
}

// ---------- Modo Simulação ----------
function plIniciarSimulacao() {
  // Se havia push agendado do cenário real, guarda pra mandar depois (o push nunca roda em simulação)
  PL.pushPendente = !!saveTimeout;
  clearTimeout(saveTimeout);
  saveTimeout = null;
  PL.simBackup = JSON.parse(JSON.stringify(state));
  window.modoSimulacao = true;
  document.body.classList.add('modo-simulacao');
  renderApp();
  mostrarToast('Modo simulação: nada será salvo até você aplicar.', false);
}

function plDescartarSimulacao() {
  if (!PL.simBackup) return;
  state = PL.simBackup;
  PL.simBackup = null;
  window.modoSimulacao = false;
  document.body.classList.remove('modo-simulacao');
  recalcularCascata();
  renderApp();
  if (PL.pushPendente && syncConfig.token && syncConfig.repo) syncPushGitHub('Sincronização pendente (pós-simulação)');
  PL.pushPendente = false;
  mostrarToast('Simulação descartada. Voltamos ao cenário real.', false);
}

function plAplicarSimulacao() {
  if (!confirm('Aplicar todas as mudanças da simulação nos dados reais?')) return;
  PL.simBackup = null;
  PL.pushPendente = false;
  window.modoSimulacao = false;
  document.body.classList.remove('modo-simulacao');
  salvarMudancas('Cenário aplicado a partir da simulação');
  renderApp();
  mostrarToast('Simulação aplicada e salva!', false);
}

window.addEventListener('beforeunload', (e) => {
  if (window.modoSimulacao) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- Teclado (estilo planilha) ----------
document.addEventListener('keydown', (e) => {
  if (!plVisivel() || PL.editando) return;
  const root = document.getElementById('planilha-root');
  if (!root || !root.contains(document.activeElement)) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
  if (!PL.sel) return;

  const mapa = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  if (mapa[e.key]) { e.preventDefault(); plMover(...mapa[e.key]); return; }
  if (e.key === 'Tab') { e.preventDefault(); plMover(0, e.shiftKey ? -1 : 1); return; }
  if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); plIniciarEdicao(PL.sel.row, PL.sel.mes); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    const row = PL.rowsById.get(PL.sel.row);
    const mesIdx = state.meses.findIndex(m => m.id === PL.sel.mes);
    if (row && mesIdx >= 0 && plValor(state.meses[mesIdx], row) !== null) plGravarValor(mesIdx, row, null, false);
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[\d=+\-(,.]$/.test(e.key)) {
    e.preventDefault();
    plIniciarEdicao(PL.sel.row, PL.sel.mes, e.key);
  }
});

// Restaura a última visão usada no PC (se era a Planilha, abre nela)
document.addEventListener('DOMContentLoaded', () => {
  try {
    const viaLink = location.hash === '#planilha';
    if ((viaLink || localStorage.getItem('maya_financas_view') === 'planilha') && window.innerWidth > 900) {
      alternarModoVisualizacao('planilha');
    }
  } catch (e) {}
});
