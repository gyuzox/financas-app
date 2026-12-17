/**
 * Finanças — Core Application Logic
 * Gerenciamento financeiro com projeção futura, efeito cascata e sync nativo com GitHub.
 */

// --- ESTADO GLOBAL ---
let state = {
  versao: "1.2",
  ultimaAtualizacao: new Date().toISOString(),
  mesAtivo: "nov-26",
  meses: []
};

let syncConfig = {
  repo: localStorage.getItem('maya_financas_repo') || 'gyuzox/financas',
  branch: localStorage.getItem('maya_financas_branch') || 'main',
  token: localStorage.getItem('maya_financas_token') || '',
  sha: localStorage.getItem('maya_financas_sha') || null
};

// --- USUÁRIO ATIVO DO DISPOSITIVO (GUILHERME / MARIA) ---
let activeUser = localStorage.getItem('maya_financas_user') || 'Guilherme';

function atualizarUsuarioUI() {
  const headerName = document.getElementById('header-user-name');
  const btnUser = document.getElementById('btn-toggle-user');
  const cfgSelect = document.getElementById('cfg-active-user');

  if (headerName) headerName.textContent = activeUser;
  if (btnUser) {
    btnUser.classList.toggle('user-maria', activeUser === 'Maria');
    btnUser.title = `Usuário deste aparelho: ${activeUser} (Toque para alternar)`;
  }
  if (cfgSelect) cfgSelect.value = activeUser;
}

let saveTimeout = null;

// --- TEMA CLARO / ESCURO ---
const ICONE_TEMA = {
  // No escuro mostra o sol (vai para o claro); no claro mostra a lua
  dark: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg>',
  light: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
};

function aplicarTema(tema) {
  const isLight = tema === 'light';
  if (isLight) document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isLight ? '#f5f6f8' : '#101114');
  const btn = document.getElementById('btn-toggle-theme');
  if (btn) {
    btn.innerHTML = ICONE_TEMA[isLight ? 'light' : 'dark'];
    btn.title = isLight ? 'Mudar para o tema escuro' : 'Mudar para o tema claro';
  }
}

function iniciarTema() {
  aplicarTema(localStorage.getItem('maya_financas_theme') || 'dark');
  const btn = document.getElementById('btn-toggle-theme');
  if (btn) {
    btn.onclick = () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      localStorage.setItem('maya_financas_theme', next);
      aplicarTema(next);
    };
  }
}

// --- FORMATADORES ---
const formatMoney = (val) => {
  const num = Number(val) || 0;
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

// --- PILHA DE DESFAZER (CTRL+Z) & TOASTS ---
const undoStack = [];
let toastTimeout = null;

function gravarSnapshot() {
  try {
    undoStack.push(JSON.parse(JSON.stringify(state)));
    if (undoStack.length > 40) undoStack.shift();
    atualizarBotaoUndo();
  } catch (e) {}
}

function desfazerAcao() {
  if (undoStack.length === 0) return;
  const anterior = undoStack.pop();
  if (anterior) {
    state = anterior;
    if (!window.modoSimulacao) localStorage.setItem('maya_financas_dados', JSON.stringify(state));
    recalcularCascata();
    renderApp();
    atualizarBotaoUndo();
    mostrarToast('Ação desfeita com sucesso!', false);
    if (!window.modoSimulacao && syncConfig.token && syncConfig.repo) {
      syncPushGitHub('Ação desfeita via Ctrl+Z');
    }
  }
}

function atualizarBotaoUndo() {
  const btn = document.getElementById('btn-undo');
  if (btn) btn.disabled = undoStack.length === 0;
}

function mostrarToast(msg, comDesfazer = false) {
  const toast = document.getElementById('toast');
  const txt = document.getElementById('toast-text');
  const btn = document.getElementById('toast-undo-btn');
  if (!toast || !txt) return;

  txt.textContent = msg;
  if (btn) btn.style.display = comDesfazer ? 'inline-flex' : 'none';

  toast.classList.remove('hidden');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.classList.add('hidden');
  }, comDesfazer ? 3000 : 2000);
}

// Botões de Desfazer & Navegação de Meses
document.addEventListener('DOMContentLoaded', () => {
  const btnUndo = document.getElementById('btn-undo');
  if (btnUndo) btnUndo.onclick = desfazerAcao;

  const toast = document.getElementById('toast');
  const btnToastUndo = document.getElementById('toast-undo-btn');
  if (btnToastUndo) {
    btnToastUndo.onclick = (e) => {
      e.stopPropagation();
      desfazerAcao();
      if (toast) toast.classList.add('hidden');
    };
  }

  if (toast) {
    toast.onclick = () => toast.classList.add('hidden');
  }

  // Inicializar Navegação por Swipe em Telas Touch
  initSwipeNavigation();
});

// Gesto de Swipe Touch para Navegação Fluida de Meses
function initSwipeNavigation() {
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;

  const targetArea = document.querySelector('.hero-card') || document.body;
  if (!targetArea) return;

  targetArea.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchStartTime = Date.now();
    }
  }, { passive: true });

  targetArea.addEventListener('touchend', (e) => {
    if (e.changedTouches.length === 1) {
      const diffX = e.changedTouches[0].clientX - touchStartX;
      const diffY = e.changedTouches[0].clientY - touchStartY;
      const elapsed = Date.now() - touchStartTime;

      if (elapsed < 600 && Math.abs(diffX) > 55 && Math.abs(diffY) < 60) {
        if (diffX < 0) {
          mudarMesRelativo(1); // Deslizou para esquerda -> próximo mês
        } else {
          mudarMesRelativo(-1); // Deslizou para direita -> mês anterior
        }
      }
    }
  }, { passive: true });
}

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    const tag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
    if (tag !== 'input' && tag !== 'textarea') {
      e.preventDefault();
      desfazerAcao();
    }
  }
});

// --- CÁLCULO E CASCATA DINÂMICA ---
function recalcularCascata() {
  if (!state.meses || state.meses.length === 0) return;

  for (let i = 0; i < state.meses.length; i++) {
    const mes = state.meses[i];

    // Efeito cascata: só herda do mês anterior se o mês NÃO tiver sido definido manualmente
    if (i > 0 && mes.saldoManual !== true) {
      mes.saldoAnterior = Math.round((state.meses[i - 1].saldoFinal || 0) * 100) / 100;
    }

    // Totais
    const totalReceitas = (mes.receitas || []).reduce((acc, r) => acc + (Number(r.valor) || 0), 0);
    
    // Custos fixos que NÃO são embutidos em cartão (para não duplicar com a fatura do cartão)
    const totalCustosFixos = (mes.custosFixos || [])
      .filter(c => !c.cartaoVinculado)
      .reduce((acc, c) => acc + (Number(c.valor) || 0), 0);
    
    // Garantir que a fatura do cartão cubra no mínimo as parcelas obrigatórias vinculadas a ele
    (mes.cartoes || []).forEach(card => {
      const somaParcelasCard = (mes.custosFixos || [])
        .filter(c => c.cartaoVinculado && c.cartaoVinculado.toLowerCase() === card.cartao.toLowerCase())
        .reduce((sum, c) => sum + (Number(c.valor) || 0), 0);
      
      if (somaParcelasCard > 0) {
        // Se a fatura estiver zerada ou menor que as parcelas reais, ajusta para o valor real das parcelas
        if (!card.fatura || card.fatura < somaParcelasCard) {
          card.fatura = Math.round(somaParcelasCard * 100) / 100;
        }
      }
    });

    const totalCartoesReal = (mes.cartoes || []).reduce((acc, c) => acc + (Number(c.fatura) || 0), 0);

    // Estimativa / Piso mínimo de cartões no fechamento (específico do mês ou herdado da config)
    let impactoCartoes = totalCartoesReal;
    const cfgEstimativa = (mes.estimativaCartoes !== undefined)
      ? mes.estimativaCartoes
      : (state.config?.estimativaCartoes || { ativa: true, valor: 2000 });

    if (cfgEstimativa && cfgEstimativa.ativa && Number(cfgEstimativa.valor) > 0) {
      const piso = Number(cfgEstimativa.valor);
      impactoCartoes = Math.max(totalCartoesReal, piso);
    }

    mes.despesasTotais = Math.round((totalCustosFixos + impactoCartoes) * 100) / 100;
    // Ajuste manual do saldo em conta (Pix ou gasto que não foi lançado) entra no resultado e segue a cascata
    const ajusteSaldo = Number(mes.ajusteSaldo) || 0;
    mes.saldoFinal = Math.round(((Number(mes.saldoAnterior) || 0) + totalReceitas - mes.despesasTotais + ajusteSaldo) * 100) / 100;
  }
}

// --- RENDERIZAÇÃO DA UI ---
function renderApp() {
  recalcularCascata();

  const mesAtual = state.meses.find(m => m.id === state.mesAtivo) || state.meses[0];
  if (!mesAtual) {
    // Aparelho novo, sem dados: deixa claro o que falta em vez de mostrar um app "vazio e sincronizado"
    updateSyncIndicator();
    const titulo = document.getElementById('current-month-title');
    if (titulo) titulo.textContent = syncConfig.token ? 'Carregando…' : 'Sem dados';
    if (!syncConfig.token && !window._avisoSemToken) {
      window._avisoSemToken = true;
      mostrarToast('Coloque o token do GitHub em Configurações para carregar seus dados.', false);
    }
    return;
  }

  renderMonthNav();
  renderHero(mesAtual);
  renderMobileHub(mesAtual);
  renderTimeline();
  renderTimelineMes(mesAtual);
  renderReceitas(mesAtual);
  renderCustosFixos(mesAtual);
  renderCartoes(mesAtual);
  if (typeof renderPlanilha === 'function') renderPlanilha();
  updateSyncIndicator();
  atualizarVisibilidadeMobile();
  aplicarFiltrosLista();
}

// 1. Navegador de Meses Moderno & Fluido
let activePickerYear = null;

function animarTransicaoHero() {
  const hero = document.querySelector('.hero-card');
  if (hero) {
    hero.classList.remove('animate-stagger-in');
    void hero.offsetWidth;
    hero.classList.add('animate-stagger-in');
  }
}

function mudarMesRelativo(direcao) {
  const curIdx = state.meses.findIndex(m => m.id === state.mesAtivo);
  if (curIdx === -1) return;
  const novoIdx = curIdx + direcao;
  if (novoIdx >= 0 && novoIdx < state.meses.length) {
    state.mesAtivo = state.meses[novoIdx].id;
    renderApp();
    animarTransicaoHero();
  }
}

function irParaMesAtualReal() {
  const agora = new Date();
  const nomesMesesCurto = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const mesCurto = nomesMesesCurto[agora.getMonth()];
  const ano2d = String(agora.getFullYear()).slice(-2);
  const targetId = `${mesCurto}-${ano2d}`;

  let idx = state.meses.findIndex(m => m.id.toLowerCase() === targetId);
  if (idx === -1) {
    idx = state.meses.findIndex(m => (m.id || '').includes(ano2d));
  }
  if (idx !== -1) {
    state.mesAtivo = state.meses[idx].id;
    renderApp();
    animarTransicaoHero();
    mostrarToast(`Navegado para ${state.meses[idx].nome}`);
  } else if (state.meses.length > 0) {
    state.mesAtivo = state.meses[0].id;
    renderApp();
  }
}

function renderMonthNav() {
  const curIdx = state.meses.findIndex(m => m.id === state.mesAtivo);
  const mesAtual = state.meses[curIdx] || state.meses[0];
  if (!mesAtual) return;

  const labelEl = document.getElementById('txt-nav-month-label');
  if (labelEl) labelEl.textContent = mesAtual.nome;
  const titleEl = document.getElementById('current-month-title');
  if (titleEl) titleEl.textContent = mesAtual.nome;

  const btnPrev = document.getElementById('btn-month-prev');
  const btnNext = document.getElementById('btn-month-next');
  const btnToday = document.getElementById('btn-month-today');
  const btnTrigger = document.getElementById('btn-month-picker-trigger');

  if (btnPrev) {
    btnPrev.disabled = (curIdx <= 0);
    btnPrev.onclick = () => mudarMesRelativo(-1);
  }
  if (btnNext) {
    btnNext.disabled = (curIdx >= state.meses.length - 1);
    btnNext.onclick = () => mudarMesRelativo(1);
  }
  if (btnToday) {
    btnToday.onclick = () => irParaMesAtualReal();
  }
  if (btnTrigger) {
    btnTrigger.onclick = () => abrirModalMonthPicker();
  }
}

// Modal Seletor de Meses em Grade
function abrirModalMonthPicker() {
  const modal = document.getElementById('modal-month-picker');
  if (!modal) return;

  // Extrair anos disponíveis
  const anosSet = new Set();
  state.meses.forEach(m => {
    const matchAno = (m.nome || '').match(/\b(20\d\d)\b/) || (m.id || '').match(/-(\d\d)$/);
    if (matchAno) {
      if (matchAno[1].length === 4) anosSet.add(parseInt(matchAno[1], 10));
      else if (matchAno[1].length === 2) anosSet.add(2000 + parseInt(matchAno[1], 10));
    }
  });

  const anos = Array.from(anosSet).sort((a, b) => a - b);
  if (anos.length === 0) anos.push(new Date().getFullYear());

  const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
  let curYear = new Date().getFullYear();
  if (mesAtual) {
    const match = (mesAtual.nome || '').match(/\b(20\d\d)\b/) || (mesAtual.id || '').match(/-(\d\d)$/);
    if (match) {
      curYear = match[1].length === 4 ? parseInt(match[1], 10) : (2000 + parseInt(match[1], 10));
    }
  }

  if (!activePickerYear || !anos.includes(activePickerYear)) {
    activePickerYear = anos.includes(curYear) ? curYear : anos[0];
  }

  renderMonthPickerYears(anos);
  renderMonthPickerGrid(activePickerYear);

  modal.classList.remove('hidden');

  const btnClose = document.getElementById('btn-close-month-picker');
  if (btnClose) btnClose.onclick = () => modal.classList.add('hidden');
  modal.onclick = (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  };

  const btnHoje = document.getElementById('btn-month-picker-hoje');
  if (btnHoje) {
    btnHoje.onclick = () => {
      modal.classList.add('hidden');
      irParaMesAtualReal();
    };
  }

  const btnNovo = document.getElementById('btn-month-picker-novo-mes');
  if (btnNovo) {
    btnNovo.onclick = () => {
      modal.classList.add('hidden');
      const addBtn = document.getElementById('btn-add-month');
      if (addBtn) addBtn.click();
    };
  }
}

function renderMonthPickerYears(anos) {
  const container = document.getElementById('month-picker-years');
  if (!container) return;
  container.innerHTML = '';

  anos.forEach(ano => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `month-picker-year-btn ${ano === activePickerYear ? 'active' : ''}`;
    btn.textContent = String(ano);
    btn.onclick = () => {
      activePickerYear = ano;
      renderMonthPickerYears(anos);
      renderMonthPickerGrid(ano);
    };
    container.appendChild(btn);
  });
}

function renderMonthPickerGrid(ano) {
  const grid = document.getElementById('month-picker-months-grid');
  if (!grid) return;
  grid.innerHTML = '';

  const mesesInfo = [
    { num: 1, nome: 'Janeiro', curto: 'jan' },
    { num: 2, nome: 'Fevereiro', curto: 'fev' },
    { num: 3, nome: 'Março', curto: 'mar' },
    { num: 4, nome: 'Abril', curto: 'abr' },
    { num: 5, nome: 'Maio', curto: 'mai' },
    { num: 6, nome: 'Junho', curto: 'jun' },
    { num: 7, nome: 'Julho', curto: 'jul' },
    { num: 8, nome: 'Agosto', curto: 'ago' },
    { num: 9, nome: 'Setembro', curto: 'set' },
    { num: 10, nome: 'Outubro', curto: 'out' },
    { num: 11, nome: 'Novembro', curto: 'nov' },
    { num: 12, nome: 'Dezembro', curto: 'dez' }
  ];

  const ano2d = String(ano).slice(-2);
  const hoje = new Date();
  const mesHojeNum = hoje.getMonth() + 1;
  const anoHoje = hoje.getFullYear();

  mesesInfo.forEach(m => {
    const targetId = `${m.curto}-${ano2d}`;
    const mesCadastrado = state.meses.find(mesItem => mesItem.id.toLowerCase() === targetId);

    const cell = document.createElement('div');
    const isAtivo = mesCadastrado && mesCadastrado.id === state.mesAtivo;
    const isHoje = (ano === anoHoje && m.num === mesHojeNum);

    cell.className = 'month-picker-cell' + 
      (isAtivo ? ' active' : '') + 
      (isHoje ? ' is-today-month' : '') + 
      (!mesCadastrado ? ' disabled' : '');

    let badgeHtml = '';
    if (isAtivo) {
      badgeHtml = '<span class="month-picker-cell-badge badge-atual">Ativo</span>';
    } else if (isHoje) {
      badgeHtml = '<span class="month-picker-cell-badge badge-atual">Hoje</span>';
    } else if (mesCadastrado) {
      badgeHtml = '<span class="month-picker-cell-badge badge-cadastrado">Cadastrado</span>';
    }

    cell.innerHTML = `
      <span class="month-picker-cell-name">${m.nome}</span>
      ${badgeHtml}
    `;

    if (mesCadastrado) {
      cell.onclick = () => {
        state.mesAtivo = mesCadastrado.id;
        const modal = document.getElementById('modal-month-picker');
        if (modal) modal.classList.add('hidden');
        renderApp();
        animarTransicaoHero();
      };
    }

    grid.appendChild(cell);
  });
}

// --- SISTEMA DE ODÔMETRO MECÂNICO / CRONÔMETRO DE ROLETE ---
let previousHeroState = { mesId: null, saldoFinal: null, saldoConta: null, totalReceitas: null, totalDespesas: null };

// Saldo em conta = saldo com que o mês começou + o que já foi marcado + ajuste manual
function calcularSaldoEmConta(mes, semAjuste = false) {
  let total = Number(mes.saldoAnterior) || 0;
  if (!semAjuste) total += Number(mes.ajusteSaldo) || 0;

  // 1. Receitas recebidas (com caixinha marcada)
  (mes.receitas || []).forEach(r => {
    if (r.recebido) {
      total += (Number(r.valor) || 0);
    }
  });

  // 2. Débitos diretos pagos (com caixinha marcada, excluindo embutidos no cartão)
  (mes.custosFixos || []).forEach(c => {
    if (c.pago && !c.cartaoVinculado) {
      total -= (Number(c.valor) || 0);
    }
  });

  // 3. Faturas de cartão pagas (com caixinha marcada)
  (mes.cartoes || []).forEach(card => {
    if (card.pago) {
      total -= (Number(card.fatura) || 0);
    }
  });

  return Math.round(total * 100) / 100;
}

function parseFormattedNumber(val) {
  const sign = val < 0 ? '-' : '';
  const str = formatMoney(Math.abs(val));
  const [intPart, decPart] = str.split(',');
  const intDigits = intPart.replace(/\D/g, '').split('').map(Number);
  const decDigits = decPart.replace(/\D/g, '').split('').map(Number);
  return { sign, intDigits, decDigits, fullStr: (val < 0 ? '-' : '') + str };
}

function getDigitSequence(oldDigit, newDigit, isUp) {
  const dOld = parseInt(oldDigit, 10);
  const dNew = parseInt(newDigit, 10);
  if (isNaN(dOld) || isNaN(dNew)) return [dNew];
  if (dOld === dNew) return [dNew];

  const seq = [];
  if (isUp) {
    let curr = dOld;
    seq.push(curr);
    while (curr !== dNew) {
      curr = (curr + 1) % 10;
      seq.push(curr);
    }
  } else {
    let curr = dOld;
    seq.push(curr);
    while (curr !== dNew) {
      curr = (curr - 1 + 10) % 10;
      seq.push(curr);
    }
  }
  return seq;
}

function showDeltaFeedback(diff) {
  const badge = document.getElementById('hero-delta-badge');
  const saldoEl = document.getElementById('hero-saldo-final');
  if (!badge) return;

  const isUp = diff > 0;
  const absDiff = Math.abs(diff);

  badge.textContent = `${isUp ? '+' : '-'}R$ ${formatMoney(absDiff)}`;
  badge.className = `hero-delta-badge ${isUp ? 'delta-up' : 'delta-down'}`;

  if (saldoEl) {
    saldoEl.classList.remove('glow-verde', 'glow-vermelho');
    void saldoEl.offsetWidth;
    saldoEl.classList.add(isUp ? 'glow-verde' : 'glow-vermelho');
  }

  requestAnimationFrame(() => {
    badge.classList.remove('hidden');
    badge.classList.add(isUp ? 'animating-up' : 'animating-down');
  });

  clearTimeout(badge._timeout);
  badge._timeout = setTimeout(() => {
    badge.className = 'hero-delta-badge hidden';
  }, 1900);
}

function showDeltaFeedbackConta(diff) {
  const badge = document.getElementById('hero-delta-badge-conta');
  const saldoEl = document.getElementById('hero-saldo-conta');
  if (!badge) return;

  const isUp = diff > 0;
  const absDiff = Math.abs(diff);

  badge.textContent = `${isUp ? '+' : '-'}R$ ${formatMoney(absDiff)}`;
  badge.className = `hero-delta-badge ${isUp ? 'delta-up' : 'delta-down'}`;

  if (saldoEl) {
    saldoEl.classList.remove('glow-verde', 'glow-vermelho');
    void saldoEl.offsetWidth;
    saldoEl.classList.add(isUp ? 'glow-verde' : 'glow-vermelho');
  }

  requestAnimationFrame(() => {
    badge.classList.remove('hidden');
    badge.classList.add(isUp ? 'animating-up' : 'animating-down');
  });

  clearTimeout(badge._timeout);
  badge._timeout = setTimeout(() => {
    badge.className = 'hero-delta-badge hidden';
  }, 1900);
}

function triggerOdometerRoll(containerEl, oldVal, newVal) {
  const isUp = newVal > oldVal;
  const oldParsed = parseFormattedNumber(oldVal);
  const newParsed = parseFormattedNumber(newVal);
  const targetStr = newParsed.fullStr;

  const newInts = newParsed.intDigits;
  const oldInts = oldParsed.intDigits;

  const cols = [];
  let intDigitIdx = 0;
  const commaPos = targetStr.indexOf(',');

  for (let i = 0; i < targetStr.length; i++) {
    const ch = targetStr[i];
    if (ch === '-' || ch === '.' || ch === ',') {
      cols.push({ type: 'static', char: ch });
      continue;
    }

    if (commaPos === -1 || i < commaPos) {
      const distFromRight = newInts.length - 1 - intDigitIdx;
      intDigitIdx++;
      const oldIdx = oldInts.length - 1 - distFromRight;
      const dOld = (oldIdx >= 0 && oldIdx < oldInts.length) ? oldInts[oldIdx] : 0;
      const dNew = parseInt(ch, 10);
      cols.push({
        type: 'digit',
        oldDigit: dOld,
        newDigit: dNew,
        distFromRight
      });
    } else {
      const decIdx = i - commaPos - 1;
      const dOld = (decIdx < oldParsed.decDigits.length) ? oldParsed.decDigits[decIdx] : 0;
      const dNew = parseInt(ch, 10);
      cols.push({
        type: 'digit',
        oldDigit: dOld,
        newDigit: dNew,
        distFromRight: 1 - decIdx
      });
    }
  }

  let html = '';
  cols.forEach(col => {
    if (col.type === 'static') {
      html += `<span class="odometer-static">${col.char}</span>`;
      return;
    }

    const { oldDigit, newDigit, distFromRight } = col;
    if (oldDigit === newDigit) {
      html += `<span class="odometer-digit"><span class="odometer-reel"><span class="odometer-digit-item">${newDigit}</span></span></span>`;
      return;
    }

    const seq = getDigitSequence(oldDigit, newDigit, isUp);
    const L = seq.length;
    const delayMs = Math.min(distFromRight * 40, 260);

    let itemsHtml = '';
    let initialY = 0;
    let targetY = 0;

    if (isUp) {
      itemsHtml = seq.map(d => `<span class="odometer-digit-item">${d}</span>`).join('');
      initialY = 0;
      targetY = -((L - 1) * 1.18);
    } else {
      const seqRev = seq.slice().reverse();
      itemsHtml = seqRev.map(d => `<span class="odometer-digit-item">${d}</span>`).join('');
      initialY = -((L - 1) * 1.18);
      targetY = 0;
    }

    html += `
      <span class="odometer-digit">
        <span class="odometer-reel" data-target-y="${targetY}" data-delay="${delayMs}" style="transform: translateY(${initialY}em);">
          ${itemsHtml}
        </span>
      </span>
    `;
  });

  containerEl.innerHTML = html;

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const reels = containerEl.querySelectorAll('.odometer-reel[data-target-y]');
      reels.forEach(reel => {
        const targetY = reel.getAttribute('data-target-y');
        const delay = reel.getAttribute('data-delay') || '0';
        reel.style.transition = `transform 0.7s cubic-bezier(0.2, 0.9, 0.3, 1.05) ${delay}ms`;
        reel.style.transform = `translateY(${targetY}em)`;
      });
    });
  });

  clearTimeout(containerEl._odometerTimeout);
  containerEl._odometerTimeout = setTimeout(() => {
    containerEl.textContent = targetStr;
  }, 1100);
}

// 2. Hero Card (Mês Ativo)
function renderHero(mes) {
  document.getElementById('current-month-title').textContent = mes.nome;
  
  const fechamentoEl = document.getElementById('txt-fechamento-data');
  if (fechamentoEl) {
    fechamentoEl.textContent = mes.fechamento || '06/--';
  }

  const isSameMonth = previousHeroState.mesId === mes.id;

  // 1. Saldo em Conta (Realizado pelas caixinhas marcadas)
  const saldoContaEl = document.getElementById('hero-saldo-conta');
  const newSaldoConta = calcularSaldoEmConta(mes);
  const isContaPositivo = newSaldoConta >= 0;

  if (saldoContaEl) {
    saldoContaEl.className = `value ${isContaPositivo ? 'verde' : 'vermelho'}`;
    const oldSaldoConta = isSameMonth ? previousHeroState.saldoConta : null;

    if (oldSaldoConta !== null && Math.abs(newSaldoConta - oldSaldoConta) >= 0.005) {
      triggerOdometerRoll(saldoContaEl, oldSaldoConta, newSaldoConta);
    } else {
      saldoContaEl.textContent = formatMoney(newSaldoConta);
    }
  }

  // 2. Resultado Previsto (Projetado Fim do Mês)
  const saldoFinalEl = document.getElementById('hero-saldo-final');
  const isPositivo = mes.saldoFinal >= 0;

  if (saldoFinalEl) {
    saldoFinalEl.className = `value ${isPositivo ? 'verde' : 'vermelho'}`;
    const oldSaldo = isSameMonth ? previousHeroState.saldoFinal : null;
    const newSaldo = Number(mes.saldoFinal) || 0;

    if (oldSaldo !== null && Math.abs(newSaldo - oldSaldo) >= 0.005) {
      triggerOdometerRoll(saldoFinalEl, oldSaldo, newSaldo);
    } else {
      saldoFinalEl.textContent = formatMoney(newSaldo);
    }
  }

  document.getElementById('hero-saldo-anterior').textContent = `R$ ${formatMoney(mes.saldoAnterior)}`;

  // Legendas que explicam o número de cima com o que ainda está em aberto
  const faltaReceber = (mes.receitas || []).filter(r => !r.recebido).reduce((a, r) => a + (Number(r.valor) || 0), 0);
  const faltaPagar = (mes.custosFixos || []).filter(c => !c.pago && !c.cartaoVinculado).reduce((a, c) => a + (Number(c.valor) || 0), 0)
    + (mes.cartoes || []).filter(c => !c.pago).reduce((a, c) => a + (Number(c.fatura) || 0), 0);
  const hintConta = document.getElementById('hero-hint-conta');
  if (hintConta) {
    const ajuste = Number(mes.ajusteSaldo) || 0;
    const txtAjuste = ajuste ? ` · ajuste ${ajuste > 0 ? '+' : '−'}R$ ${formatMoney(Math.abs(ajuste))}` : '';
    hintConta.textContent = ((faltaReceber || faltaPagar)
      ? `Falta receber R$ ${formatMoney(faltaReceber)} · falta pagar R$ ${formatMoney(faltaPagar)}`
      : 'Tudo do mês já foi marcado') + txtAjuste;
  }
  const hintPrev = document.getElementById('hero-hint-previsto');
  if (hintPrev) {
    const sobra = Number(mes.saldoFinal) || 0;
    hintPrev.textContent = sobra >= 0
      ? `O que deve sobrar no fechamento${mes.fechamento ? ' (' + mes.fechamento + ')' : ''}`
      : `Faltam R$ ${formatMoney(Math.abs(sobra))} para fechar no zero`;
  }

  const totalReceitas = (mes.receitas || []).reduce((acc, r) => acc + (Number(r.valor) || 0), 0);
  const recEl = document.getElementById('hero-receitas-total');
  recEl.textContent = `+R$ ${formatMoney(totalReceitas)}`;

  const despEl = document.getElementById('hero-despesas-total');
  despEl.textContent = `-R$ ${formatMoney(mes.despesasTotais)}`;

  if (isSameMonth && previousHeroState.totalReceitas !== null && previousHeroState.totalReceitas !== totalReceitas) {
    recEl.classList.add('glow-verde');
    setTimeout(() => recEl.classList.remove('glow-verde'), 800);
  }
  if (isSameMonth && previousHeroState.totalDespesas !== null && previousHeroState.totalDespesas !== Number(mes.despesasTotais)) {
    despEl.classList.add('glow-vermelho');
    setTimeout(() => despEl.classList.remove('glow-vermelho'), 800);
  }

  // 3. Barra de Comprometimento / Saúde Financeira do Mês
  const pctDespesas = totalReceitas > 0 ? Math.min(Math.round((Number(mes.despesasTotais) / totalReceitas) * 100), 100) : (Number(mes.despesasTotais) > 0 ? 100 : 0);
  const barEl = document.getElementById('hero-budget-bar');
  const pctTxt = document.getElementById('hero-budget-pct-text');
  const diffTxt = document.getElementById('hero-budget-diff-text');

  if (barEl && pctTxt) {
    barEl.style.width = `${pctDespesas}%`;
    pctTxt.textContent = `${pctDespesas}%`;

    if (diffTxt) {
      const saldoProj = Number(mes.saldoFinal) || 0;
      if (saldoProj >= 0) {
        diffTxt.textContent = `Sobra prevista: R$ ${formatMoney(saldoProj)}`;
        diffTxt.className = 'verde';
      } else {
        diffTxt.textContent = `Déficit previsto: -R$ ${formatMoney(Math.abs(saldoProj))}`;
        diffTxt.className = 'vermelho';
      }
    }

    if (pctDespesas < 75) {
      barEl.className = 'hero-budget-bar seguro';
      pctTxt.className = 'mono verde';
    } else if (pctDespesas < 92) {
      barEl.className = 'hero-budget-bar atencao';
      pctTxt.className = 'mono';
    } else {
      barEl.className = 'hero-budget-bar critico';
      pctTxt.className = 'mono vermelho';
    }
  }

  previousHeroState = {
    mesId: mes.id,
    saldoFinal: Number(mes.saldoFinal) || 0,
    saldoConta: newSaldoConta,
    totalReceitas,
    totalDespesas: Number(mes.despesasTotais) || 0
  };
}

// --- NAVEGAÇÃO MOBILE E DESKTOP (ESTILO FUT38 CARREIRA) ---
let activeMobileSector = 'resumo'; // 'resumo' | 'creditos' | 'debitos' | 'cartoes' | 'cronograma'
let activeDesktopView = 'colunas'; // 'colunas' | 'cronograma'

function getAnoEMesDoId(mesId) {
  const partes = (mesId || '').split('-');
  const mapaMeses = {
    'jan': 0, 'fev': 1, 'mar': 2, 'abr': 3, 'mai': 4, 'jun': 5,
    'jul': 6, 'ago': 7, 'set': 8, 'out': 9, 'nov': 10, 'dez': 11
  };
  const mesStr = partes[0]?.toLowerCase();
  const anoStr = partes[1];
  const mesIndex = mapaMeses[mesStr] !== undefined ? mapaMeses[mesStr] : new Date().getMonth();
  const ano = anoStr ? (2000 + parseInt(anoStr, 10)) : new Date().getFullYear();
  return { ano, mesIndex };
}

window.alternarModoVisualizacao = function(modo) {
  activeDesktopView = modo || 'colunas';
  try { localStorage.setItem('maya_financas_view', activeDesktopView); } catch (e) {}
  const tabCol = document.getElementById('tab-btn-colunas');
  const tabCro = document.getElementById('tab-btn-cronograma');
  const tabPla = document.getElementById('tab-btn-planilha');
  if (tabCol) tabCol.classList.toggle('active', activeDesktopView === 'colunas');
  if (tabCro) tabCro.classList.toggle('active', activeDesktopView === 'cronograma');
  if (tabPla) tabPla.classList.toggle('active', activeDesktopView === 'planilha');
  if (activeDesktopView === 'planilha' && typeof renderPlanilha === 'function') renderPlanilha();
  atualizarVisibilidadeMobile();
};

window.navegarSetorMobile = function(setor) {
  activeMobileSector = setor || 'resumo';
  atualizarVisibilidadeMobile();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

function atualizarVisibilidadeMobile() {
  const isMobile = window.innerWidth <= 900;
  const hub = document.getElementById('mobile-hub');
  const detailsGrid = document.querySelector('.details-grid');
  const qCreditos = document.getElementById('quadrante-creditos');
  const qDebitos = document.getElementById('quadrante-debitos');
  const qCartoes = document.getElementById('quadrante-cartoes');
  const qCronograma = document.getElementById('quadrante-cronograma');
  const timelineSidebar = document.getElementById('timeline-sidebar');
  const qPlanilha = document.getElementById('quadrante-planilha');

  if (!hub || !detailsGrid) return;

  // Busca e "ocultar pagos" só fazem sentido onde há lista de lançamentos
  const toolbar = document.getElementById('lista-toolbar');
  if (toolbar) {
    const comLista = isMobile
      ? ['creditos', 'debitos', 'cartoes'].includes(activeMobileSector)
      : activeDesktopView === 'colunas';
    toolbar.style.display = comLista ? '' : 'none';
  }

  if (!isMobile) {
    // Desktop: seletor de visualização (Colunas vs Cronograma vs Planilha)
    hub.style.display = 'none';
    document.body.classList.remove('setor-detalhe');

    if (activeDesktopView === 'planilha') {
      detailsGrid.style.display = 'none';
      if (qPlanilha) qPlanilha.style.display = 'flex';
      if (timelineSidebar) timelineSidebar.style.display = 'none';
      return;
    }
    if (qPlanilha) qPlanilha.style.display = 'none';
    detailsGrid.style.display = 'grid';

    if (activeDesktopView === 'cronograma') {
      if (qCreditos) qCreditos.style.display = 'none';
      if (qDebitos) qDebitos.style.display = 'none';
      if (qCartoes) qCartoes.style.display = 'none';
      if (qCronograma) qCronograma.style.display = 'flex';
    } else {
      if (qCreditos) qCreditos.style.display = 'flex';
      if (qDebitos) qDebitos.style.display = 'flex';
      if (qCartoes) qCartoes.style.display = 'flex';
      if (qCronograma) qCronograma.style.display = 'none';
    }

    if (timelineSidebar) timelineSidebar.style.display = 'flex';
    return;
  }

  // Mobile: garantir fallback seguro para 'resumo'
  if (!activeMobileSector || !['creditos', 'debitos', 'cartoes', 'cronograma', 'planilha'].includes(activeMobileSector)) {
    activeMobileSector = 'resumo';
  }

  // Aba ativa na navegação inferior (Planilha abre pelo Resumo, então acende o Resumo)
  const setorNav = activeMobileSector === 'planilha' ? 'resumo' : activeMobileSector;
  document.querySelectorAll('.bottom-nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.setor === setorNav);
  });

  // Nas abas de detalhe fica só a troca de mês; os saldos ficam na aba Resumo
  document.body.classList.toggle('setor-detalhe', activeMobileSector !== 'resumo');

  if (qPlanilha) qPlanilha.style.display = (activeMobileSector === 'planilha') ? 'flex' : 'none';
  if (activeMobileSector === 'planilha') {
    hub.style.display = 'none';
    detailsGrid.style.display = 'none';
    if (timelineSidebar) timelineSidebar.style.display = 'none';
    return;
  }

  if (activeMobileSector === 'resumo') {
    hub.style.display = 'flex';
    detailsGrid.style.display = 'none';
    if (timelineSidebar) timelineSidebar.style.display = 'none';
  } else {
    hub.style.display = 'none';
    detailsGrid.style.display = 'block';
    if (timelineSidebar) timelineSidebar.style.display = 'none';

    if (qCreditos) qCreditos.style.display = (activeMobileSector === 'creditos') ? 'flex' : 'none';
    if (qDebitos) qDebitos.style.display = (activeMobileSector === 'debitos') ? 'flex' : 'none';
    if (qCartoes) qCartoes.style.display = (activeMobileSector === 'cartoes') ? 'flex' : 'none';
    if (qCronograma) qCronograma.style.display = (activeMobileSector === 'cronograma') ? 'flex' : 'none';

  }
}

window.addEventListener('resize', atualizarVisibilidadeMobile);

function renderMobileHub(mes) {
  const elMetaCred = document.getElementById('hub-creditos-meta');
  const elValCred = document.getElementById('hub-creditos-val');
  const elMetaDeb = document.getElementById('hub-debitos-meta');
  const elValDeb = document.getElementById('hub-debitos-val');
  const elMetaCard = document.getElementById('hub-cartoes-meta');
  const elValCard = document.getElementById('hub-cartoes-val');
  const elMetaCrono = document.getElementById('hub-cronograma-meta');
  const elValCrono = document.getElementById('hub-cronograma-val');
  const strip = document.getElementById('mobile-timeline-strip');

  const totalReceitas = (mes.receitas || []).reduce((acc, r) => acc + (Number(r.valor) || 0), 0);
  const totalCustosFixos = (mes.custosFixos || [])
    .filter(c => !c.cartaoVinculado)
    .reduce((acc, c) => acc + (Number(c.valor) || 0), 0);

  const totalCartoesReal = (mes.cartoes || []).reduce((acc, c) => acc + (Number(c.fatura) || 0), 0);
  const cfgEstimativa = (mes.estimativaCartoes !== undefined)
    ? mes.estimativaCartoes
    : (state.config?.estimativaCartoes || { ativa: true, valor: 2000 });

  let impactoCartoes = totalCartoesReal;
  if (cfgEstimativa && cfgEstimativa.ativa && Number(cfgEstimativa.valor) > 0) {
    impactoCartoes = Math.max(totalCartoesReal, Number(cfgEstimativa.valor));
  }

  const recCount = (mes.receitas || []).length;
  const recPagos = (mes.receitas || []).filter(r => r.recebido).length;
  if (elMetaCred) elMetaCred.textContent = `${recCount} lançamento${recCount !== 1 ? 's' : ''} (${recPagos} recebido${recPagos !== 1 ? 's' : ''})`;
  if (elValCred) elValCred.textContent = `+R$ ${formatMoney(totalReceitas)}`;

  const debCount = (mes.custosFixos || []).length;
  const debPagos = (mes.custosFixos || []).filter(c => c.pago).length;
  if (elMetaDeb) elMetaDeb.textContent = `${debCount} lançamento${debCount !== 1 ? 's' : ''} (${debPagos} pago${debPagos !== 1 ? 's' : ''})`;
  if (elValDeb) elValDeb.textContent = `-R$ ${formatMoney(totalCustosFixos)}`;

  const cardCount = (mes.cartoes || []).length;
  if (elMetaCard) {
    elMetaCard.textContent = cfgEstimativa.ativa 
      ? `${cardCount} cartões (Est. R$ ${formatMoney(impactoCartoes)})`
      : `${cardCount} cartões`;
  }
  if (elValCard) elValCard.textContent = `R$ ${formatMoney(impactoCartoes)}`;

  // Métricas do Hub para o Cronograma
  const todosLancamentos = [...(mes.receitas || []), ...(mes.custosFixos || [])];
  const comData = todosLancamentos.filter(it => it.vencimentoDia || it.dataVencimento);
  if (elMetaCrono) elMetaCrono.textContent = `${comData.length} de ${todosLancamentos.length} com data definida`;
  if (elValCrono) elValCrono.textContent = `${comData.length} agendado${comData.length !== 1 ? 's' : ''}`;

  if (strip) {
    strip.innerHTML = '';
    const currentIndex = state.meses.findIndex(m => m.id === state.mesAtivo);
    const futureMonths = (currentIndex !== -1) ? state.meses.slice(currentIndex + 1) : [];

    if (futureMonths.length === 0) {
      strip.innerHTML = '<span class="helper-text" style="font-size:0.75rem;">Sem meses futuros cadastrados.</span>';
    } else {
      futureMonths.forEach(m => {
        const item = document.createElement('div');
        item.className = 'mobile-timeline-item';
        const isPositivo = (Number(m.saldoFinal) || 0) >= 0;
        item.innerHTML = `
          <span class="m-tl-mes">${m.nome}</span>
          <span class="m-tl-val mono ${isPositivo ? 'verde' : 'vermelho'}">R$ ${formatMoney(m.saldoFinal)}</span>
        `;
        item.onclick = () => {
          state.mesAtivo = m.id;
          renderApp();
        };
        strip.appendChild(item);
      });
    }
  }
}

// 3. Linha do Tempo (Menu Lateral Vertical com Meses Futuros)
function renderTimeline() {
  const container = document.getElementById('timeline-v-list');
  if (!container) return;
  container.innerHTML = '';

  const currentIndex = state.meses.findIndex(m => m.id === state.mesAtivo);
  if (currentIndex === -1) return;

  // Mês aberto + seguintes, com barra proporcional ao resultado (escala comum a todos)
  const meses = state.meses.slice(currentIndex, currentIndex + 13);
  const maxAbs = Math.max(1, ...meses.map(m => Math.abs(Number(m.saldoFinal) || 0)));

  if (meses.length <= 1) {
    container.innerHTML = '<div class="helper-text timeline-v-vazio">Nenhum mês cadastrado depois deste.</div>';
  }

  meses.forEach((mes, i) => {
    const item = document.createElement('div');
    const valor = Number(mes.saldoFinal) || 0;
    const isPositivo = valor >= 0;
    item.className = 'timeline-v-item' + (i === 0 ? ' is-atual' : '');
    const largura = Math.max(2, Math.round((Math.abs(valor) / maxAbs) * 100));

    item.innerHTML = `
      <div class="timeline-v-row">
        <span class="timeline-v-month">${mes.nome}</span>
        <span class="timeline-v-val ${isPositivo ? 'verde' : 'vermelho'}">R$ ${formatMoney(valor)}</span>
      </div>
      <div class="timeline-v-bar"><span class="${isPositivo ? 'pos' : 'neg'}" style="width:${largura}%"></span></div>
    `;
    item.title = i === 0 ? 'Mês aberto' : `Abrir ${mes.nome}`;

    item.onclick = () => {
      state.mesAtivo = mes.id;
      renderApp();
    };

    container.appendChild(item);
  });
}

// --- DRAG & DROP E AGRUPAMENTO DE LANÇAMENTOS ---
let isDraggingActive = false;

function getDebitoTipoCategoria(item) {
  if (item.cartaoVinculado && item.cartaoVinculado.trim() !== '') return 'cartao';
  if (item.parcelas || item.tipo === 'parcelamento') return 'parcelamento';
  if (item.tipo === 'saida') return 'saida';
  return 'custo-fixo';
}

function organizarCustosFixosPorTipo(custos) {
  if (!custos || !Array.isArray(custos)) return [];
  const ordem = { 'custo-fixo': 1, 'parcelamento': 2, 'cartao': 3, 'saida': 4 };
  return [...custos].sort((a, b) => {
    const oA = ordem[getDebitoTipoCategoria(a)] || 99;
    const oB = ordem[getDebitoTipoCategoria(b)] || 99;
    return oA - oB;
  });
}

function habilitarDragAndDropVertical(container, itemSelector, handleSelector, onReordenar) {
  let draggingEl = null;
  let startY = 0;
  let hasMoved = false;

  const onStart = (e) => {
    const handle = e.target.closest(handleSelector);
    if (!handle) return;
    const item = handle.closest(itemSelector);
    if (!item) return;

    draggingEl = item;
    hasMoved = false;
    startY = e.touches ? e.touches[0].clientY : e.clientY;
    isDraggingActive = true;
    draggingEl.classList.add('is-dragging');
  };

  const onMove = (e) => {
    if (!draggingEl) return;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;

    if (Math.abs(clientY - startY) > 3) {
      hasMoved = true;
      if (e.cancelable && e.touches) e.preventDefault();
    }

    const elemUnder = document.elementFromPoint(clientX, clientY);
    if (!elemUnder) return;
    const targetItem = elemUnder.closest(itemSelector);
    if (targetItem && targetItem !== draggingEl && targetItem.parentElement === container) {
      const rect = targetItem.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (clientY < midY) {
        container.insertBefore(draggingEl, targetItem);
      } else {
        container.insertBefore(draggingEl, targetItem.nextSibling);
      }
    }
  };

  const onEnd = () => {
    if (!draggingEl) return;
    draggingEl.classList.remove('is-dragging');
    const wasMoved = hasMoved;
    draggingEl = null;

    if (wasMoved && typeof onReordenar === 'function') {
      onReordenar();
    }

    setTimeout(() => {
      isDraggingActive = false;
    }, 200);
  };

  // Touch Events (Celular / iOS Safari)
  container.addEventListener('touchstart', onStart, { passive: false });
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onEnd);
  window.addEventListener('touchcancel', onEnd);

  // Mouse Events (Desktop)
  container.addEventListener('mousedown', onStart);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onEnd);
}

// --- PEÇAS COMPARTILHADAS DAS LINHAS DE LANÇAMENTO ---
const ICONE_ARRASTAR = (id) => `
  <div class="item-drag-handle" title="Arraste para reordenar" data-id="${id}">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="5" y1="8" x2="19" y2="8"></line><line x1="5" y1="12" x2="19" y2="12"></line><line x1="5" y1="16" x2="19" y2="16"></line></svg>
  </div>`;

// Junta os detalhes da linha numa legenda discreta: "Neon · dia 05 · Maria"
function montarMetaItem(partes) {
  const validas = (partes || []).filter(p => p && String(p).trim() !== '');
  if (validas.length === 0) return '';
  return `<span class="item-meta">${validas.join('<span class="meta-sep">·</span>')}</span>`;
}

function rotuloVencimento(item) {
  const dia = item.vencimentoDia || (item.dataVencimento ? parseInt(item.dataVencimento.split('-')[2], 10) : null);
  return dia ? `dia ${String(dia).padStart(2, '0')}` : '';
}

// Mostra o responsável só quando não é quem está usando o aparelho (Casa sempre aparece)
function rotuloResponsavel(resp) {
  if (resp === 'Ambos') return 'Casa';
  if (!resp || resp === activeUser) return '';
  return resp;
}

function estadoVazio(texto, rotuloBotao, acao) {
  return `
    <div class="empty-state-card">
      <span class="empty-state-text">${texto}</span>
      ${rotuloBotao ? `<button type="button" class="empty-state-btn" onclick="${acao}">${rotuloBotao}</button>` : ''}
    </div>`;
}

// Grupos de saídas recolhíveis. "No cartão" começa fechado: esses itens já estão dentro das faturas.
let gruposFechados = (() => {
  try {
    const salvo = localStorage.getItem('maya_financas_grupos_fechados');
    return salvo ? JSON.parse(salvo) : ['cartao'];
  } catch (e) { return ['cartao']; }
})();

function alternarGrupo(id, section) {
  const fechar = !gruposFechados.includes(id);
  gruposFechados = fechar ? [...gruposFechados, id] : gruposFechados.filter(g => g !== id);
  try { localStorage.setItem('maya_financas_grupos_fechados', JSON.stringify(gruposFechados)); } catch (e) {}
  if (section) {
    section.classList.toggle('is-fechado', fechar);
    section.querySelector('.debito-grupo-header')?.setAttribute('aria-expanded', String(!fechar));
  }
}

// --- FILTROS DAS LISTAS: busca por nome e ocultar pagos ---
let filtroBusca = '';

function normalizarTexto(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function aplicarFiltrosLista() {
  const termo = normalizarTexto(filtroBusca.trim());
  document.body.classList.toggle('buscando', termo !== '');

  document.querySelectorAll('#receitas-list .item-row, #custos-fixos-list .item-row, #cartoes-list .credit-card-box').forEach(el => {
    const nome = el.querySelector('.item-name, .cc-name')?.textContent || '';
    const meta = el.querySelector('.item-meta')?.textContent || '';
    el.classList.toggle('fora-da-busca', termo !== '' && !normalizarTexto(nome + ' ' + meta).includes(termo));
  });

  // Esconde grupos que ficaram sem nenhum item visível
  document.querySelectorAll('.debito-grupo-section').forEach(sec => {
    const ocultarPagos = document.body.classList.contains('ocultar-pagos');
    const visiveis = Array.from(sec.querySelectorAll('.item-row')).filter(r =>
      !r.classList.contains('fora-da-busca') && !(ocultarPagos && r.classList.contains('item-pago')));
    sec.classList.toggle('grupo-vazio', visiveis.length === 0);
  });
}

function iniciarFiltrosLista() {
  const busca = document.getElementById('input-busca');
  if (busca) {
    busca.addEventListener('input', () => { filtroBusca = busca.value; aplicarFiltrosLista(); });
    busca.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { busca.value = ''; filtroBusca = ''; aplicarFiltrosLista(); busca.blur(); }
    });
  }
  const chk = document.getElementById('chk-ocultar-pagos');
  const salvo = localStorage.getItem('maya_financas_ocultar_pagos') === '1';
  document.body.classList.toggle('ocultar-pagos', salvo);
  if (chk) {
    chk.checked = salvo;
    chk.addEventListener('change', () => {
      document.body.classList.toggle('ocultar-pagos', chk.checked);
      try { localStorage.setItem('maya_financas_ocultar_pagos', chk.checked ? '1' : '0'); } catch (e) {}
      aplicarFiltrosLista();
    });
  }
  // "/" leva direto para a busca
  window.addEventListener('keydown', (e) => {
    if (e.key !== '/' || !busca) return;
    const tag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
    if (['input', 'textarea', 'select'].includes(tag)) return;
    if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
    e.preventDefault();
    busca.focus();
  });
}

function atualizarSubtitulo(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

// 4. Receitas
function renderReceitas(mes) {
  const list = document.getElementById('receitas-list');
  list.innerHTML = '';

  const recs = mes.receitas || [];
  const totalRec = recs.reduce((a, r) => a + (Number(r.valor) || 0), 0);
  const recebidas = recs.filter(r => r.recebido).length;
  atualizarSubtitulo('sub-receitas', recs.length
    ? `R$ ${formatMoney(totalRec)} · ${recebidas}/${recs.length} recebidas`
    : '');

  if (!mes.receitas || mes.receitas.length === 0) {
    list.innerHTML = estadoVazio('Nenhuma entrada neste mês.', 'Adicionar entrada', "abrirModalItem('receita')");
    return;
  }

  mes.receitas.forEach((r, idx) => {
    r.id = r.id || ('rec_' + (r.nome || 'item') + '_' + idx);
    const row = document.createElement('div');
    row.className = 'item-row' + (r.recebido ? ' item-pago' : '');
    row.dataset.itemId = r.id;

    const meta = montarMetaItem([rotuloVencimento(r), rotuloResponsavel(r.responsavel), r.obs]);

    row.innerHTML = `
      <div class="item-left">
        <button class="item-check-btn ${r.recebido ? 'checked' : ''}" data-idx="${idx}" title="${r.recebido ? 'Recebido' : 'Marcar como recebido'}" aria-label="Marcar como recebido">✓</button>
        <div class="item-info">
          <span class="item-name">${r.nome}</span>
          ${meta}
        </div>
      </div>
      <div class="item-right">
        <span class="item-value verde">+R$ ${formatMoney(r.valor)}</span>
        ${ICONE_ARRASTAR(r.id)}
      </div>
    `;

    // Toggle recebido
    const checkBtn = row.querySelector('.item-check-btn');
    checkBtn.onclick = (e) => {
      e.stopPropagation();
      r.recebido = !r.recebido;
      salvarMudancas('Atualiza status de receita');
      renderApp();
    };

    // Clique na linha abre modal de edição (apenas se não estiver arrastando)
    row.onclick = () => {
      if (isDraggingActive) return;
      abrirModalItem('receita', idx, r);
    };

    list.appendChild(row);
  });

  // Habilitar Drag & Drop vertical por toque / mouse nas receitas
  habilitarDragAndDropVertical(list, '.item-row', '.item-drag-handle', () => {
    const ordenadosIds = Array.from(list.children).map(el => el.dataset.itemId).filter(Boolean);
    if (ordenadosIds.length === mes.receitas.length) {
      gravarSnapshot();
      mes.receitas.sort((a, b) => ordenadosIds.indexOf(a.id) - ordenadosIds.indexOf(b.id));
      salvarMudancas('Reordenação de receitas por arraste');
      renderApp();
    }
  });
}

// Cancelamento de Assinatura nos Meses Seguintes
async function cancelarAssinatura(idx, nome) {
  const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
  if (!mesAtual) return;
  const mesIndex = state.meses.findIndex(m => m.id === state.mesAtivo);

  const confirmou = confirm(`Deseja cancelar a assinatura "${nome}" a partir do próximo mês?\n\nEla será MANTIDA neste mês (${mesAtual.nome}) e REMOVIDA de todos os meses futuros.`);
  if (!confirmou) return;

  gravarSnapshot();
  let mesesAfetados = 0;
  const baseNome = (nome || '').trim().toLowerCase();

  for (let i = mesIndex + 1; i < state.meses.length; i++) {
    const futMes = state.meses[i];
    if (!futMes.custosFixos) continue;
    const initialLen = futMes.custosFixos.length;
    futMes.custosFixos = futMes.custosFixos.filter(c => {
      const match = (c.nome || '').trim().toLowerCase() === baseNome;
      return !match;
    });
    if (futMes.custosFixos.length < initialLen) mesesAfetados++;
  }

  salvarMudancas(`Cancelamento da assinatura "${nome}" nos meses futuros`);
  renderApp();
  mostrarToast(`Assinatura "${nome}" cancelada a partir do próximo mês (${mesesAfetados} meses atualizados).`);
}

// 5. Custos Fixos & Parcelamentos (Agrupados por Tipo e com Reordenação por Arraste)
function renderCustosFixos(mes) {
  const list = document.getElementById('custos-fixos-list');
  list.innerHTML = '';

  const custos = mes.custosFixos || [];
  const diretos = custos.filter(c => !c.cartaoVinculado);
  const totalDiretos = diretos.reduce((a, c) => a + (Number(c.valor) || 0), 0);
  const pagosDiretos = diretos.filter(c => c.pago).length;
  atualizarSubtitulo('sub-debitos', diretos.length
    ? `<span title="Total pago fora do cartão (débito, boleto, Pix)">R$ ${formatMoney(totalDiretos)}</span> · ${pagosDiretos}/${diretos.length} pagas`
    : '');

  if (!mes.custosFixos || mes.custosFixos.length === 0) {
    list.innerHTML = estadoVazio('Nenhuma saída neste mês.', 'Lançar saída', "abrirModalItem('saida')");
    return;
  }

  // Garantir que todos os débitos possuam um ID estável
  mes.custosFixos.forEach((c, idx) => {
    c.id = c.id || ('cf_' + (c.nome || 'item') + '_' + idx);
  });

  // Garantir agrupamento estrito por tipo na ordem: Custos Fixos -> Parcelamentos -> Cartão -> Saídas Únicas
  mes.custosFixos = organizarCustosFixosPorTipo(mes.custosFixos);

  // Configuração dos 4 grupos
  const gruposConfig = [
    { id: 'custo-fixo', label: 'Fixos e recorrentes', classHeader: 'grupo-custo-fixo' },
    { id: 'parcelamento', label: 'Parcelamentos', classHeader: 'grupo-parcelamento' },
    { id: 'cartao', label: 'No cartão', classHeader: 'grupo-cartao' },
    { id: 'saida', label: 'Saídas únicas', classHeader: 'grupo-saida' }
  ];

  gruposConfig.forEach(grupo => {
    const itensGrupo = mes.custosFixos.filter(c => getDebitoTipoCategoria(c) === grupo.id);
    if (itensGrupo.length === 0) return;

    const totalGrupo = itensGrupo.reduce((acc, c) => acc + (Number(c.valor) || 0), 0);

    const section = document.createElement('div');
    const fechado = gruposFechados.includes(grupo.id);
    section.className = 'debito-grupo-section' + (fechado ? ' is-fechado' : '');
    section.dataset.grupo = grupo.id;

    const notaGrupo = grupo.id === 'cartao' ? '<span class="debito-grupo-nota">já somado nas faturas</span>' : '';

    section.innerHTML = `
      <button type="button" class="debito-grupo-header ${grupo.classHeader}" aria-expanded="${!fechado}">
        <span class="debito-grupo-title">
          <svg class="grupo-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
          ${grupo.label}<span class="debito-grupo-count">${itensGrupo.length}</span>${notaGrupo}
        </span>
        <span class="debito-grupo-subtotal">R$ ${formatMoney(totalGrupo)}</span>
      </button>
      <div class="debito-grupo-list" data-grupo="${grupo.id}"></div>
    `;

    section.querySelector('.debito-grupo-header').onclick = () => alternarGrupo(grupo.id, section);

    const containerGrupo = section.querySelector('.debito-grupo-list');

    itensGrupo.forEach(c => {
      // Índice real no array mes.custosFixos
      const realIdx = mes.custosFixos.indexOf(c);
      const row = document.createElement('div');
      row.className = 'item-row' + (c.pago ? ' item-pago' : '');
      row.dataset.itemId = c.id;

      // O grupo já diz o tipo; a linha só mostra o que diferencia o item
      const tagParcela = c.parcelas ? `<span class="item-tag">${c.parcelas.atual}/${c.parcelas.total}</span>` : '';
      const partesMeta = [];
      if (c.tipo === 'assinatura') partesMeta.push('Assinatura <button type="button" class="btn-cancel-sub" title="Cancelar esta assinatura a partir do próximo mês">cancelar</button>');
      if (c.cartaoVinculado) partesMeta.push(c.cartaoVinculado);
      partesMeta.push(rotuloVencimento(c), rotuloResponsavel(c.responsavel), c.obs);
      const meta = montarMetaItem(partesMeta);

      const valorHtml = `<span class="item-value ${c.cartaoVinculado ? 'embutido' : 'vermelho'}" ${c.cartaoVinculado ? 'title="Já incluído na fatura do cartão"' : ''}>-R$ ${formatMoney(c.valor)}</span>`;

      row.innerHTML = `
        <div class="item-left">
          <button class="item-check-btn ${c.pago ? 'checked' : ''}" data-idx="${realIdx}" title="${c.pago ? 'Pago' : 'Marcar como pago'}" aria-label="Marcar como pago">✓</button>
          <div class="item-info">
            <span class="item-name">${c.nome}${tagParcela}</span>
            ${meta}
          </div>
        </div>
        <div class="item-right">
          ${valorHtml}
          ${ICONE_ARRASTAR(c.id)}
        </div>
      `;

      // Cancelar assinatura
      const btnCancelSub = row.querySelector('.btn-cancel-sub');
      if (btnCancelSub) {
        btnCancelSub.onclick = (e) => {
          e.stopPropagation();
          cancelarAssinatura(realIdx, c.nome);
        };
      }

      // Toggle pago
      const checkBtn = row.querySelector('.item-check-btn');
      checkBtn.onclick = (e) => {
        e.stopPropagation();
        c.pago = !c.pago;
        salvarMudancas('Atualiza status de pagamento');
        renderApp();
      };

      // Clique na linha abre modal de edição (protegido contra arrasto)
      row.onclick = () => {
        if (isDraggingActive) return;
        abrirModalItem('custo-fixo', realIdx, c);
      };

      containerGrupo.appendChild(row);
    });

    // Habilitar Drag & Drop vertical por toque e mouse dentro do grupo
    habilitarDragAndDropVertical(containerGrupo, '.item-row', '.item-drag-handle', () => {
      const novosIds = Array.from(containerGrupo.children).map(el => el.dataset.itemId).filter(Boolean);
      if (novosIds.length === itensGrupo.length) {
        gravarSnapshot();
        // Reordenar os itens desse grupo
        itensGrupo.sort((a, b) => novosIds.indexOf(a.id) - novosIds.indexOf(b.id));

        // Remontar mes.custosFixos mantendo os grupos na ordem oficial
        const outrosItens = mes.custosFixos.filter(c => getDebitoTipoCategoria(c) !== grupo.id);
        const novaLista = organizarCustosFixosPorTipo([...outrosItens, ...itensGrupo]);
        mes.custosFixos = novaLista;

        salvarMudancas(`Reordenação de débitos (${grupo.label})`);
        renderApp();
      }
    });

    list.appendChild(section);
  });
}

// 6. Cartões de Crédito
function renderCartoes(mes) {
  // Configuração e Alerta de Estimativa de Cartão no Fechamento (específico do mês)
  const checkEstimativa = document.getElementById('check-estimativa-cartao');
  const inputEstimativa = document.getElementById('input-estimativa-cartao-val');
  const alertEstimativa = document.getElementById('cc-estimativa-alert');

  // Elementos do Comparativo Dual e Soma Total
  const txtTotalCartoesSoma = document.getElementById('txt-total-cartoes-soma');
  const ccCompRealVal = document.getElementById('cc-comp-real-val');
  const ccCompRealBox = document.getElementById('cc-comp-real-box');
  const ccCompPisoBox = document.getElementById('cc-comp-piso-box');
  const ccMeterBar = document.getElementById('cc-comp-meter-bar');
  const ccMeterPct = document.getElementById('cc-comp-meter-pct');
  const ccMeterStatus = document.getElementById('cc-comp-meter-status');

  const cfg = (mes.estimativaCartoes !== undefined)
    ? mes.estimativaCartoes
    : (state.config?.estimativaCartoes || { ativa: true, valor: 2000 });

  if (checkEstimativa) checkEstimativa.checked = !!cfg.ativa;
  if (inputEstimativa) inputEstimativa.value = (cfg.valor !== undefined) ? cfg.valor : 2000;

  const totalFaturasReal = (mes.cartoes || []).reduce((acc, c) => acc + (Number(c.fatura) || 0), 0);
  const piso = Number(inputEstimativa?.value || cfg.valor) || 2000;

  // Atualizar soma total e valor real no comparativo
  if (txtTotalCartoesSoma) txtTotalCartoesSoma.textContent = 'R$ ' + formatMoney(totalFaturasReal);
  if (ccCompRealVal) ccCompRealVal.textContent = 'R$ ' + formatMoney(totalFaturasReal);

  // Estados Visuais: Ativo vs Esvanecido/Cinza
  if (cfg.ativa) {
    if (ccCompPisoBox) { ccCompPisoBox.classList.add('is-active'); ccCompPisoBox.classList.remove('is-faded'); }
    if (ccCompRealBox) { ccCompRealBox.classList.add('is-faded'); ccCompRealBox.classList.remove('is-active'); }
  } else {
    if (ccCompRealBox) { ccCompRealBox.classList.add('is-active'); ccCompRealBox.classList.remove('is-faded'); }
    if (ccCompPisoBox) { ccCompPisoBox.classList.add('is-faded'); ccCompPisoBox.classList.remove('is-active'); }
  }

  // Micro-barra de proporção Real vs Piso
  const meterWrap = document.getElementById('cc-comp-meter-wrap');
  if (meterWrap) meterWrap.classList.toggle('hidden', !cfg.ativa);

  if (ccMeterBar && ccMeterPct) {
    const pctReal = piso > 0 ? Math.round((totalFaturasReal / piso) * 100) : 0;
    ccMeterBar.style.width = `${Math.min(pctReal, 100)}%`;
    ccMeterBar.classList.toggle('exceeded', totalFaturasReal > piso);
    ccMeterPct.textContent = `${pctReal}% da estimativa`;
    if (ccMeterStatus) {
      const provisao = Math.round((piso - totalFaturasReal) * 100) / 100;
      ccMeterStatus.textContent = totalFaturasReal > piso
        ? 'vale o valor real'
        : `reserva R$ ${formatMoney(provisao)}`;
      ccMeterStatus.title = 'Diferença entre a estimativa e as faturas, reservada no resultado do mês';
    }
  }

  // Aviso só quando muda o cálculo: faturas reais passaram da estimativa
  if (alertEstimativa) {
    if (cfg.ativa && totalFaturasReal > piso) {
      alertEstimativa.className = 'cc-estimativa-alert warning';
      alertEstimativa.innerHTML = `As faturas passaram da estimativa em <strong>R$ ${formatMoney(totalFaturasReal - piso)}</strong>. O resultado do mês já usa o valor real.`;
    } else {
      alertEstimativa.className = 'cc-estimativa-alert hidden';
    }
  }

  if (checkEstimativa) {
    checkEstimativa.onchange = () => {
      const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
      if (!mesAtual) return;
      mesAtual.estimativaCartoes = mesAtual.estimativaCartoes || {};
      mesAtual.estimativaCartoes.ativa = checkEstimativa.checked;
      if (mesAtual.estimativaCartoes.valor === undefined) {
        mesAtual.estimativaCartoes.valor = parseFloat(inputEstimativa?.value) || 2000;
      }
      salvarMudancas(`Atualizar estimativa de cartões (${mesAtual.nome})`);
      renderApp();
    };
  }

  if (inputEstimativa) {
    inputEstimativa.onchange = () => {
      const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
      if (!mesAtual) return;
      mesAtual.estimativaCartoes = mesAtual.estimativaCartoes || {};
      mesAtual.estimativaCartoes.valor = parseFloat(inputEstimativa.value) || 0;
      salvarMudancas(`Atualizar valor da estimativa de cartões (${mesAtual.nome})`);
      renderApp();
    };
  }

  const list = document.getElementById('cartoes-list');
  list.innerHTML = '';

  const cards = mes.cartoes || [];
  const faturasPagas = cards.filter(c => c.pago).length;
  atualizarSubtitulo('sub-cartoes', cards.length
    ? `${faturasPagas}/${cards.length} faturas pagas`
    : '');

  if (!mes.cartoes || mes.cartoes.length === 0) {
    list.innerHTML = estadoVazio('Nenhum cartão cadastrado.', 'Adicionar cartão', "abrirModalItem('cartao')");
    return;
  }

  mes.cartoes.forEach((card, idx) => {
    const box = document.createElement('div');
    box.className = 'credit-card-box' + (card.pago ? ' card-pago' : '');

    // Parcelas vinculadas a este cartão no mês ativo
    const parcelasVinculadas = (mes.custosFixos || []).filter(c => 
      c.cartaoVinculado && c.cartaoVinculado.toLowerCase() === card.cartao.toLowerCase()
    );
    const somaParcelas = parcelasVinculadas.reduce((acc, c) => acc + (Number(c.valor) || 0), 0);
    const fatura = Number(card.fatura) || 0;
    const avulsos = Math.max(0, Math.round((fatura - somaParcelas) * 100) / 100);

    // Calcular parcelas futuras em todos os meses seguintes deste cartão
    let parcelasFuturasTotal = 0;
    const mesIndex = state.meses.findIndex(m => m.id === mes.id);
    if (mesIndex !== -1) {
      for (let i = mesIndex + 1; i < state.meses.length; i++) {
        const fMes = state.meses[i];
        const pFuturas = (fMes.custosFixos || []).filter(c => 
          c.cartaoVinculado && c.cartaoVinculado.toLowerCase() === card.cartao.toLowerCase()
        );
        parcelasFuturasTotal += pFuturas.reduce((sum, p) => sum + (Number(p.valor) || 0), 0);
      }
    }
    parcelasFuturasTotal = Math.round(parcelasFuturasTotal * 100) / 100;

    const limite = Number(card.limite) || 0;
    const comprometimentoTotal = Math.round((fatura + parcelasFuturasTotal) * 100) / 100;
    const limiteLivre = Math.max(0, Math.round((limite - comprometimentoTotal) * 100) / 100);
    const pctComprometido = limite > 0 ? Math.min(Math.round((comprometimentoTotal / limite) * 100), 100) : 0;

    let fillClass = '';
    if (pctComprometido >= 90) fillClass = 'danger';
    else if (pctComprometido >= 70) fillClass = 'warning';

    box.innerHTML = `
      <div class="cc-header">
        <span class="cc-name" title="${card.cartao}">${card.cartao}</span>
        <div class="cc-header-actions">
          <div class="item-reorder-group">
            <button class="btn-reorder btn-move-up" title="Mover para cima" aria-label="Mover para cima" ${idx === 0 ? 'disabled' : ''}>▲</button>
            <button class="btn-reorder btn-move-down" title="Mover para baixo" aria-label="Mover para baixo" ${idx === mes.cartoes.length - 1 ? 'disabled' : ''}>▼</button>
          </div>
          <button class="item-check-btn ${card.pago ? 'checked' : ''}" title="${card.pago ? 'Fatura paga' : 'Marcar fatura como paga'}" aria-label="Marcar fatura como paga">✓</button>
        </div>
      </div>

      <div class="cc-fatura-wrap">
        <div class="cc-fatura-line">
          <span class="cc-fatura-label">Fatura${card.pago ? ' paga' : ''}</span>
          <span class="cc-fatura-val">R$ ${formatMoney(fatura)}</span>
        </div>
        ${parcelasVinculadas.length > 0 ? `
          <div class="cc-toggle-wrap">
            <button type="button" class="btn-cc-details-toggle">
              <span>${parcelasVinculadas.length} lançamento${parcelasVinculadas.length > 1 ? 's' : ''} vinculado${parcelasVinculadas.length > 1 ? 's' : ''} · R$ ${formatMoney(somaParcelas)}</span>
            </button>
          </div>
          <div class="cc-breakdown-drawer hidden">
            ${parcelasVinculadas.map(p => `
              <div class="cc-drawer-row">
                <span>${p.nome} ${p.parcelas ? `(${p.parcelas.atual}/${p.parcelas.total})` : ''}</span>
                <span class="val">-R$ ${formatMoney(p.valor)}</span>
              </div>
            `).join('')}
            ${avulsos > 0 ? `
              <div class="cc-drawer-row avulso">
                <span>Avulsos</span>
                <span class="val">R$ ${formatMoney(avulsos)}</span>
              </div>
            ` : ''}
          </div>
        ` : ''}
      </div>

      ${limite > 0 ? `
        <div class="progress-bar-wrap">
          <div class="progress-bar-fill ${fillClass}" style="width: ${pctComprometido}%"></div>
        </div>
        <div class="cc-limite-info">
          <span>${pctComprometido}% do limite comprometido</span>
          <span>Livre R$ ${formatMoney(limiteLivre)}</span>
        </div>
      ` : ''}
    `;

    // Toggle expandir/recolher gaveta de parcelas
    const toggleBtn = box.querySelector('.btn-cc-details-toggle');
    const drawer = box.querySelector('.cc-breakdown-drawer');
    if (toggleBtn && drawer) {
      toggleBtn.onclick = (e) => {
        e.stopPropagation();
        const isHidden = drawer.classList.contains('hidden');
        if (isHidden) {
          drawer.classList.remove('hidden');
          toggleBtn.querySelector('span').textContent = 'Ocultar lançamentos';
        } else {
          drawer.classList.add('hidden');
          toggleBtn.querySelector('span').textContent = `${parcelasVinculadas.length} lançamento${parcelasVinculadas.length > 1 ? 's' : ''} vinculado${parcelasVinculadas.length > 1 ? 's' : ''} · R$ ${formatMoney(somaParcelas)}`;
        }
      };
    }

    // Botões de reordenar cartões
    const btnUp = box.querySelector('.btn-move-up');
    const btnDown = box.querySelector('.btn-move-down');
    if (btnUp) {
      btnUp.onclick = (e) => {
        e.stopPropagation();
        moverItem('cartao', idx, -1);
      };
    }
    if (btnDown) {
      btnDown.onclick = (e) => {
        e.stopPropagation();
        moverItem('cartao', idx, 1);
      };
    }

    // Toggle fatura paga
    const checkBtn = box.querySelector('.item-check-btn');
    checkBtn.onclick = (e) => {
      e.stopPropagation();
      card.pago = !card.pago;
      salvarMudancas('Atualiza pagamento de fatura');
      renderApp();
    };

    box.onclick = () => abrirModalItem('cartao', idx, card);

    list.appendChild(box);
  });
}

// 7. Linha do Tempo do Mês (Cronograma Diário)
let filtroCronogramaAtivo = 'todos'; // 'todos' | 'pendentes' | 'pagos'

window.filtrarCronograma = function(filtro) {
  filtroCronogramaAtivo = filtro;
  document.querySelectorAll('.crono-filtro-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filtro === filtro);
  });
  const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
  if (mesAtual) renderTimelineMes(mesAtual);
};

function renderTimelineMes(mes) {
  const qCronograma = document.getElementById('quadrante-cronograma');
  if (!qCronograma) return;

  const banner = document.getElementById('cronograma-banner');
  const flow = document.getElementById('cronograma-timeline-flow');
  const semDataBox = document.getElementById('cronograma-sem-data');
  const titulo = document.getElementById('cronograma-titulo');

  if (titulo) {
    titulo.textContent = `Agenda de ${mes.nome}`;
  }

  // 1. Coleta e padroniza todos os itens do mês
  const itens = [];
  (mes.receitas || []).forEach((r, idx) => {
    itens.push({
      origem: 'receita',
      idx,
      nome: r.nome,
      valor: Number(r.valor) || 0,
      concluido: !!r.recebido,
      responsavel: r.responsavel,
      obs: r.obs,
      vencimentoDia: r.vencimentoDia || (r.dataVencimento ? parseInt(r.dataVencimento.split('-')[2], 10) : null),
      dataVencimento: r.dataVencimento || null,
      tipoItem: 'receita',
      categoria: 'receita',
      raw: r
    });
  });

  (mes.custosFixos || []).forEach((c, idx) => {
    itens.push({
      origem: 'custo-fixo',
      idx,
      nome: c.nome,
      valor: Number(c.valor) || 0,
      concluido: !!c.pago,
      responsavel: c.responsavel,
      obs: c.obs,
      cartaoVinculado: c.cartaoVinculado,
      parcelas: c.parcelas,
      categoria: getDebitoTipoCategoria(c),
      vencimentoDia: c.vencimentoDia || (c.dataVencimento ? parseInt(c.dataVencimento.split('-')[2], 10) : null),
      dataVencimento: c.dataVencimento || null,
      tipoItem: 'debito',
      raw: c
    });
  });

  // 2. Separa itens com e sem data de vencimento
  const comVencimento = itens.filter(it => it.vencimentoDia && it.vencimentoDia >= 1 && it.vencimentoDia <= 31);
  const semVencimento = itens.filter(it => !it.vencimentoDia || it.vencimentoDia < 1 || it.vencimentoDia > 31);

  // 3. Banner de Métricas & Próximo Vencimento
  const totalReceitas = itens.filter(i => i.tipoItem === 'receita').reduce((a, b) => a + b.valor, 0);
  const totalDespesas = itens.filter(i => i.tipoItem === 'debito' && !i.cartaoVinculado).reduce((a, b) => a + b.valor, 0);
  const totalPagos = itens.filter(i => i.tipoItem === 'debito' && !i.cartaoVinculado && i.concluido).reduce((a, b) => a + b.valor, 0);
  const totalPendentes = totalDespesas - totalPagos;

  const hoje = new Date();
  const diaHoje = hoje.getDate();
  const pendentesComData = comVencimento.filter(i => !i.concluido).sort((a, b) => a.vencimentoDia - b.vencimentoDia);
  const proximo = pendentesComData[0];

  let proximoTexto = 'Nada pendente com data marcada';
  if (proximo) {
    const diff = proximo.vencimentoDia - diaHoje;
    let quando = '';
    if (diff === 0) quando = 'hoje';
    else if (diff === 1) quando = 'amanhã';
    else if (diff > 1) quando = `em ${diff} dias`;
    else quando = `venceu há ${Math.abs(diff)} dia${Math.abs(diff) > 1 ? 's' : ''}`;
    proximoTexto = `${proximo.nome} · R$ ${formatMoney(proximo.valor)} · dia ${String(proximo.vencimentoDia).padStart(2, '0')} (${quando})`;
  }

  if (banner) {
    banner.innerHTML = `
      <div class="crono-metric-card">
        <span class="crono-metric-label">A pagar no mês</span>
        <span class="crono-metric-val">R$ ${formatMoney(totalDespesas)}</span>
      </div>
      <div class="crono-metric-card">
        <span class="crono-metric-label">Já pago</span>
        <span class="crono-metric-val verde">R$ ${formatMoney(totalPagos)}</span>
      </div>
      <div class="crono-metric-card">
        <span class="crono-metric-label">Falta pagar</span>
        <span class="crono-metric-val ${totalPendentes > 0 ? 'amarelo' : ''}">R$ ${formatMoney(totalPendentes)}</span>
      </div>
      <div class="crono-metric-card">
        <span class="crono-metric-label">Saldo inicial</span>
        <span class="crono-metric-val">R$ ${formatMoney(mes.saldoAnterior || 0)}</span>
      </div>
      <div class="crono-metric-card proximo">
        <span class="crono-metric-label">Próximo vencimento</span>
        <span class="crono-next-pill ${proximo ? '' : 'vazio'}">${proximoTexto}</span>
      </div>
    `;
  }

  // 4. Renderizar o Fluxo Cronológico Dia a Dia
  if (flow) {
    flow.innerHTML = '';

    let itensFiltrados = comVencimento;
    if (filtroCronogramaAtivo === 'pendentes') itensFiltrados = comVencimento.filter(i => !i.concluido);
    else if (filtroCronogramaAtivo === 'pagos') itensFiltrados = comVencimento.filter(i => i.concluido);

    if (itensFiltrados.length === 0) {
      flow.innerHTML = estadoVazio(comVencimento.length === 0
        ? 'Nenhum lançamento tem dia de vencimento ainda. Defina o dia nos itens abaixo para montar a agenda.'
        : 'Nada neste filtro.');
    } else {
      const diasMap = {};
      itensFiltrados.forEach(it => {
        if (!diasMap[it.vencimentoDia]) diasMap[it.vencimentoDia] = [];
        diasMap[it.vencimentoDia].push(it);
      });

      const diasOrdenados = Object.keys(diasMap).map(Number).sort((a, b) => a - b);
      const { ano, mesIndex } = getAnoEMesDoId(mes.id);

      // Running balance do mês
      let saldoAcumulado = Number(mes.saldoAnterior) || 0;

      diasOrdenados.forEach(dia => {
        const itensDoDia = diasMap[dia];
        const dataObj = new Date(ano, mesIndex, dia);
        const diasSemana = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
        const nomeDiaSemana = diasSemana[dataObj.getDay()] || '';

        // Calcular impacto financeiro das contas que movimentam saldo
        itensDoDia.forEach(i => {
          if (i.tipoItem === 'receita') saldoAcumulado += i.valor;
          else if (!i.cartaoVinculado) saldoAcumulado -= i.valor;
        });

        const isToday = (dia === diaHoje && hoje.getMonth() === mesIndex && hoje.getFullYear() === ano);
        const isPast = (dia < diaHoje && hoje.getMonth() === mesIndex && hoje.getFullYear() === ano);

        const dayGroup = document.createElement('div');
        dayGroup.className = 'crono-day-group' + (isToday ? ' is-today' : (isPast ? ' is-past' : ''));

        dayGroup.innerHTML = `
          <div class="crono-day-header">
            <div class="crono-day-title-wrap">
              <span class="crono-day-number">${isToday ? 'Hoje, ' : ''}dia ${String(dia).padStart(2, '0')}</span>
              <span class="crono-day-weekday">${nomeDiaSemana}</span>
            </div>
            <span class="crono-day-balance">saldo depois: <strong class="${saldoAcumulado >= 0 ? 'verde' : 'vermelho'}">R$ ${formatMoney(saldoAcumulado)}</strong></span>
          </div>
          <div class="crono-day-items"></div>
        `;

        const itemsContainer = dayGroup.querySelector('.crono-day-items');

        itensDoDia.forEach(item => {
          const card = document.createElement('div');
          card.className = 'crono-item-card' + (item.concluido ? ' is-pago' : '');

          let tipoTexto = 'Fixo';
          if (item.tipoItem === 'receita') tipoTexto = 'Entrada';
          else if (item.cartaoVinculado) tipoTexto = item.cartaoVinculado;
          else if (item.parcelas) tipoTexto = `Parcela ${item.parcelas.atual}/${item.parcelas.total}`;
          else if (item.categoria === 'saida') tipoTexto = 'Saída única';

          const valorFormatado = (item.tipoItem === 'receita')
            ? `<span class="item-value verde">+R$ ${formatMoney(item.valor)}</span>`
            : `<span class="item-value ${item.cartaoVinculado ? 'embutido' : 'vermelho'}">-R$ ${formatMoney(item.valor)}</span>`;

          const metaCrono = [tipoTexto, rotuloResponsavel(item.responsavel), item.obs].filter(Boolean).join(' · ');

          card.innerHTML = `
            <div class="crono-item-left">
              <button class="crono-item-check-btn ${item.concluido ? 'checked' : ''}" title="${item.tipoItem === 'receita' ? 'Marcar como recebido' : 'Marcar como pago'}" aria-label="${item.tipoItem === 'receita' ? 'Marcar como recebido' : 'Marcar como pago'}">✓</button>
              <div class="crono-item-info">
                <span class="crono-item-name ${item.concluido ? 'concluido' : ''}">${item.nome}</span>
                <span class="crono-item-sub">${metaCrono}</span>
              </div>
            </div>
            <div class="crono-item-right">
              ${valorFormatado}
            </div>
          `;

          // Check direto na Linha do Tempo
          const btnCheck = card.querySelector('.crono-item-check-btn');
          btnCheck.onclick = (e) => {
            e.stopPropagation();
            if (item.origem === 'receita') {
              item.raw.recebido = !item.raw.recebido;
              salvarMudancas('Atualiza status na linha do tempo');
            } else {
              item.raw.pago = !item.raw.pago;
              salvarMudancas('Atualiza status na linha do tempo');
            }
            renderApp();
          };

          // Clique no card abre modal para editar
          card.onclick = () => {
            if (item.origem === 'receita') {
              abrirModalItem('receita', item.idx, item.raw);
            } else {
              abrirModalItem('custo-fixo', item.idx, item.raw);
            }
          };

          itemsContainer.appendChild(card);
        });

        flow.appendChild(dayGroup);
      });
    }
  }

  // 5. Bloco de Lançamentos Sem Data Definida
  if (semDataBox) {
    if (semVencimento.length === 0) {
      semDataBox.classList.add('hidden');
    } else {
      semDataBox.classList.remove('hidden');
      semDataBox.innerHTML = `
        <div class="cronograma-sem-data-header">
          <span>Sem dia de vencimento · ${semVencimento.length}</span>
          <small>Clique para definir o dia</small>
        </div>
        <div class="cronograma-sem-data-list"></div>
      `;
      const listSemData = semDataBox.querySelector('.cronograma-sem-data-list');
      semVencimento.forEach(item => {
        const row = document.createElement('div');
        row.className = 'crono-item-card';
        const sinal = item.tipoItem === 'receita' ? '+' : '-';
        row.innerHTML = `
          <div class="crono-item-left">
            <div class="crono-item-info">
              <span class="crono-item-name">${item.nome}</span>
              <span class="crono-item-sub">${item.tipoItem === 'receita' ? 'Entrada' : (item.cartaoVinculado || 'Saída')}</span>
            </div>
          </div>
          <div class="crono-item-right">
            <span class="item-value ${item.tipoItem === 'receita' ? 'verde' : (item.cartaoVinculado ? 'embutido' : 'vermelho')}">${sinal}R$ ${formatMoney(item.valor)}</span>
            <span class="crono-agendar">Definir dia</span>
          </div>
        `;
        row.onclick = () => {
          if (item.origem === 'receita') abrirModalItem('receita', item.idx, item.raw);
          else abrirModalItem('custo-fixo', item.idx, item.raw);
        };
        listSemData.appendChild(row);
      });
    }
  }
}

// --- MODAL: CRIAR / EDITAR ITENS ---
const modalItem = document.getElementById('modal-item');
const formItem = document.getElementById('form-item');

// --- MODAL DE CONFIRMAÇÃO DE PROPAGAÇÃO FUTURA ---
function confirmarAcaoFuturos({ titulo, mensagem, textoTodos, textoApenasEste }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal-confirm-futuros');
    const titleEl = document.getElementById('modal-confirm-futuros-title');
    const msgEl = document.getElementById('modal-confirm-futuros-msg');
    const btnTodos = document.getElementById('btn-confirm-todos-futuros');
    const btnApenasEste = document.getElementById('btn-confirm-apenas-este');
    const btnCancel = document.getElementById('btn-cancel-confirm-futuros');
    const btnClose = document.getElementById('btn-close-confirm-futuros');

    if (!modal) {
      const res = confirm(mensagem.replace(/<[^>]*>/g, '') + '\n\n[OK = Replicar para Todos os Futuros | Cancelar = Alterar Apenas Este Mês]');
      resolve(res ? 'todos' : 'apenas-este');
      return;
    }

    if (titleEl && titulo) titleEl.textContent = titulo;
    if (msgEl && mensagem) msgEl.innerHTML = mensagem;
    if (btnTodos && textoTodos) btnTodos.innerHTML = textoTodos;
    if (btnApenasEste && textoApenasEste) btnApenasEste.innerHTML = textoApenasEste;

    const cleanup = (resultado) => {
      modal.classList.add('hidden');
      btnTodos.onclick = null;
      btnApenasEste.onclick = null;
      btnCancel.onclick = null;
      btnClose.onclick = null;
      modal.onclick = null;
      resolve(resultado);
    };

    btnTodos.onclick = () => cleanup('todos');
    btnApenasEste.onclick = () => cleanup('apenas-este');
    btnCancel.onclick = () => cleanup('cancelar');
    btnClose.onclick = () => cleanup('cancelar');
    modal.onclick = (e) => {
      if (e.target === modal) cleanup('cancelar');
    };

    modal.classList.remove('hidden');
  });
}

function abrirModalItem(tipo, index = null, itemData = null) {
  document.getElementById('item-type').value = tipo;
  document.getElementById('item-index').value = index !== null ? index : '';

  const groupParcelamento = document.getElementById('group-parcelamento');
  const groupCartaoLimite = document.getElementById('group-cartao-limite');
  const groupFormaPagamento = document.getElementById('group-forma-pagamento');
  const selectFormaPagamento = document.getElementById('select-forma-pagamento');
  const inputNovoCartaoNome = document.getElementById('input-novo-cartao-nome');
  const helperCartaoVinculado = document.getElementById('helper-cartao-vinculado');
  const groupSubtipoDebito = document.getElementById('group-subtipo-debito');
  const selectSubtipoDebito = document.getElementById('select-subtipo-debito');
  const groupVenc = document.getElementById('group-item-vencimento');
  const inputVencDia = document.getElementById('input-item-vencimento-dia');
  const inputVencData = document.getElementById('input-item-vencimento-data');
  const groupObs = document.getElementById('group-item-obs');
  const btnDelete = document.getElementById('btn-delete-item');
  const title = document.getElementById('modal-item-title');

  groupParcelamento.classList.add('hidden');
  groupCartaoLimite.classList.add('hidden');
  if (groupFormaPagamento) groupFormaPagamento.classList.add('hidden');
  if (groupSubtipoDebito) groupSubtipoDebito.classList.add('hidden');
  if (groupVenc) groupVenc.classList.toggle('hidden', tipo === 'cartao');
  groupObs.classList.remove('hidden');

  const isDebito = (tipo === 'saida' || tipo === 'custo-fixo' || tipo === 'parcelamento' || tipo === 'assinatura');

  if (index !== null) {
    title.textContent = 'Editar lançamento';
    btnDelete.classList.remove('hidden');
  } else {
    if (tipo === 'saida' || isDebito) title.textContent = 'Nova saída';
    else if (tipo === 'parcelamento') title.textContent = 'Novo parcelamento';
    else if (tipo === 'assinatura') title.textContent = 'Nova assinatura';
    else if (tipo === 'custo-fixo') title.textContent = 'Novo custo fixo';
    else if (tipo === 'cartao') title.textContent = 'Novo cartão';
    else title.textContent = 'Nova entrada';
    btnDelete.classList.add('hidden');
  }

  const mesAtual = state.meses.find(m => m.id === state.mesAtivo);

  if (isDebito) {
    if (groupSubtipoDebito && selectSubtipoDebito) {
      groupSubtipoDebito.classList.remove('hidden');
      if (itemData) {
        if (itemData.parcelas) selectSubtipoDebito.value = 'parcelamento';
        else if (itemData.tipo === 'saida') selectSubtipoDebito.value = 'saida';
        else if (itemData.tipo === 'assinatura') selectSubtipoDebito.value = 'assinatura';
        else selectSubtipoDebito.value = 'custo-fixo';
      } else {
        // Pré-seleção mandatória: NOVO DÉBITO VEM COMO "SAÍDA ÚNICA"!
        selectSubtipoDebito.value = 'saida';
      }

      const updateParcelamentoVisibility = () => {
        if (selectSubtipoDebito.value === 'parcelamento') {
          groupParcelamento.classList.remove('hidden');
        } else {
          groupParcelamento.classList.add('hidden');
        }
        sincronizarSubtipoSwitch();
      };

      selectSubtipoDebito.onchange = updateParcelamentoVisibility;
      updateParcelamentoVisibility();
    }

    // Configurar seletor de forma de pagamento / vínculo com cartão
    if (groupFormaPagamento && selectFormaPagamento) {
      groupFormaPagamento.classList.remove('hidden');
      selectFormaPagamento.innerHTML = '<option value="">Débito em conta / boleto</option>';
      if (mesAtual && mesAtual.cartoes) {
        mesAtual.cartoes.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.cartao;
          opt.textContent = `Cartão ${c.cartao}`;
          selectFormaPagamento.appendChild(opt);
        });
      }
      const optNovo = document.createElement('option');
      optNovo.value = '__novo__';
      optNovo.textContent = 'Novo cartão…';
      selectFormaPagamento.appendChild(optNovo);

      if (itemData && itemData.cartaoVinculado) {
        let found = Array.from(selectFormaPagamento.options).some(o => o.value.toLowerCase() === itemData.cartaoVinculado.toLowerCase());
        if (!found) {
          const optCust = document.createElement('option');
          optCust.value = itemData.cartaoVinculado;
          optCust.textContent = `Cartão ${itemData.cartaoVinculado}`;
          selectFormaPagamento.insertBefore(optCust, optNovo);
        }
        selectFormaPagamento.value = itemData.cartaoVinculado;
        if (helperCartaoVinculado) helperCartaoVinculado.style.display = 'block';
      } else {
        selectFormaPagamento.value = '';
        if (helperCartaoVinculado) helperCartaoVinculado.style.display = 'none';
      }

      if (inputNovoCartaoNome) {
        inputNovoCartaoNome.classList.add('hidden');
        inputNovoCartaoNome.value = '';
      }

      selectFormaPagamento.onchange = () => {
        if (selectFormaPagamento.value === '__novo__') {
          if (inputNovoCartaoNome) inputNovoCartaoNome.classList.remove('hidden');
          if (helperCartaoVinculado) helperCartaoVinculado.style.display = 'block';
        } else if (selectFormaPagamento.value !== '') {
          if (inputNovoCartaoNome) inputNovoCartaoNome.classList.add('hidden');
          if (helperCartaoVinculado) helperCartaoVinculado.style.display = 'block';
        } else {
          if (inputNovoCartaoNome) inputNovoCartaoNome.classList.add('hidden');
          if (helperCartaoVinculado) helperCartaoVinculado.style.display = 'none';
        }
      };
    }
  } else if (tipo === 'cartao') {
    groupCartaoLimite.classList.remove('hidden');
    groupObs.classList.add('hidden');
    document.getElementById('lbl-item-name').textContent = 'Nome do cartão';
  } else {
    document.getElementById('lbl-item-name').textContent = 'Descrição';
  }

  // Preencher valores se for edição
  if (itemData) {
    document.getElementById('input-item-name').value = itemData.nome || itemData.cartao || '';
    document.getElementById('input-item-value').value = itemData.valor !== undefined ? itemData.valor : (itemData.fatura || '');
    document.getElementById('input-item-obs').value = itemData.obs || '';
    
    if (itemData.parcelas) {
      document.getElementById('input-parcela-atual').value = itemData.parcelas.atual || 1;
      document.getElementById('input-parcela-total').value = itemData.parcelas.total || 12;
    }
    if (tipo === 'cartao') {
      document.getElementById('input-cartao-limite').value = itemData.limite || '';
    }

    if (inputVencDia && inputVencData) {
      const vDia = itemData.vencimentoDia || (itemData.dataVencimento ? parseInt(itemData.dataVencimento.split('-')[2], 10) : '');
      inputVencDia.value = vDia || '';
      inputVencData.value = itemData.dataVencimento || '';
      if (!inputVencData.value && vDia && mesAtual) {
        const { ano, mesIndex } = getAnoEMesDoId(mesAtual.id);
        const mm = String(mesIndex + 1).padStart(2, '0');
        const dd = String(vDia).padStart(2, '0');
        inputVencData.value = `${ano}-${mm}-${dd}`;
      }
    }
  } else {
    formItem.reset();
    if (inputVencDia) inputVencDia.value = '';
    if (inputVencData) inputVencData.value = '';
  }

  // Seletor Saída / Entrada / Cartão: só ao criar (na edição o tipo já está definido)
  const tipoSwitch = document.getElementById('group-tipo-novo');
  if (tipoSwitch) {
    tipoSwitch.classList.toggle('hidden', index !== null);
    const tipoBase = isDebito ? 'saida' : tipo;
    tipoSwitch.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.tipo === tipoBase));
  }
  // O reset do formulário volta o select ao padrão; reflete isso nos botões e nas parcelas
  if (isDebito && selectSubtipoDebito) {
    groupParcelamento.classList.toggle('hidden', selectSubtipoDebito.value !== 'parcelamento');
    sincronizarSubtipoSwitch();
  }

  // Configura seleção de Responsável (Guilherme / Maria / Ambos)
  const inputResp = document.getElementById('input-item-responsavel');
  const userPills = document.querySelectorAll('#user-select-pills .user-pill');
  const defaultResp = itemData?.responsavel || activeUser || 'Guilherme';
  if (inputResp) inputResp.value = defaultResp;
  userPills.forEach(p => {
    p.classList.toggle('active', p.getAttribute('data-user') === defaultResp);
  });

  modalItem.classList.remove('hidden');
  if (index === null && window.innerWidth > 900) {
    setTimeout(() => document.getElementById('input-item-name')?.focus(), 50);
  }
}

// --- SELETORES SEGMENTADOS DO MODAL DE LANÇAMENTO ---
const AJUDA_SUBTIPO = {
  'saida': 'Só neste mês.',
  'custo-fixo': 'Repete em todos os meses seguintes.',
  'parcelamento': 'Avança uma parcela a cada mês até acabar.',
  'assinatura': 'Repete todo mês; dá para cancelar a partir do mês seguinte.'
};

function sincronizarSubtipoSwitch() {
  const sel = document.getElementById('select-subtipo-debito');
  if (!sel) return;
  document.querySelectorAll('#subtipo-switch button').forEach(b => b.classList.toggle('active', b.dataset.subtipo === sel.value));
  const ajuda = document.getElementById('subtipo-ajuda');
  if (ajuda) ajuda.textContent = AJUDA_SUBTIPO[sel.value] || '';
}

document.querySelectorAll('#subtipo-switch button').forEach(btn => {
  btn.addEventListener('click', () => {
    const sel = document.getElementById('select-subtipo-debito');
    if (!sel) return;
    sel.value = btn.dataset.subtipo;
    if (typeof sel.onchange === 'function') sel.onchange();
    else sincronizarSubtipoSwitch();
  });
});

// Trocar entre Saída / Entrada / Cartão sem perder o que já foi digitado
document.querySelectorAll('#group-tipo-novo button').forEach(btn => {
  btn.addEventListener('click', () => {
    const nome = document.getElementById('input-item-name').value;
    const valor = document.getElementById('input-item-value').value;
    abrirModalItem(btn.dataset.tipo);
    document.getElementById('input-item-name').value = nome;
    document.getElementById('input-item-value').value = valor;
  });
});

function abrirNovoLancamento() {
  abrirModalItem('saida');
}

function fecharModalItem() {
  modalItem.classList.add('hidden');
  formItem.reset();
}

// --- MODAL DE GRÁFICO DE PIZZA DO QUADRANTE ---
const modalChart = document.getElementById('modal-chart');
const modalChartTitle = document.getElementById('modal-chart-title');
const modalChartDot = document.getElementById('modal-chart-dot');
const modalChartBody = document.getElementById('modal-chart-body');

const CHART_PALETTE = [
  '#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b',
  '#06b6d4', '#f97316', '#6366f1', '#14b8a6', '#e11d48',
  '#84cc16', '#a855f7', '#0ea5e9', '#d946ef', '#eab308'
];

function fecharModalGrafico() {
  if (modalChart) modalChart.classList.add('hidden');
}

function abrirModalGrafico(quadrante) {
  const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
  if (!mesAtual) return;

  let rawItems = [];
  let dotClass = 'verde';
  let title = 'Gráfico de Distribuição';

  if (quadrante === 'receitas') {
    dotClass = 'verde';
    title = `Entradas · ${mesAtual.nome}`;
    rawItems = (mesAtual.receitas || []).map(r => ({
      nome: r.nome || 'Receita',
      valor: Number(r.valor) || 0
    }));
  } else if (quadrante === 'debitos') {
    dotClass = 'vermelho';
    title = `Saídas · ${mesAtual.nome}`;
    rawItems = (mesAtual.custosFixos || []).map(c => {
      let extra = '';
      if (c.parcelas) extra += ` (${c.parcelas.atual}/${c.parcelas.total})`;
      if (c.cartaoVinculado) extra += ` [${c.cartaoVinculado}]`;
      return {
        nome: `${c.nome}${extra}`,
        valor: Number(c.valor) || 0
      };
    });
  } else if (quadrante === 'cartoes') {
    dotClass = 'roxo';
    title = `Cartões · ${mesAtual.nome}`;
    rawItems = (mesAtual.cartoes || []).map(c => ({
      nome: c.cartao || 'Cartão',
      valor: Number(c.fatura) || 0
    }));
  }

  const items = rawItems.filter(i => i.valor > 0).sort((a, b) => b.valor - a.valor);
  const total = Math.round(items.reduce((acc, i) => acc + i.valor, 0) * 100) / 100;

  if (modalChartDot) modalChartDot.className = `dot-indicator ${dotClass}`;
  if (modalChartTitle) modalChartTitle.textContent = title;

  if (items.length === 0 || total === 0) {
    modalChartBody.innerHTML = `
      <div class="helper-text" style="padding: 30px 10px; text-align: center;">
        Nenhum valor ativo para exibir no gráfico deste quadrante em ${mesAtual.nome}.
      </div>
    `;
    modalChart.classList.remove('hidden');
    return;
  }

  // Montar Donut SVG
  const r = 70;
  const C = 2 * Math.PI * r;
  let accumulated = 0;

  const slices = items.map((item, idx) => {
    const pct = item.valor / total;
    const strokeLen = Math.max(pct * C, 2);
    const offset = -accumulated * C;
    accumulated += pct;
    const color = CHART_PALETTE[idx % CHART_PALETTE.length];
    return {
      ...item,
      pctNum: (pct * 100).toFixed(1),
      color,
      strokeDasharray: `${strokeLen.toFixed(2)} ${(C - strokeLen).toFixed(2)}`,
      strokeDashoffset: offset.toFixed(2),
      idx
    };
  });

  const svgSlicesHtml = slices.map(s => `
    <circle
      cx="105"
      cy="105"
      r="${r}"
      fill="transparent"
      stroke="${s.color}"
      stroke-width="24"
      stroke-dasharray="${s.strokeDasharray}"
      stroke-dashoffset="${s.strokeDashoffset}"
      class="donut-slice"
      data-idx="${s.idx}"
    ></circle>
  `).join('');

  const legendHtml = slices.map(s => `
    <div class="donut-legend-item" data-idx="${s.idx}">
      <div class="legend-left">
        <span class="legend-color-dot" style="background: ${s.color};"></span>
        <span class="legend-name" title="${s.nome}">${s.nome}</span>
      </div>
      <div class="legend-right">
        <span class="legend-val">R$ ${formatMoney(s.valor)}</span>
        <span class="legend-pct">${s.pctNum}%</span>
      </div>
    </div>
  `).join('');

  modalChartBody.innerHTML = `
    <div class="donut-chart-wrap">
      <div class="donut-svg-container">
        <svg class="donut-svg" viewBox="0 0 210 210">
          <circle cx="105" cy="105" r="${r}" fill="transparent" stroke="rgba(255,255,255,0.05)" stroke-width="24"></circle>
          ${svgSlicesHtml}
        </svg>
        <div class="donut-center-info">
          <div class="donut-center-label" id="donut-center-label">Total</div>
          <div class="donut-center-value" id="donut-center-val">R$ ${formatMoney(total)}</div>
          <div class="donut-center-sub" id="donut-center-sub">${items.length} item${items.length > 1 ? 's' : ''}</div>
        </div>
      </div>

      <div class="donut-legend-list">
        ${legendHtml}
      </div>
    </div>
  `;

  // Interatividade: hover / tap no slice ou na legenda
  const centerLabel = modalChartBody.querySelector('#donut-center-label');
  const centerVal = modalChartBody.querySelector('#donut-center-val');
  const centerSub = modalChartBody.querySelector('#donut-center-sub');
  const sliceEls = modalChartBody.querySelectorAll('.donut-slice');
  const legendEls = modalChartBody.querySelectorAll('.donut-legend-item');

  function destacarItem(idx) {
    if (idx === null) {
      if (centerLabel) centerLabel.textContent = 'Total';
      if (centerVal) centerVal.textContent = `R$ ${formatMoney(total)}`;
      if (centerSub) centerSub.textContent = `${items.length} item${items.length > 1 ? 's' : ''}`;
      sliceEls.forEach(s => {
        s.classList.remove('highlight');
        s.style.opacity = '1';
      });
      legendEls.forEach(l => l.classList.remove('highlight'));
      return;
    }

    const item = slices[idx];
    if (!item) return;

    if (centerLabel) centerLabel.textContent = item.nome;
    if (centerVal) centerVal.textContent = `R$ ${formatMoney(item.valor)}`;
    if (centerSub) centerSub.textContent = `${item.pctNum}% do total`;

    sliceEls.forEach(s => {
      const isTarget = parseInt(s.getAttribute('data-idx'), 10) === idx;
      if (isTarget) {
        s.classList.add('highlight');
        s.style.opacity = '1';
      } else {
        s.classList.remove('highlight');
        s.style.opacity = '0.35';
      }
    });

    legendEls.forEach(l => {
      const isTarget = parseInt(l.getAttribute('data-idx'), 10) === idx;
      if (isTarget) l.classList.add('highlight');
      else l.classList.remove('highlight');
    });
  }

  sliceEls.forEach(s => {
    const idx = parseInt(s.getAttribute('data-idx'), 10);
    s.addEventListener('mouseenter', () => destacarItem(idx));
    s.addEventListener('mouseleave', () => destacarItem(null));
    s.addEventListener('click', () => destacarItem(idx));
  });

  legendEls.forEach(l => {
    const idx = parseInt(l.getAttribute('data-idx'), 10);
    l.addEventListener('mouseenter', () => destacarItem(idx));
    l.addEventListener('mouseleave', () => destacarItem(null));
    l.addEventListener('click', () => destacarItem(idx));
  });

  modalChart.classList.remove('hidden');
}

// Listeners dos Botões de Gráfico
const btnChartRec = document.getElementById('btn-chart-receitas');
const btnChartDeb = document.getElementById('btn-chart-debitos');
const btnChartCard = document.getElementById('btn-chart-cartoes');
const btnCloseChart = document.getElementById('btn-close-chart');
const btnOkChart = document.getElementById('btn-chart-ok');

if (btnChartRec) btnChartRec.onclick = () => abrirModalGrafico('receitas');
if (btnChartDeb) btnChartDeb.onclick = () => abrirModalGrafico('debitos');
if (btnChartCard) btnChartCard.onclick = () => abrirModalGrafico('cartoes');
if (btnCloseChart) btnCloseChart.onclick = fecharModalGrafico;
if (btnOkChart) btnOkChart.onclick = fecharModalGrafico;
if (modalChart) {
  modalChart.onclick = (e) => {
    if (e.target === modalChart) fecharModalGrafico();
  };
}

document.getElementById('btn-close-item').onclick = fecharModalItem;
document.getElementById('btn-add-receita').onclick = () => abrirModalItem('receita');
const btnAddDebito = document.getElementById('btn-add-debito');
if (btnAddDebito) btnAddDebito.onclick = () => abrirModalItem('saida');
document.getElementById('btn-add-cartao').onclick = () => abrirModalItem('cartao');
['btn-novo-lancamento', 'fab-novo-lancamento'].forEach(id => {
  const b = document.getElementById(id);
  if (b) b.onclick = abrirNovoLancamento;
});

// Atalho: N abre um novo lançamento (fora de campos de texto e sem modal aberto)
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'n' || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
  if (['input', 'textarea', 'select'].includes(tag)) return;
  if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
  e.preventDefault();
  abrirNovoLancamento();
});

// Esc fecha o modal que estiver aberto por cima
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const abertos = Array.from(document.querySelectorAll('.modal-backdrop:not(.hidden)'));
  const topo = abertos[abertos.length - 1];
  if (!topo) return;
  const fechar = topo.querySelector('.modal-close');
  if (fechar) fechar.click();
});

// Sincronização entre Dia de Vencimento e Datepicker
function calcularDataFutura(mesId, dia) {
  if (!dia || dia < 1 || dia > 31) return null;
  const { ano, mesIndex } = getAnoEMesDoId(mesId);
  const mm = String(mesIndex + 1).padStart(2, '0');
  const dd = String(dia).padStart(2, '0');
  return `${ano}-${mm}-${dd}`;
}

const inpVencDia = document.getElementById('input-item-vencimento-dia');
const inpVencData = document.getElementById('input-item-vencimento-data');
if (inpVencDia && inpVencData) {
  inpVencDia.addEventListener('input', () => {
    const dia = parseInt(inpVencDia.value, 10);
    if (dia >= 1 && dia <= 31) {
      const mesAtivoObj = state.meses.find(m => m.id === state.mesAtivo);
      if (mesAtivoObj) {
        inpVencData.value = calcularDataFutura(mesAtivoObj.id, dia) || '';
      }
    } else if (!inpVencDia.value) {
      inpVencData.value = '';
    }
  });

  inpVencData.addEventListener('change', () => {
    if (inpVencData.value) {
      const partes = inpVencData.value.split('-');
      if (partes.length === 3) {
        inpVencDia.value = parseInt(partes[2], 10);
      }
    }
  });
}

formItem.onsubmit = async (e) => {
  e.preventDefault();
  const tipo = document.getElementById('item-type').value;
  const indexStr = document.getElementById('item-index').value;
  const isEditing = indexStr !== '';
  const idx = isEditing ? parseInt(indexStr, 10) : null;

  const nome = document.getElementById('input-item-name').value.trim();
  const valor = parseFloat(document.getElementById('input-item-value').value) || 0;
  const obs = document.getElementById('input-item-obs').value.trim();
  const responsavel = document.getElementById('input-item-responsavel')?.value || activeUser;

  const inputVencDiaEl = document.getElementById('input-item-vencimento-dia');
  const inputVencDataEl = document.getElementById('input-item-vencimento-data');
  const vencimentoDia = (inputVencDiaEl && parseInt(inputVencDiaEl.value, 10)) ? parseInt(inputVencDiaEl.value, 10) : null;
  const dataVencimento = inputVencDataEl ? (inputVencDataEl.value || null) : null;

  const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
  if (!mesAtual) return;

  const isDebito = (tipo === 'saida' || tipo === 'custo-fixo' || tipo === 'parcelamento' || tipo === 'assinatura');
  const mesIndex = state.meses.findIndex(m => m.id === state.mesAtivo);
  const temMesesFuturos = mesIndex !== -1 && mesIndex < state.meses.length - 1;

  let itemOriginal = null;
  let nomeAntigo = '';
  let baseNomeAntigo = '';
  let grupoIdAntigo = null;

  if (isEditing) {
    if (tipo === 'receita') itemOriginal = mesAtual.receitas[idx];
    else if (isDebito) itemOriginal = mesAtual.custosFixos[idx];
    else if (tipo === 'cartao') itemOriginal = mesAtual.cartoes[idx];

    nomeAntigo = itemOriginal ? (itemOriginal.nome || itemOriginal.cartao || '') : '';
    baseNomeAntigo = nomeAntigo.replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();
    grupoIdAntigo = itemOriginal ? itemOriginal.grupoId : null;
  }

  // Verifica se o item possui ocorrências correspondentes nos meses futuros
  // OBS: Cartões de crédito NUNCA replicam fatura para meses futuros (fatura é exclusiva de cada mês)
  let existeNosFuturos = false;
  if (isEditing && temMesesFuturos && tipo !== 'cartao') {
    for (let i = mesIndex + 1; i < state.meses.length; i++) {
      const fut = state.meses[i];
      if (isDebito) {
        const found = (fut.custosFixos || []).some(c => 
          (grupoIdAntigo && c.grupoId && c.grupoId === grupoIdAntigo) || 
          ((c.nome || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase() === baseNomeAntigo.toLowerCase())
        );
        if (found) { existeNosFuturos = true; break; }
      } else if (tipo === 'receita') {
        const found = (fut.receitas || []).some(r => (r.nome || '').trim().toLowerCase() === nomeAntigo.toLowerCase());
        if (found) { existeNosFuturos = true; break; }
      }
    }
  }

  // Se for edição e houver correspondentes futuros, pergunta ao usuário
  let decisao = 'todos';
  if (isEditing && existeNosFuturos) {
    decisao = await confirmarAcaoFuturos({
      titulo: 'Aplicar nos meses seguintes?',
      mensagem: `Você alterou <strong>${nomeAntigo}</strong>. Levar a mudança (nome, valor, cartão, tipo) para os meses seguintes também?`,
      textoTodos: 'Aplicar daqui em diante',
      textoApenasEste: `Só em ${mesAtual.nome}`
    });

    if (decisao === 'cancelar') return;
  }

  gravarSnapshot();

  let cartaoVinculado = null;
  if (isDebito) {
    const selEl = document.getElementById('select-forma-pagamento');
    if (selEl) {
      if (selEl.value === '__novo__') {
        cartaoVinculado = document.getElementById('input-novo-cartao-nome').value.trim();
      } else if (selEl.value) {
        cartaoVinculado = selEl.value;
      }
    }
    if (cartaoVinculado && !mesAtual.cartoes.find(c => c.cartao.toLowerCase() === cartaoVinculado.toLowerCase())) {
      mesAtual.cartoes.push({ cartao: cartaoVinculado, fatura: 0, limite: 0, pago: false });
    }
  }

  if (tipo === 'receita') {
    const itemId = (isEditing && itemOriginal?.id) ? itemOriginal.id : ('rec_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4));
    const item = { 
      id: itemId, 
      nome, 
      valor, 
      obs, 
      recebido: isEditing ? (itemOriginal?.recebido || false) : false, 
      responsavel, 
      vencimentoDia,
      dataVencimento,
      atualizadoEm: new Date().toISOString(), 
      atualizadoPor: activeUser 
    };

    if (isEditing) mesAtual.receitas[idx] = { ...itemOriginal, ...item };
    else mesAtual.receitas.push(item);

    if (decisao === 'todos' && temMesesFuturos) {
      for (let i = mesIndex + 1; i < state.meses.length; i++) {
        const futMes = state.meses[i];
        const rIdx = (futMes.receitas || []).findIndex(r => (r.nome || '').trim().toLowerCase() === nomeAntigo.toLowerCase());
        if (rIdx !== -1) {
          futMes.receitas[rIdx] = {
            ...futMes.receitas[rIdx],
            nome,
            valor,
            obs,
            responsavel,
            vencimentoDia,
            dataVencimento: calcularDataFutura(futMes.id, vencimentoDia),
            atualizadoEm: new Date().toISOString(),
            atualizadoPor: activeUser
          };
        }
      }
    }

  } else if (isDebito) {
    const subtipo = document.getElementById('select-subtipo-debito')?.value || tipo;

    if (subtipo === 'saida') {
      // 1. SAÍDA ÚNICA: apenas neste mês
      const itemId = (isEditing && itemOriginal?.id) ? itemOriginal.id : ('cf_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4));
      const item = { 
        id: itemId, 
        nome, 
        valor, 
        parcelas: null, 
        pago: itemOriginal?.pago || false, 
        cartaoVinculado, 
        obs, 
        tipo: 'saida', 
        responsavel, 
        vencimentoDia,
        dataVencimento,
        atualizadoEm: new Date().toISOString(), 
        atualizadoPor: activeUser 
      };
      if (isEditing) mesAtual.custosFixos[idx] = { ...itemOriginal, ...item };
      else mesAtual.custosFixos.push(item);

    } else if (subtipo === 'custo-fixo' || subtipo === 'assinatura') {
      // 2. CUSTO FIXO OU ASSINATURA: recorrente
      const itemTipo = (subtipo === 'assinatura' ? 'assinatura' : 'custo-fixo');
      const itemId = (isEditing && itemOriginal?.id) ? itemOriginal.id : ('cf_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4));
      const grupoId = (isEditing && grupoIdAntigo && decisao === 'todos')
        ? grupoIdAntigo
        : ('cf_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4));

      const item = { 
        id: itemId, 
        nome, 
        valor, 
        parcelas: null, 
        pago: itemOriginal?.pago || false, 
        cartaoVinculado, 
        obs, 
        tipo: itemTipo, 
        grupoId, 
        responsavel, 
        vencimentoDia,
        dataVencimento,
        atualizadoEm: new Date().toISOString(), 
        atualizadoPor: activeUser 
      };

      if (isEditing) {
        mesAtual.custosFixos[idx] = { ...itemOriginal, ...item };
      } else {
        mesAtual.custosFixos.push(item);
      }

      // Replicar para os meses futuros
      if (decisao === 'todos' && temMesesFuturos) {
        for (let i = mesIndex + 1; i < state.meses.length; i++) {
          const futuroMes = state.meses[i];
          if (!futuroMes.custosFixos) futuroMes.custosFixos = [];

          if (cartaoVinculado && !futuroMes.cartoes.find(c => c.cartao.toLowerCase() === cartaoVinculado.toLowerCase())) {
            futuroMes.cartoes.push({ cartao: cartaoVinculado, fatura: 0, limite: 0, pago: false });
          }

          const existingIdx = futuroMes.custosFixos.findIndex(c => 
            (grupoIdAntigo && c.grupoId && c.grupoId === grupoIdAntigo) || 
            (c.grupoId && c.grupoId === grupoId) ||
            (!c.parcelas && (c.nome || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase() === baseNomeAntigo.toLowerCase()) ||
            (!c.parcelas && (c.nome || '').trim().toLowerCase() === nome.toLowerCase())
          );

          if (existingIdx !== -1) {
            futuroMes.custosFixos[existingIdx] = { 
              ...futuroMes.custosFixos[existingIdx], 
              nome, 
              valor, 
              cartaoVinculado, 
              obs, 
              tipo: itemTipo, 
              grupoId, 
              responsavel, 
              vencimentoDia,
              dataVencimento: calcularDataFutura(futuroMes.id, vencimentoDia),
              atualizadoEm: new Date().toISOString(), 
              atualizadoPor: activeUser 
            };
          } else if (!isEditing) {
            futuroMes.custosFixos.push({
              id: 'cf_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
              nome,
              valor,
              parcelas: null,
              pago: false,
              cartaoVinculado,
              obs,
              tipo: itemTipo,
              grupoId,
              responsavel,
              vencimentoDia,
              dataVencimento: calcularDataFutura(futuroMes.id, vencimentoDia),
              atualizadoEm: new Date().toISOString(),
              atualizadoPor: activeUser
            });
          }
        }
      }

    } else if (subtipo === 'parcelamento') {
      // 3. PARCELAMENTO: avança sequencialmente nos meses seguintes e limpa sobras
      const atual = parseInt(document.getElementById('input-parcela-atual').value, 10) || 1;
      const total = parseInt(document.getElementById('input-parcela-total').value, 10) || 12;
      const baseNomeNovo = nome.replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();

      const itemId = (isEditing && itemOriginal?.id) ? itemOriginal.id : ('cf_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4));
      const grupoId = (isEditing && grupoIdAntigo && decisao === 'todos')
        ? grupoIdAntigo
        : ('parc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4));

      const item = {
        id: itemId,
        nome: baseNomeNovo,
        valor,
        parcelas: { atual, total },
        pago: itemOriginal?.pago || false,
        cartaoVinculado,
        obs,
        tipo: 'parcelamento',
        grupoId,
        responsavel,
        vencimentoDia,
        dataVencimento,
        atualizadoEm: new Date().toISOString(),
        atualizadoPor: activeUser
      };

      if (isEditing) {
        mesAtual.custosFixos[idx] = { ...itemOriginal, ...item };
      } else {
        mesAtual.custosFixos.push(item);
      }

      if (decisao === 'todos' && temMesesFuturos) {
        let step = 1;
        for (let i = mesIndex + 1; i < state.meses.length; i++) {
          const futuroMes = state.meses[i];
          if (!futuroMes.custosFixos) futuroMes.custosFixos = [];
          const parcelaEsperada = atual + step;
          step++;

          if (cartaoVinculado && (!futuroMes.cartoes || !futuroMes.cartoes.find(c => c.cartao.toLowerCase() === cartaoVinculado.toLowerCase()))) {
            if (!futuroMes.cartoes) futuroMes.cartoes = [];
            futuroMes.cartoes.push({ cartao: cartaoVinculado, fatura: 0, limite: 0, pago: false });
          }

          const matchIdx = futuroMes.custosFixos.findIndex(c => {
            if (grupoIdAntigo && c.grupoId && c.grupoId === grupoIdAntigo) return true;
            if (c.grupoId && c.grupoId === grupoId) return true;
            const cBase = (c.nome || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase();
            return (cBase === baseNomeAntigo.toLowerCase() || cBase === baseNomeNovo.toLowerCase()) && (c.parcelas || c.tipo === 'parcelamento');
          });

          if (parcelaEsperada <= total) {
            if (matchIdx !== -1) {
              futuroMes.custosFixos[matchIdx] = {
                ...futuroMes.custosFixos[matchIdx],
                nome: baseNomeNovo,
                valor,
                parcelas: { atual: parcelaEsperada, total },
                cartaoVinculado,
                obs,
                tipo: 'parcelamento',
                grupoId,
                responsavel,
                vencimentoDia,
                dataVencimento: calcularDataFutura(futuroMes.id, vencimentoDia),
                atualizadoEm: new Date().toISOString(),
                atualizadoPor: activeUser
              };
            } else {
              futuroMes.custosFixos.push({
                id: 'cf_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                nome: baseNomeNovo,
                valor,
                parcelas: { atual: parcelaEsperada, total },
                pago: false,
                cartaoVinculado,
                obs,
                tipo: 'parcelamento',
                grupoId,
                responsavel,
                vencimentoDia,
                dataVencimento: calcularDataFutura(futuroMes.id, vencimentoDia),
                atualizadoEm: new Date().toISOString(),
                atualizadoPor: activeUser
              });
            }
          } else {
            if (matchIdx !== -1) {
              futuroMes.custosFixos.splice(matchIdx, 1);
            }
          }
        }
      }
    }

    // --- ATUALIZAÇÃO AUTOMÁTICA DA FATURA DO CARTÃO VINCULADO ---
    const cartaoAntigo = itemOriginal?.cartaoVinculado;
    const valorAntigo = Number(itemOriginal?.valor) || 0;
    const cartaoNovo = cartaoVinculado;
    const valorNovo = valor;

    if (!isEditing) {
      if (cartaoNovo) {
        if (!mesAtual.cartoes) mesAtual.cartoes = [];
        const card = mesAtual.cartoes.find(c => c.cartao.toLowerCase() === cartaoNovo.toLowerCase());
        if (card) {
          card.fatura = Math.round(((Number(card.fatura) || 0) + valorNovo) * 100) / 100;
        } else {
          mesAtual.cartoes.push({ cartao: cartaoNovo, fatura: valorNovo, limite: 0, pago: false });
        }
      }
    } else {
      if (cartaoAntigo && cartaoNovo && cartaoAntigo.toLowerCase() === cartaoNovo.toLowerCase()) {
        const diff = valorNovo - valorAntigo;
        if (diff !== 0) {
          const card = (mesAtual.cartoes || []).find(c => c.cartao.toLowerCase() === cartaoNovo.toLowerCase());
          if (card) card.fatura = Math.max(0, Math.round(((Number(card.fatura) || 0) + diff) * 100) / 100);
        }
      } else {
        if (cartaoAntigo) {
          const cAnt = (mesAtual.cartoes || []).find(c => c.cartao.toLowerCase() === cartaoAntigo.toLowerCase());
          if (cAnt) cAnt.fatura = Math.max(0, Math.round(((Number(cAnt.fatura) || 0) - valorAntigo) * 100) / 100);
        }
        if (cartaoNovo) {
          if (!mesAtual.cartoes) mesAtual.cartoes = [];
          const cNovo = mesAtual.cartoes.find(c => c.cartao.toLowerCase() === cartaoNovo.toLowerCase());
          if (cNovo) cNovo.fatura = Math.round(((Number(cNovo.fatura) || 0) + valorNovo) * 100) / 100;
          else mesAtual.cartoes.push({ cartao: cartaoNovo, fatura: valorNovo, limite: 0, pago: false });
        }
      }
    }

  } else if (tipo === 'cartao') {
    const limite = parseFloat(document.getElementById('input-cartao-limite').value) || 0;
    const item = { cartao: nome, fatura: valor, limite, pago: itemOriginal?.pago || false };

    if (isEditing) {
      mesAtual.cartoes[idx] = { ...itemOriginal, ...item };
      // Se o usuário renomeou o cartão, atualiza o nome nos meses e referências
      if (nomeAntigo && nome.toLowerCase() !== nomeAntigo.toLowerCase()) {
        for (let i = 0; i < state.meses.length; i++) {
          const m = state.meses[i];
          const c = (m.cartoes || []).find(card => card.cartao.toLowerCase() === nomeAntigo.toLowerCase());
          if (c) c.cartao = nome;
          (m.custosFixos || []).forEach(cf => {
            if (cf.cartaoVinculado && cf.cartaoVinculado.toLowerCase() === nomeAntigo.toLowerCase()) {
              cf.cartaoVinculado = nome;
            }
          });
        }
      }
    } else {
      mesAtual.cartoes.push(item);
      if (temMesesFuturos) {
        for (let i = mesIndex + 1; i < state.meses.length; i++) {
          if (!state.meses[i].cartoes) state.meses[i].cartoes = [];
          if (!state.meses[i].cartoes.find(c => c.cartao.toLowerCase() === nome.toLowerCase())) {
            state.meses[i].cartoes.push({ cartao: nome, fatura: 0, limite, pago: false });
          }
        }
      }
    }
  }

  fecharModalItem();
  salvarMudancas(`Lançamento ${nome} salvo`);
  renderApp();
};

// Exclusão de item
document.getElementById('btn-delete-item').onclick = async () => {
  const tipo = document.getElementById('item-type').value;
  const idx = parseInt(document.getElementById('item-index').value, 10);
  const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
  if (!mesAtual || isNaN(idx)) return;

  const isDebito = (tipo === 'saida' || tipo === 'custo-fixo' || tipo === 'parcelamento' || tipo === 'assinatura');
  let itemExcluido = null;
  let nomeExcluido = '';

  if (tipo === 'receita') {
    itemExcluido = mesAtual.receitas[idx];
    nomeExcluido = itemExcluido?.nome || 'Receita';
  } else if (isDebito) {
    itemExcluido = mesAtual.custosFixos[idx];
    nomeExcluido = itemExcluido?.nome || 'Custo';
  } else if (tipo === 'cartao') {
    itemExcluido = mesAtual.cartoes[idx];
    nomeExcluido = itemExcluido?.cartao || 'Cartão';
  }

  const mesIndex = state.meses.findIndex(m => m.id === state.mesAtivo);
  const temMesesFuturos = mesIndex !== -1 && mesIndex < state.meses.length - 1;
  const baseNomeExcluido = nomeExcluido.replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase();
  const grupoId = itemExcluido?.grupoId;
  const isCustoFixoOuParcela = isDebito && (itemExcluido?.tipo === 'custo-fixo' || itemExcluido?.tipo === 'assinatura' || itemExcluido?.tipo === 'parcelamento' || itemExcluido?.parcelas || !itemExcluido?.tipo);

  // Verifica se o item possui ocorrências nos meses futuros (não inclui cartão)
  let existeNosFuturos = false;
  if (temMesesFuturos && (isCustoFixoOuParcela || tipo === 'receita')) {
    for (let i = mesIndex + 1; i < state.meses.length; i++) {
      const fut = state.meses[i];
      if (isDebito) {
        const found = (fut.custosFixos || []).some(c => 
          (grupoId && c.grupoId && c.grupoId === grupoId) || 
          ((c.nome || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase() === baseNomeExcluido)
        );
        if (found) { existeNosFuturos = true; break; }
      } else if (tipo === 'receita') {
        const found = (fut.receitas || []).some(r => (r.nome || '').trim().toLowerCase() === baseNomeExcluido);
        if (found) { existeNosFuturos = true; break; }
      }
    }
  }

  let decisaoDel = 'apenas-este';
  if (existeNosFuturos) {
    decisaoDel = await confirmarAcaoFuturos({
      titulo: 'Excluir dos meses seguintes?',
      mensagem: `Você está excluindo <strong>${nomeExcluido}</strong>. Tirar também dos meses seguintes?`,
      textoTodos: 'Excluir daqui em diante',
      textoApenasEste: `Só em ${mesAtual.nome}`
    });

    if (decisaoDel === 'cancelar') return;
  }

  gravarSnapshot();

  if (tipo === 'receita') {
    mesAtual.receitas.splice(idx, 1);
    if (decisaoDel === 'todos' && temMesesFuturos) {
      for (let i = mesIndex + 1; i < state.meses.length; i++) {
        const fut = state.meses[i];
        fut.receitas = (fut.receitas || []).filter(r => (r.nome || '').trim().toLowerCase() !== baseNomeExcluido);
      }
    }
  } else if (isDebito) {
    mesAtual.custosFixos.splice(idx, 1);
    if (itemExcluido && itemExcluido.cartaoVinculado) {
      const card = (mesAtual.cartoes || []).find(c => c.cartao.toLowerCase() === itemExcluido.cartaoVinculado.toLowerCase());
      if (card) {
        card.fatura = Math.max(0, Math.round(((Number(card.fatura) || 0) - (Number(itemExcluido.valor) || 0)) * 100) / 100);
      }
    }
    if (decisaoDel === 'todos' && temMesesFuturos) {
      for (let i = mesIndex + 1; i < state.meses.length; i++) {
        const fut = state.meses[i];
        if (!fut.custosFixos) continue;
        fut.custosFixos = fut.custosFixos.filter(c => {
          if (grupoId && c.grupoId && c.grupoId === grupoId) return false;
          const cBase = (c.nome || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase();
          if (cBase === baseNomeExcluido) return false;
          return true;
        });
      }
    }
  } else if (tipo === 'cartao') {
    mesAtual.cartoes.splice(idx, 1);
    if (decisaoDel === 'todos' && temMesesFuturos) {
      for (let i = mesIndex + 1; i < state.meses.length; i++) {
        const fut = state.meses[i];
        fut.cartoes = (fut.cartoes || []).filter(c => (c.cartao || '').trim().toLowerCase() !== baseNomeExcluido);
      }
    }
  }

  fecharModalItem();
  salvarMudancas(`Item "${nomeExcluido}" excluído`);
  renderApp();
  mostrarToast(`"${nomeExcluido}" foi excluído.`, true);
};

// --- MODAL: NOVO MÊS ---
const modalMonth = document.getElementById('modal-month');
const formMonth = document.getElementById('form-month');

document.getElementById('btn-add-month').onclick = () => {
  modalMonth.classList.remove('hidden');
};

document.getElementById('btn-close-month').onclick = () => {
  modalMonth.classList.add('hidden');
  formMonth.reset();
};

formMonth.onsubmit = (e) => {
  e.preventDefault();
  const nome = document.getElementById('input-month-name').value.trim();
  if (!nome) return;

  const id = nome.toLowerCase().replace(/\s+/g, '-');
  const ultimoMes = state.meses[state.meses.length - 1];

  // Copiar custos fixos e avançar parcelas ativas
  const novosCustosFixos = [];
  if (ultimoMes && ultimoMes.custosFixos) {
    ultimoMes.custosFixos.forEach(c => {
      if (c.parcelas) {
        // Se ainda faltam parcelas, avança 1
        if (c.parcelas.atual < c.parcelas.total) {
          novosCustosFixos.push({
            nome: c.nome,
            valor: c.valor,
            parcelas: { atual: c.parcelas.atual + 1, total: c.parcelas.total },
            pago: false
          });
        }
      } else if (c.tipo !== 'saida') {
        // Custo fixo recorrente (Aluguel, Luz, etc.) - Saídas únicas NÃO são copiadas
        novosCustosFixos.push({
          nome: c.nome,
          valor: c.valor,
          parcelas: null,
          pago: false,
          cartaoVinculado: c.cartaoVinculado,
          obs: c.obs,
          tipo: 'custo-fixo'
        });
      }
    });
  }

  // Copiar estrutura de cartões com fatura zerada
  const novosCartoes = [];
  if (ultimoMes && ultimoMes.cartoes) {
    ultimoMes.cartoes.forEach(c => {
      novosCartoes.push({
        cartao: c.cartao,
        fatura: 0,
        limite: c.limite,
        pago: false
      });
    });
  }

  // Copiar receitas base (Salários)
  const novasReceitas = [];
  if (ultimoMes && ultimoMes.receitas) {
    ultimoMes.receitas.forEach(r => {
      if (r.nome.toLowerCase().includes('salário')) {
        novasReceitas.push({
          nome: r.nome,
          valor: r.valor,
          obs: '',
          recebido: false
        });
      }
    });
  }

  const novoMes = {
    id,
    nome,
    custosFixos: novosCustosFixos,
    cartoes: novosCartoes,
    receitas: novasReceitas,
    saldoAnterior: ultimoMes ? ultimoMes.saldoFinal : 0,
    despesasTotais: 0,
    saldoFinal: 0
  };

  state.meses.push(novoMes);
  state.mesAtivo = id;

  modalMonth.classList.add('hidden');
  formMonth.reset();
  salvarMudancas(`Novo mês ${nome} criado`);
  renderApp();
};

// --- MODAL: AJUSTAR SALDO ANTERIOR ---
const modalSaldo = document.getElementById('modal-saldo-anterior');
const formSaldo = document.getElementById('form-saldo-anterior');
const btnCloseSaldo = document.getElementById('btn-close-saldo');
const boxSaldoAnterior = document.getElementById('box-saldo-anterior');
const btnPuxarMesAnterior = document.getElementById('btn-puxar-mes-anterior');
const inputSaldoVal = document.getElementById('input-saldo-anterior-val');
const txtSaldoMesAnterior = document.getElementById('txt-saldo-mes-anterior');
const chkPropagar = document.getElementById('chk-propagar-futuro');

if (boxSaldoAnterior) {
  boxSaldoAnterior.onclick = () => {
    const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
    if (!mesAtual) return;

    const idx = state.meses.findIndex(m => m.id === state.mesAtivo);
    const mesAnterior = idx > 0 ? state.meses[idx - 1] : null;

    document.getElementById('modal-saldo-title').textContent = `Saldo anterior · ${mesAtual.nome}`;
    inputSaldoVal.value = mesAtual.saldoAnterior !== undefined ? mesAtual.saldoAnterior : 0;
    
    if (mesAnterior) {
      txtSaldoMesAnterior.textContent = `R$ ${formatMoney(mesAnterior.saldoFinal)}`;
      btnPuxarMesAnterior.classList.remove('hidden');
    } else {
      btnPuxarMesAnterior.classList.add('hidden');
    }

    chkPropagar.checked = false;
    modalSaldo.classList.remove('hidden');
  };
}

if (btnCloseSaldo) {
  btnCloseSaldo.onclick = () => {
    modalSaldo.classList.add('hidden');
  };
}

if (btnPuxarMesAnterior) {
  btnPuxarMesAnterior.onclick = () => {
    const idx = state.meses.findIndex(m => m.id === state.mesAtivo);
    if (idx > 0) {
      const mesAnterior = state.meses[idx - 1];
      inputSaldoVal.value = mesAnterior.saldoFinal || 0;
    }
  };
}

if (formSaldo) {
  formSaldo.onsubmit = (e) => {
    e.preventDefault();
    const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
    if (!mesAtual) return;

    const novoSaldo = parseFloat(inputSaldoVal.value) || 0;
    mesAtual.saldoAnterior = Math.round(novoSaldo * 100) / 100;
    mesAtual.saldoManual = true;

    // Se marcou para propagar em cascata nos próximos meses
    if (chkPropagar.checked) {
      const idx = state.meses.findIndex(m => m.id === state.mesAtivo);
      for (let i = idx + 1; i < state.meses.length; i++) {
        state.meses[i].saldoManual = false; // passa a seguir a cascata
      }
    }

    modalSaldo.classList.add('hidden');
    salvarMudancas(`Saldo anterior de ${mesAtual.nome} ajustado para R$ ${formatMoney(novoSaldo)}`);
    renderApp();
  };
}

// --- MODAL: AJUSTAR SALDO EM CONTA ---
// O valor digitado é o saldo real do banco; a diferença para o calculado vira mes.ajusteSaldo
const modalSaldoConta = document.getElementById('modal-saldo-conta');
const formSaldoConta = document.getElementById('form-saldo-conta');
const inputSaldoConta = document.getElementById('input-saldo-conta-val');
const boxSaldoConta = document.getElementById('box-saldo-conta');

function abrirModalSaldoConta() {
  const mes = state.meses.find(m => m.id === state.mesAtivo);
  if (!mes || !modalSaldoConta) return;
  const calculado = calcularSaldoEmConta(mes, true);
  const ajuste = Number(mes.ajusteSaldo) || 0;
  document.getElementById('modal-saldo-conta-title').textContent = `Saldo em conta · ${mes.nome}`;
  document.getElementById('txt-saldo-conta-calculado').textContent = `R$ ${formatMoney(calculado)}`;
  const linhaAjuste = document.getElementById('row-saldo-conta-ajuste');
  linhaAjuste.classList.toggle('hidden', !ajuste);
  document.getElementById('txt-saldo-conta-ajuste').textContent = `${ajuste > 0 ? '+' : '−'}R$ ${formatMoney(Math.abs(ajuste))}`;
  document.getElementById('btn-remover-ajuste-saldo').classList.toggle('hidden', !ajuste);
  inputSaldoConta.value = (Math.round((calculado + ajuste) * 100) / 100).toFixed(2);
  modalSaldoConta.classList.remove('hidden');
  if (window.innerWidth > 900) setTimeout(() => { inputSaldoConta.focus(); inputSaldoConta.select(); }, 50);
}

if (boxSaldoConta) {
  boxSaldoConta.onclick = abrirModalSaldoConta;
  boxSaldoConta.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirModalSaldoConta(); } };
}
document.getElementById('btn-close-saldo-conta')?.addEventListener('click', () => modalSaldoConta.classList.add('hidden'));

document.getElementById('btn-remover-ajuste-saldo')?.addEventListener('click', () => {
  const mes = state.meses.find(m => m.id === state.mesAtivo);
  if (!mes) return;
  delete mes.ajusteSaldo;
  modalSaldoConta.classList.add('hidden');
  salvarMudancas(`Ajuste de saldo de ${mes.nome} removido`);
  renderApp();
});

if (formSaldoConta) {
  formSaldoConta.onsubmit = (e) => {
    e.preventDefault();
    const mes = state.meses.find(m => m.id === state.mesAtivo);
    if (!mes) return;
    const informado = parseFloat(String(inputSaldoConta.value).replace(',', '.'));
    if (isNaN(informado)) return;
    const ajuste = Math.round((informado - calcularSaldoEmConta(mes, true)) * 100) / 100;
    if (Math.abs(ajuste) < 0.005) delete mes.ajusteSaldo;
    else mes.ajusteSaldo = ajuste;
    modalSaldoConta.classList.add('hidden');
    salvarMudancas(`Saldo em conta de ${mes.nome} ajustado para R$ ${formatMoney(informado)}`);
    renderApp();
  };
}

// --- MODAL: EDITAR DATA DE FECHAMENTO ---
const modalFechamento = document.getElementById('modal-fechamento');
const formFechamento = document.getElementById('form-fechamento');
const btnCloseFechamento = document.getElementById('btn-close-fechamento');
const boxFechamentoDate = document.getElementById('box-fechamento-date');
const inputFechamentoVal = document.getElementById('input-fechamento-val');

if (boxFechamentoDate) {
  boxFechamentoDate.onclick = () => {
    const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
    if (!mesAtual) return;
    inputFechamentoVal.value = mesAtual.fechamento || '';
    modalFechamento.classList.remove('hidden');
    inputFechamentoVal.focus();
  };
}

if (btnCloseFechamento) {
  btnCloseFechamento.onclick = () => {
    modalFechamento.classList.add('hidden');
  };
}

if (formFechamento) {
  formFechamento.onsubmit = (e) => {
    e.preventDefault();
    const mesAtual = state.meses.find(m => m.id === state.mesAtivo);
    if (!mesAtual) return;
    gravarSnapshot();
    mesAtual.fechamento = inputFechamentoVal.value.trim();
    modalFechamento.classList.add('hidden');
    salvarMudancas(`Data de fechamento alterada para ${mesAtual.fechamento}`);
    renderApp();
    mostrarToast(`Data de fechamento ajustada para ${mesAtual.fechamento}`);
  };
}

// --- PERSISTÊNCIA & LOCAL/GITHUB SYNC ---
async function salvarNoServidorLocal() {
  try {
    const res = await fetch('/api/salvar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state)
    });
    if (res.ok) {
      const data = await res.json();
      console.log('Salvo no disco do servidor:', data.timestamp);
    }
  } catch (e) {
    // Modo offline/sem servidor
  }
}

function salvarMudancas(motivo = 'Atualização') {
  recalcularCascata();

  // Modo simulação: nada é persistido (nem local, nem servidor, nem GitHub)
  if (window.modoSimulacao) return;

  state.ultimaAtualizacao = new Date().toISOString();

  // 1. Salvar no localStorage local imediatamente
  localStorage.setItem('maya_financas_dados', JSON.stringify(state));

  // 2. Salvar no servidor local (atualiza dados.json no PC para refletir no celular)
  salvarNoServidorLocal();

  // 3. Se houver token do GitHub configurado, agendar push debounced
  if (syncConfig.token && syncConfig.repo) {
    const indicator = document.querySelector('.sync-indicator');
    const label = document.querySelector('.sync-label');
    if (indicator) indicator.className = 'sync-indicator saving';
    if (label) label.textContent = 'Salvando…';

    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
      saveTimeout = null;
      syncPushGitHub(motivo);
    }, 1200);
  } else if (!window.location.hostname.includes('localhost') && !window.location.hostname.includes('192.168.')) {
    mostrarToast('Salvo só neste aparelho. Configure o token nas configurações para sincronizar.', false);
  }
}

// --- SANITIZADOR DE DADOS (GARANTE ZERO DUPLICAÇÕES) ---
function sanitizarDadosDuplicados(dados) {
  if (!dados || !dados.meses) return dados;
  dados.meses.forEach(m => {
    const seenRec = new Set();
    m.receitas = (m.receitas || []).filter(r => {
      const k = (r.nome || '').trim().toLowerCase() + '_' + r.valor;
      if (seenRec.has(k)) return false;
      seenRec.add(k);
      return true;
    });

    const seenFix = new Set();
    m.custosFixos = (m.custosFixos || []).filter(c => {
      const p = c.parcelas ? `${c.parcelas.atual}/${c.parcelas.total}` : '';
      const baseNome = (c.nome || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase();
      const k = baseNome + '_' + c.valor + '_' + p;
      if (seenFix.has(k)) return false;
      seenFix.add(k);
      return true;
    });

    // Sanitizar cartões duplicados
    const seenCards = new Set();
    m.cartoes = (m.cartoes || []).filter(c => {
      const k = (c.cartao || '').trim().toLowerCase();
      if (seenCards.has(k)) return false;
      seenCards.add(k);
      return true;
    });
  });
  return dados;
}

async function syncPushGitHub(mensagem = 'Atualização pelo app', retryCount = 0) {
  const indicator = document.querySelector('.sync-indicator');
  const label = document.querySelector('.sync-label');

  if (!syncConfig.token || !syncConfig.repo) {
    if (indicator) indicator.className = 'sync-indicator offline';
    if (label) label.textContent = 'Só local';
    return;
  }

  // Nunca sobe dados de simulação
  if (window.modoSimulacao) return;

  // Trava de segurança: um aparelho sem dados nunca apaga o que está na nuvem
  if (!state.meses || state.meses.length === 0) {
    console.warn('Push cancelado: estado sem meses.');
    return;
  }

  try {
    if (indicator) indicator.className = 'sync-indicator saving';
    if (label) label.textContent = 'Sincronizando…';

    // 1. Busca sempre o SHA mais recente na nuvem para autorizar a gravação
    let latestSha = syncConfig.sha;

    try {
      const getRes = await fetch(`https://api.github.com/repos/${syncConfig.repo}/contents/dados.json?ref=${syncConfig.branch}&_t=${Date.now()}`, {
        headers: {
          'Authorization': `Bearer ${syncConfig.token}`,
          'Accept': 'application/vnd.github.v3+json'
        }
      });
      if (getRes.ok) {
        const fileData = await getRes.json();
        latestSha = fileData.sha;
      }
    } catch (e) {
      console.warn('Busca de SHA recente falhou, usando local:', e);
    }

    // A simulação pode ter começado enquanto buscávamos o SHA
    if (window.modoSimulacao) {
      if (indicator) indicator.className = 'sync-indicator';
      if (label) label.textContent = 'Simulação';
      return;
    }

    state.ultimaAtualizacao = new Date().toISOString();
    state.ultimoAutor = activeUser;
    sanitizarDadosDuplicados(state);

    const jsonStr = JSON.stringify(state, null, 2);
    const utf8Bytes = new TextEncoder().encode(jsonStr);
    const binaryStr = Array.from(utf8Bytes, b => String.fromCharCode(b)).join('');
    const contentBase64 = btoa(binaryStr);

    const putRes = await fetch(`https://api.github.com/repos/${syncConfig.repo}/contents/dados.json`, {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${syncConfig.token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/vnd.github.v3+json'
      },
      body: JSON.stringify({
        message: `Finanças [${activeUser}]: ${mensagem}`,
        content: contentBase64,
        branch: syncConfig.branch,
        sha: latestSha || undefined
      })
    });

    if (putRes.status === 409 && retryCount < 2) {
      console.warn('Conflito 409 no push, tentando novamente com novo SHA...');
      await new Promise(r => setTimeout(r, 600));
      return await syncPushGitHub(mensagem, retryCount + 1);
    }

    if (!putRes.ok) {
      throw new Error(`Erro no push: HTTP ${putRes.status}`);
    }

    const resData = await putRes.json();
    syncConfig.sha = resData.content.sha;
    localStorage.setItem('maya_financas_sha', syncConfig.sha);
    localStorage.setItem('maya_financas_dados', JSON.stringify(state));

    if (indicator) indicator.className = 'sync-indicator';
    if (label) label.textContent = 'Sincronizado';
  } catch (err) {
    console.error('Falha ao sincronizar com GitHub:', err);
    if (indicator) indicator.className = 'sync-indicator error';
    if (label) label.textContent = 'Erro ao sincronizar';
  }
}

async function syncPullGitHub(manual = false) {
  const indicator = document.querySelector('.sync-indicator');
  const label = document.querySelector('.sync-label');

  // Não sobrescreve o cenário enquanto o Gui está simulando
  if (window.modoSimulacao) return;

  if (!syncConfig.token || !syncConfig.repo) {
    if (indicator) indicator.className = 'sync-indicator offline';
    if (label) label.textContent = 'Só local';
    return;
  }

  try {
    if (indicator) indicator.className = 'sync-indicator saving';
    if (label) label.textContent = 'Atualizando…';

    const res = await fetch(`https://api.github.com/repos/${syncConfig.repo}/contents/dados.json?ref=${syncConfig.branch}&_t=${Date.now()}`, {
      headers: {
        'Authorization': `Bearer ${syncConfig.token}`,
        'Accept': 'application/vnd.github.v3+json'
      }
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const fileData = await res.json();
    syncConfig.sha = fileData.sha;
    localStorage.setItem('maya_financas_sha', fileData.sha);

    // Decodifica base64 para UTF-8
    const binary = atob(fileData.content.replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    const jsonStr = new TextDecoder().decode(bytes);
    const remoteState = JSON.parse(jsonStr);

    if (remoteState && remoteState.meses) {
      sanitizarDadosDuplicados(remoteState);
      state = remoteState;
      localStorage.setItem('maya_financas_dados', JSON.stringify(state));
      recalcularCascata();
      renderApp();
      if (manual) mostrarToast('Dados atualizados com sucesso da nuvem!', false);
    }

    if (indicator) indicator.className = 'sync-indicator';
    if (label) label.textContent = 'Sincronizado';
  } catch (err) {
    console.warn('Não foi possível puxar do GitHub:', err);
    if (indicator) indicator.className = 'sync-indicator offline';
    if (label) label.textContent = 'Offline';
    if (manual) {
      // Mensagem que diz o que corrigir, não só que falhou
      const status = String(err && err.message || '');
      let motivo = 'Não foi possível conectar ao GitHub.';
      if (status.includes('401')) motivo = 'GitHub recusou o token (401): token errado, incompleto ou vencido.';
      else if (status.includes('403')) motivo = 'Token sem permissão (403): em Contents, marque "Read and write".';
      else if (status.includes('404')) motivo = `Não achei ${syncConfig.repo}/dados.json (404): confira o repositório ${syncConfig.repo} no token e o branch "${syncConfig.branch}".`;
      mostrarToast(motivo, false);
      const toastEl = document.getElementById('toast');
      if (toastEl) { clearTimeout(toastTimeout); toastTimeout = setTimeout(() => toastEl.classList.add('hidden'), 7000); }
    }
  }
}

function updateSyncIndicator() {
  const indicator = document.querySelector('.sync-indicator');
  const label = document.querySelector('.sync-label');
  const btnSync = document.getElementById('btn-sync-status');
  if (!indicator || !label) return;

  if (!syncConfig.token) {
    indicator.className = 'sync-indicator offline';
    label.textContent = 'Só local';
    if (btnSync) btnSync.title = 'Nenhum token configurado. Clique para ativar a sincronização na nuvem.';
  } else {
    indicator.className = 'sync-indicator';
    label.textContent = 'Sincronizado';
    if (btnSync) btnSync.title = 'Sincronizado com a nuvem (Toque para atualizar)';
  }
}

const btnSyncStatusEl = document.getElementById('btn-sync-status');
if (btnSyncStatusEl) {
  btnSyncStatusEl.onclick = () => {
    if (!syncConfig.token) {
      document.getElementById('btn-open-settings').click();
    } else {
      sincronizarServidorCompleto(true);
    }
  };
}

// --- MODAL DE CONFIGURAÇÕES ---
const modalSettings = document.getElementById('modal-settings');
document.getElementById('btn-open-settings').onclick = () => {
  document.getElementById('cfg-repo').value = syncConfig.repo;
  document.getElementById('cfg-branch').value = syncConfig.branch;
  document.getElementById('cfg-token').value = syncConfig.token;
  const cfgUser = document.getElementById('cfg-active-user');
  if (cfgUser) cfgUser.value = activeUser;
  modalSettings.classList.remove('hidden');
};

document.getElementById('btn-close-settings').onclick = () => {
  modalSettings.classList.add('hidden');
};

document.getElementById('btn-save-settings').onclick = () => {
  syncConfig.repo = document.getElementById('cfg-repo').value.trim();
  syncConfig.branch = document.getElementById('cfg-branch').value.trim();
  syncConfig.token = document.getElementById('cfg-token').value.trim();

  const cfgUser = document.getElementById('cfg-active-user');
  if (cfgUser) {
    activeUser = cfgUser.value;
    localStorage.setItem('maya_financas_user', activeUser);
    atualizarUsuarioUI();
    renderApp();
  }

  localStorage.setItem('maya_financas_repo', syncConfig.repo);
  localStorage.setItem('maya_financas_branch', syncConfig.branch);
  localStorage.setItem('maya_financas_token', syncConfig.token);

  modalSettings.classList.add('hidden');
  updateSyncIndicator();
  if (syncConfig.token) {
    syncPullGitHub(true);
  }
};

const btnToggleUser = document.getElementById('btn-toggle-user');
if (btnToggleUser) {
  btnToggleUser.onclick = () => {
    activeUser = (activeUser === 'Guilherme') ? 'Maria' : 'Guilherme';
    localStorage.setItem('maya_financas_user', activeUser);
    atualizarUsuarioUI();
    renderApp();
    mostrarToast(`Usando como ${activeUser}`, false);
  };
}

const cfgActiveUser = document.getElementById('cfg-active-user');
if (cfgActiveUser) {
  cfgActiveUser.onchange = (e) => {
    activeUser = e.target.value;
    localStorage.setItem('maya_financas_user', activeUser);
    atualizarUsuarioUI();
  };
}

// User pills no modal de lançamento
document.querySelectorAll('#user-select-pills .user-pill').forEach(pill => {
  pill.onclick = () => {
    document.querySelectorAll('#user-select-pills .user-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    const u = pill.getAttribute('data-user');
    const input = document.getElementById('input-item-responsavel');
    if (input) input.value = u;
  };
});

document.getElementById('btn-force-pull').onclick = () => {
  syncConfig.repo = document.getElementById('cfg-repo').value.trim();
  syncConfig.token = document.getElementById('cfg-token').value.trim();
  syncPullGitHub();
};

document.getElementById('btn-force-push').onclick = () => {
  syncConfig.repo = document.getElementById('cfg-repo').value.trim();
  syncConfig.token = document.getElementById('cfg-token').value.trim();
  syncPushGitHub('Sincronização forçada');
};

// Exportar / Importar / Restaurar
document.getElementById('btn-export-json').onclick = () => {
  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(state, null, 2));
  const dlAnchor = document.createElement('a');
  dlAnchor.setAttribute("href", dataStr);
  dlAnchor.setAttribute("download", `maya-financas-${new Date().toISOString().slice(0, 10)}.json`);
  dlAnchor.click();
};

document.getElementById('btn-import-json').onclick = () => {
  document.getElementById('file-import').click();
};

document.getElementById('file-import').onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (event) => {
    try {
      const imported = JSON.parse(event.target.result);
      if (imported && imported.meses) {
        state = imported;
        salvarMudancas('Backup restaurado');
        renderApp();
        alert('Backup restaurado com sucesso!');
      }
    } catch (err) {
      alert('Arquivo JSON inválido.');
    }
  };
  reader.readAsText(file);
};

const btnRestoreOriginal = document.getElementById('btn-restore-original');
if (btnRestoreOriginal) {
  btnRestoreOriginal.onclick = async () => {
    if (confirm('Tem certeza que deseja restaurar os dados originais da planilha? Todas as alterações locais serão substituídas.')) {
      try {
        gravarSnapshot();
        const res = await fetch('dados.json?t=' + Date.now());
        if (res.ok) {
          state = await res.json();
          localStorage.setItem('maya_financas_dados', JSON.stringify(state));
          modalSettings.classList.add('hidden');
          renderApp();
          mostrarToast('Dados originais restaurados com sucesso!', false);
        } else {
          alert('Não foi possível carregar dados.json.');
        }
      } catch (err) {
        alert('Erro ao restaurar: ' + err.message);
      }
    }
  };
}

// Botão Recarregar / F5 (para PWA / iPhone)
const btnReloadPwa = document.getElementById('btn-reload-pwa');
if (btnReloadPwa) {
  btnReloadPwa.onclick = async () => {
    btnReloadPwa.classList.add('spinning');
    await sincronizarServidorCompleto(false);
    setTimeout(() => {
      window.location.reload();
    }, 200);
  };
}

async function sincronizarServidorCompleto(manual = false) {
  if (window.modoSimulacao) {
    if (manual) mostrarToast('Modo simulação ativo — sincronização pausada.', false);
    return;
  }
  // 1. Se tiver token do GitHub configurado, prioriza a nuvem 24/7
  if (syncConfig.token && syncConfig.repo) {
    await syncPullGitHub(manual);
    return;
  }

  // 2. Fallback: Servidor local no PC
  try {
    const res = await fetch('/api/dados?t=' + Date.now());
    if (res.ok) {
      const serverData = await res.json();
      const localStr = localStorage.getItem('maya_financas_dados');
      let localData = null;
      if (localStr) {
        try { localData = JSON.parse(localStr); } catch (e) {}
      }

      const timeLocal = localData?.ultimaAtualizacao ? new Date(localData.ultimaAtualizacao).getTime() : 0;
      const timeServer = serverData?.ultimaAtualizacao ? new Date(serverData.ultimaAtualizacao).getTime() : 0;

      if (timeLocal > timeServer && localData && localData.meses) {
        // As alterações locais (feitas neste aparelho) são mais recentes: envia pro servidor
        state = localData;
        await salvarNoServidorLocal();
        if (manual) mostrarToast('Dados enviados e salvos no PC com sucesso!', false);
      } else if (serverData && serverData.meses) {
        // O servidor tem dados mais recentes: atualiza este aparelho
        state = serverData;
        localStorage.setItem('maya_financas_dados', JSON.stringify(state));
        renderApp();
        if (manual) mostrarToast('Dados atualizados com o PC com sucesso!', false);
      }
    }
  } catch (err) {
    if (manual) mostrarToast('Modo offline — Servidor local não respondeu.', false);
  }
}

// Quando alternar abas ou abrir o navegador no celular/PC, sincroniza automaticamente
window.addEventListener('focus', () => sincronizarServidorCompleto(false));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    sincronizarServidorCompleto(false);
  }
});

// --- INICIALIZAÇÃO DO APP ---
async function init() {
  // 0. Suporte a auto-configuração por link (Zero atrito para celulares)
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const tokenParam = urlParams.get('token');
    const userParam = urlParams.get('user');
    const repoParam = urlParams.get('repo');

    let configChanged = false;
    if (tokenParam) {
      syncConfig.token = tokenParam.trim();
      localStorage.setItem('maya_financas_token', syncConfig.token);
      configChanged = true;
    }
    if (repoParam) {
      syncConfig.repo = repoParam.trim();
      localStorage.setItem('maya_financas_repo', syncConfig.repo);
      configChanged = true;
    }
    if (userParam) {
      activeUser = (userParam.toLowerCase().includes('maria')) ? 'Maria' : 'Guilherme';
      localStorage.setItem('maya_financas_user', activeUser);
      configChanged = true;
    }

    if (configChanged) {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    }
  } catch (e) {
    console.warn('Erro ao processar parâmetros de URL:', e);
  }

  // 1. Tentar carregar do localStorage
  const localData = localStorage.getItem('maya_financas_dados');
  if (localData) {
    try {
      const parsed = JSON.parse(localData);
      if (parsed && (parsed.versao === '1.2' || parsed.versao === '1.1')) {
        state = sanitizarDadosDuplicados(parsed);
      } else {
        localStorage.removeItem('maya_financas_dados');
      }
    } catch (e) {
      console.warn('Erro ao carregar do cache local', e);
    }
  }

  // 2. Tentar sincronizar com o servidor local (compara quem está mais recente)
  try {
    const res = await fetch('/api/dados?t=' + Date.now());
    if (res.ok) {
      const serverData = await res.json();
      const timeLocal = state?.ultimaAtualizacao ? new Date(state.ultimaAtualizacao).getTime() : 0;
      const timeServer = serverData?.ultimaAtualizacao ? new Date(serverData.ultimaAtualizacao).getTime() : 0;

      if (timeLocal > timeServer && state.meses && state.meses.length > 0) {
        // O PC tem dados mais recentes no cache local: sobe para o servidor
        salvarNoServidorLocal();
      } else if (serverData && serverData.meses) {
        // O servidor tem dados mais recentes: adota eles
        state = serverData;
        localStorage.setItem('maya_financas_dados', JSON.stringify(state));
      }
    }
  } catch (err) {
    console.warn('Servidor local offline:', err);
  }

  // 3. Fallback se ainda não tiver meses
  if (!state.meses || state.meses.length === 0) {
    try {
      const res = await fetch('dados.json');
      if (res.ok) {
        state = await res.json();
        localStorage.setItem('maya_financas_dados', JSON.stringify(state));
      }
    } catch (err) {
      console.warn('Não foi possível carregar dados.json local:', err);
    }
  }

  // Define mês ativo padrão (preferencialmente Nov 26 ou Dez 26)
  if (!state.mesAtivo || !state.meses.find(m => m.id === state.mesAtivo)) {
    const defaultMonth = state.meses.find(m => m.id === 'nov-26') || state.meses[0];
    if (defaultMonth) state.mesAtivo = defaultMonth.id;
  }

  // Garantir IDs únicos e autor padrão para itens legados
  if (state && state.meses) {
    state.meses.forEach(m => {
      (m.receitas || []).forEach((r, idx) => {
        if (!r.id) r.id = `rec_${m.id}_${idx}`;
        if (!r.responsavel) r.responsavel = 'Guilherme';
      });
      (m.custosFixos || []).forEach((c, idx) => {
        if (!c.id) c.id = `cf_${m.id}_${idx}`;
        if (!c.responsavel) c.responsavel = 'Guilherme';
      });
    });
  }

  atualizarUsuarioUI();

  iniciarTema();
  iniciarFiltrosLista();
  activeMobileSector = (location.hash === '#planilha') ? 'planilha' : 'resumo';
  renderApp();

  // 4. Se tiver token do GitHub, tenta puxar a versão mais recente da nuvem
  if (syncConfig.token) {
    syncPullGitHub();
  }
}

window.addEventListener('DOMContentLoaded', init);
