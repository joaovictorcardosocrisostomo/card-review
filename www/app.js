/* EUQ Revisão — app de revisão estilo Anki para o Exame Unificado de Química. Offline, sem dependências externas. */
'use strict';
const DATA = window.EUQ_DATA || { questions: [], exams: [] };
const Q = DATA.questions;
const QBY = Object.fromEntries(Q.map(q => [q.id, q]));
const EXAMS = DATA.exams; // [{exam, edicao, data, n, pesoTotal}]
const EXBY = Object.fromEntries(EXAMS.map(e => [e.exam, e]));
const PROVA_SEG = 4 * 3600; // 4 h
const AREAS = [
  { k: 'Química Geral', ic: '⚛️', c: 'bg-blue' }, { k: 'Físico-Química', ic: '🔥', c: 'bg-orange' },
  { k: 'Analítica', ic: '🧪', c: 'bg-green' }, { k: 'Inorgânica', ic: '💎', c: 'bg-teal' },
  { k: 'Orgânica', ic: '⬡', c: 'bg-pink' }, { k: 'Bioquímica', ic: '🧬', c: 'bg-red' },
];
const AREA = Object.fromEntries(AREAS.map(a => [a.k, a]));
const LETTERS = ['a', 'b', 'c', 'd', 'e'];

/* ---------------- armazenamento ---------------- */
const KEY = 'euq.v1';
function loadDB() {
  let d = null; try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
  d = d || {};
  return Object.assign({ cards: {}, sessions: [], current: null, daily: {}, streak: { last: '', n: 0 },
    settings: { newPerDay: 20, paperDefault: true, simExplain: false, shuffle: true, engine: 'p2t', provaMin: 240 } }, d,
    { settings: Object.assign({ newPerDay: 20, paperDefault: true, simExplain: false, shuffle: true, engine: 'p2t', provaMin: 240 }, d.settings || {}) });
}
let DB = loadDB();
function save() { try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) { toast('Não foi possível salvar o progresso'); } }
const today = () => new Date().toISOString().slice(0, 10);

/* ---------------- utilidades ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtN = (v, d = 2) => Number(v).toFixed(d).replace('.', ',');
function fmtT(sec) { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return h ? `${h}h${String(m).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`; }
function fmtDur(sec) { sec = Math.round(sec); const h = Math.floor(sec / 3600), m = Math.round(sec % 3600 / 60); return h ? (m ? `${h} h ${String(m).padStart(2, '0')} min` : `${h} h`) : `${m} min`; }
function fmtMin(sec) { sec = Math.round(Math.abs(sec)); const m = Math.floor(sec / 60), s = sec % 60; return m ? `${m} min${s ? ' ' + s + ' s' : ''}` : `${s} s`; }
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }
const provaMinAtual = () => (S && S.provaMin) || DB.settings.provaMin || 240;
// segundos-meta de uma questão: tempo de prova × peso ÷ soma dos pesos da prova
const target = (q, min) => (min || provaMinAtual()) * 60 * q.peso / (EXBY[q.exam]?.pesoTotal || 54.3);
const valid = q => !q.cancelada && !q.discursiva;

/* markdown + KaTeX (com mhchem) */
function md(src) {
  if (!src) return '';
  const store = [];
  let s = String(src).replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => { store.push([t, true]); return `@@M${store.length - 1}@@`; })
    .replace(/\$([^$\n]+?)\$/g, (_, t) => { store.push([t, false]); return `@@M${store.length - 1}@@`; });
  let html = window.marked ? marked.parse(s, { breaks: false, gfm: true }) : esc(s).replace(/\n/g, '<br>');
  html = html.replace(/@@M(\d+)@@/g, (_, i) => {
    const [t, disp] = store[+i];
    try { return katex.renderToString(t, { displayMode: disp, throwOnError: false, strict: false }); } catch (e) { return esc(t); }
  });
  return html;
}
const mdi = s => md(s).replace(/^<p>([\s\S]*)<\/p>\s*$/, '$1'); // inline

/* ---------------- repetição espaçada (SM-2 simplificado) ---------------- */
function card(id) { return DB.cards[id] || (DB.cards[id] = { ef: 2.5, ivl: 0, due: 0, reps: 0, lapses: 0, hist: [] }); }
function previewIvl(c, g) {
  if (g === 0) return 10 / 1440;
  if (c.reps === 0 || c.ivl === 0) return [0, 1, 1, 3][g] || 1;
  if (g === 1) return Math.max(1, c.ivl * 1.2);
  if (g === 2) return Math.max(1, c.ivl * c.ef);
  return Math.max(2, c.ivl * c.ef * 1.3);
}
function grade(id, g) {
  const c = card(id); const ivl = previewIvl(c, g);
  if (g === 0) { c.lapses++; c.ef = Math.max(1.3, c.ef - 0.2); c.ivl = 0; }
  else { c.ef = Math.max(1.3, c.ef + [0, -0.15, 0, 0.15][g]); c.ivl = ivl; c.reps++; }
  c.due = Date.now() + ivl * 86400000; save();
}
const ivlLabel = d => d < 1 ? `${Math.round(d * 1440)} min` : d < 30 ? `${Math.round(d)} d` : `${Math.round(d / 30)} m`;
function record(id, r) {
  const c = card(id); const first = !c.hist.length;
  c.hist.push({ t: Date.now(), ok: r.ok, sec: Math.round(r.sec), mode: r.mode, choice: r.choice ?? null });
  if (c.hist.length > 12) c.hist.shift();
  if (first) { const d = today(); DB.daily[d] = (DB.daily[d] || 0) + 1; }
  // sequência de dias
  const t = today(); if (DB.streak.last !== t) { const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10); DB.streak.n = DB.streak.last === y ? DB.streak.n + 1 : 1; DB.streak.last = t; }
  save();
}
function dueList() {
  const now = Date.now();
  const due = Q.filter(q => valid(q) && DB.cards[q.id] && DB.cards[q.id].hist.length && DB.cards[q.id].due <= now).map(q => q.id);
  const newToday = Math.max(0, DB.settings.newPerDay - (DB.daily[today()] || 0));
  const fresh = shuffle(Q.filter(q => valid(q) && !(DB.cards[q.id] && DB.cards[q.id].hist.length)).map(q => q.id)).slice(0, newToday);
  return { due, fresh };
}

/* ---------------- nota estimada (regra EUQ) ---------------- */
// nota = 10 × Σ pesos das acertadas / Σ pesos das válidas respondidas (anuladas não contam)
function notaDe(results) {
  let ok = 0, tot = 0;
  for (const r of results) { const q = QBY[r.id]; if (!q || !valid(q)) continue; tot += q.peso; if (r.ok) ok += q.peso; }
  return tot ? 10 * ok / tot : null;
}
function notaGeral(filter = () => true) {
  const res = Q.filter(q => valid(q) && filter(q) && DB.cards[q.id]?.hist.length).map(q => ({ id: q.id, ok: DB.cards[q.id].hist.at(-1).ok }));
  return { nota: notaDe(res), n: res.length };
}

/* ---------------- ritmo (tempo) ---------------- */
function pace(answers, min) {
  min = min || provaMinAtual();
  let used = 0, allot = 0; const byPeso = {};
  for (const a of answers) {
    const q = QBY[a.id]; if (!q) continue; const t = target(q, min);
    used += a.sec; allot += t;
    const k = fmtN(q.peso, 1); (byPeso[k] = byPeso[k] || { n: 0, used: 0, tgt: 0 }); byPeso[k].n++; byPeso[k].used += a.sec; byPeso[k].tgt += t;
  }
  const ratio = allot ? used / allot : 0;
  const status = ratio <= 0.85 ? 'adiantado' : ratio <= 1.0 ? 'prazo' : 'atrasado';
  return { used, allot, ratio, status, byPeso, projecao: ratio * min * 60, min };
}
function paceHTML(p, n) {
  if (!n) return '';
  const titulo = { adiantado: '⏩ Terminou adiantado', prazo: '✅ Terminou no prazo', atrasado: '⏰ Terminou atrasado' }[p.status];
  let txt = `Você usou <b>${fmtMin(p.used)}</b> para um tempo previsto de <b>${fmtMin(p.allot)}</b> (${Math.round(p.ratio * 100)}% do tempo). `;
  txt += `Nesse ritmo, a prova inteira (45 questões, ${fmtDur(p.min * 60)}) levaria <b>${fmtDur(p.projecao)}</b>.`;
  let sug = '';
  if (p.status === 'atrasado') {
    const pct = (1 - 1 / p.ratio) * 100;
    sug = `<p class="mt"><b>Meta:</b> ficar cerca de <b>${Math.ceil(pct)}% mais rápido</b> — em média <b>${fmtMin((p.used - p.allot) / n)}</b> a menos por questão.</p>`;
  } else if (p.status === 'adiantado') {
    sug = `<p class="mt">Sobraram <b>${fmtMin(p.allot - p.used)}</b>. Use a folga para revisar contas e unidades — na prova real, esse tempo vale pontos.</p>`;
  } else sug = `<p class="mt">Ritmo compatível com a prova. Mantenha a regularidade.</p>`;
  const rows = Object.entries(p.byPeso).sort().map(([k, v]) => {
    const m = v.used / v.n, t = v.tgt / v.n, late = m > t;
    return `<tr><td>Peso ${k}</td><td class="n">${v.n}</td><td class="n">${fmtT(m)}</td><td class="n">${fmtT(t)}</td><td class="n" style="color:${late ? 'var(--orange)' : 'var(--green)'}">${late ? '+' : '−'}${fmtT(Math.abs(m - t))}</td></tr>`;
  }).join('');
  return `<div class="pace ${p.status}"><div class="h">${titulo}</div><p style="margin:6px 0 0">${txt}</p>${sug}
    <table class="tbl mt"><tr><th>Grupo</th><th class="n">Qtd</th><th class="n">Sua média</th><th class="n">Meta</th><th class="n">Dif.</th></tr>${rows}</table></div>`;
}

/* ---------------- navegação ---------------- */
let S = null;          // sessão ativa (em memória; espelhada em DB.current)
let tick = null;
function go(h) { if (location.hash === h) render(); else location.hash = h; }
window.addEventListener('hashchange', render);
function nav(on) {
  const b = (h, i, l, k, cls = '') => `<button class="${k === on ? 'on' : ''} ${cls}" onclick="go('${h}')"><span class="i">${i}</span>${l}</button>`;
  return `<nav class="nav">${b('#/', '🏠', 'Início', 'home')}${b('#/provas', '📚', 'Provas', 'provas')}${b('#/simulado', '⏱️', 'Simulado', 'sim', 'center')}${b('#/stats', '📊', 'Desempenho', 'stats')}${b('#/ajustes', '⚙️', 'Ajustes', 'ajustes')}</nav>`;
}
function setApp(html) { clearInterval(tick); $('#app').innerHTML = `<div class="screen">${html}</div>`; window.scrollTo(0, 0); }

function render() {
  const h = location.hash || '#/';
  const [, r, a, b] = h.split('/');
  if (r === '' || r === undefined) return home();
  if (r === 'provas') return provas();
  if (r === 'prova') return prova(a);
  if (r === 'simulado') return simuladoPick();
  if (r === 'areas') return areas();
  if (r === 'stats') return stats();
  if (r === 'ajustes') return ajustes();
  if (r === 'sessao') return sessao();
  if (r === 'resultado') return resultado(a);
  if (r === 'q') return verQuestao(decodeURIComponent(a), b);
  home();
}

/* ---------------- telas ---------------- */
function home() {
  const { due, fresh } = dueList();
  const g = notaGeral();
  const cur = DB.current && QBY[DB.current.ids?.[0]] ? DB.current : null;
  const nPapel = Q.filter(q => q.aberta?.habilitada).length;
  setApp(`
  <div class="topbar"><div class="logo">Q</div><h1>EUQ Revisão</h1><button class="iconbtn" onclick="go('#/stats')">🔥<small style="font-size:13px;font-weight:800;margin-left:2px">${DB.streak.n || 0}</small></button></div>
  <div class="hero">
    <div class="label">Nota estimada EUQ</div>
    <div class="big">${g.nota == null ? '—' : fmtN(g.nota)}</div>
    <div class="sub">${g.n ? `com base nas ${g.n} questões que você já respondeu (última tentativa, pesos oficiais)` : 'Responda questões para estimar sua nota de 0 a 10'}</div>
    <div class="row"><button class="pill-btn" onclick="startReview()">Revisar agora · ${due.length + fresh.length} questões</button>
    ${cur ? `<button class="pill-btn ghost" onclick="go('#/sessao')">Continuar</button>` : ''}</div>
  </div>
  <div class="grid2">
    <button class="tile" onclick="startReview()"><div class="ic bg-purple">🃏</div><div class="t">Revisão do dia</div><div class="s">${due.length} questões para revisar · ${fresh.length} novas</div></button>
    <button class="tile" onclick="go('#/simulado')"><div class="ic bg-orange">⏱️</div><div class="t">Simulado</div><div class="s">45 questões · tempo à sua escolha · nota 0–10</div></button>
    <button class="tile" onclick="startPapel()"><div class="ic bg-green">📝</div><div class="t">Modo papel</div><div class="s">${nPapel} questões de cálculo sem alternativas</div></button>
    <button class="tile" onclick="go('#/areas')"><div class="ic bg-blue">🧭</div><div class="t">Treino por área</div><div class="s">6 áreas da química</div></button>
  </div>
  <div class="section-h"><h2>Provas</h2><a href="#/provas">Ver todas →</a></div>
  <div class="list">${EXAMS.slice().reverse().slice(0, 4).map(examRow).join('')}</div>
  ${nav('home')}`);
}
function examRow(e) {
  const qs = Q.filter(q => q.exam === e.exam); const done = qs.filter(q => DB.cards[q.id]?.hist.length).length;
  const n = notaGeral(q => q.exam === e.exam);
  return `<button class="row-card" onclick="go('#/prova/${e.exam}')"><div class="ic bg-purple" style="font-weight:800;font-size:14px">${e.edicao.replace('/', '.')}</div>
    <div class="main"><div class="t">EUQ ${e.edicao}</div><div class="s">${qs.length} questões · ${done} feitas${n.nota != null ? ' · nota ' + fmtN(n.nota) : ''}</div>
    <div class="mini-bar"><i style="width:${Math.round(done / qs.length * 100)}%"></i></div></div><div class="end">›</div></button>`;
}
function provas() {
  setApp(`<div class="topbar"><h1>Provas</h1></div><div class="list">${EXAMS.slice().reverse().map(examRow).join('')}</div>${nav('provas')}`);
}
function prova(ex) {
  const e = EXBY[ex]; if (!e) return provas();
  const qs = Q.filter(q => q.exam === ex).sort((a, b) => a.num - b.num);
  const items = qs.map(q => {
    const c = DB.cards[q.id]; const last = c?.hist.at(-1);
    const dot = q.cancelada ? '⚪' : !last ? '◯' : last.ok ? '🟢' : '🔴';
    return `<button class="row-card" onclick="startSingle('${q.id}')"><div class="ic ${AREA[q.area]?.c || 'bg-purple'}">${AREA[q.area]?.ic || '•'}</div>
      <div class="main"><div class="t">Questão ${q.num} <span class="muted" style="font-weight:600">· peso ${fmtN(q.peso, 1)}</span></div><div class="s">${esc(q.topico || q.area)}${q.cancelada ? ' · ANULADA' : ''}${q.discursiva ? ' · discursiva' : ''}</div></div><div class="end">${dot}</div></button>`;
  }).join('');
  setApp(`<div class="topbar"><button class="back" onclick="history.back()">←</button><h1>EUQ ${e.edicao}</h1></div>
   <p class="muted" style="margin-top:-8px">Aplicada em ${esc(e.data || '')} · Σ pesos = ${fmtN(e.pesoTotal, 1)}</p>
   <div class="btn-row" style="margin-bottom:16px"><button class="btn" onclick="startSimulado('${ex}')">⏱️ Simulado</button><button class="btn sec" onclick="startExamTraining('${ex}')">🃏 Treinar</button></div>
   <div class="list">${items}</div>${nav('provas')}`);
}
function areas() {
  setApp(`<div class="topbar"><button class="back" onclick="history.back()">←</button><h1>Treino por área</h1></div><div class="list">${AREAS.map(a => {
    const qs = Q.filter(q => q.area === a.k && valid(q)); const n = notaGeral(q => q.area === a.k);
    return `<button class="row-card" onclick="startArea('${a.k}')"><div class="ic ${a.c}">${a.ic}</div><div class="main"><div class="t">${a.k}</div><div class="s">${qs.length} questões${n.nota != null ? ' · nota ' + fmtN(n.nota) + ` (${n.n} feitas)` : ''}</div></div><div class="end">›</div></button>`;
  }).join('')}</div>${nav('home')}`);
}
function simuladoPick() {
  setApp(`<div class="topbar"><h1>Simulado</h1></div>
  <p class="muted" style="margin-top:-6px">Condições da prova: 45 questões, três grupos de peso; você escolhe o tempo ao iniciar (padrão EUQ: 4 h). A nota segue a regra da EUQ: soma dos pesos das acertadas ÷ soma dos pesos das válidas × 10 (anuladas não contam).</p>
  <label class="toggle"><span><b>Explicação após cada questão</b><br><span class="muted" style="font-size:13px">Desligado = prova real; explicações no final</span></span><input type="checkbox" ${DB.settings.simExplain ? 'checked' : ''} onchange="DB.settings.simExplain=this.checked;save()"></label>
  <label class="toggle"><span><b>Ordem aleatória</b><br><span class="muted" style="font-size:13px">Como na prova oficial</span></span><input type="checkbox" ${DB.settings.shuffle ? 'checked' : ''} onchange="DB.settings.shuffle=this.checked;save()"></label>
  <div class="list">${EXAMS.slice().reverse().map(e => {
    const last = DB.sessions.filter(s => s.kind === 'simulado' && s.exam === e.exam).at(-1);
    return `<button class="row-card" onclick="startSimulado('${e.exam}')"><div class="ic bg-orange">⏱️</div><div class="main"><div class="t">EUQ ${e.edicao}</div><div class="s">${last ? `Último: nota ${fmtN(last.nota)} · ${fmtT(last.pace.used)}` : 'Ainda não feito'}</div></div><div class="end">›</div></button>`;
  }).join('')}
  <button class="row-card" onclick="startMix()"><div class="ic bg-purple">🎲</div><div class="main"><div class="t">Simulado misto</div><div class="s">45 questões sorteadas de todas as edições, mesma proporção de pesos</div></div><div class="end">›</div></button></div>${nav('sim')}`);
}

/* ---------------- início de sessões ---------------- */
function newSession(o) {
  o.ids = o.ids.filter(id => QBY[id]);
  if (!o.ids.length) { toast('Nada para revisar agora 🎉'); return; }
  if (o.kind === 'avulsa') return beginSession(o, DB.settings.provaMin || 240);
  pickTime(o);
}
function beginSession(o, min) {
  DB.settings.provaMin = min;
  S = Object.assign({ sid: 's' + Date.now(), i: 0, answers: [], phase: 'ask', started: Date.now(), paper: DB.settings.paperDefault, explain: true }, o);
  S.provaMin = min; S.duration = S.ids.reduce((t, id) => t + target(QBY[id], min), 0);
  closeModal(); DB.current = S; save(); go('#/sessao');
}
let pendingSession = null;
const hLbl = m => { const h = Math.floor(m / 60), r = m % 60; return r ? `${h}h${String(r).padStart(2, '0')}` : `${h} h`; };
function pickTime(o) {
  pendingSession = o; const cur = DB.settings.provaMin || 240;
  const opts = [180, 210, 240, 270, 300];
  modal(`<h3>Tempo de prova</h3><p class="muted" style="margin-top:-6px">${o.ids.length} questões · ${esc(o.title)}</p>
   <div class="seg" style="flex-wrap:wrap">${opts.map(m => `<button class="${m === cur ? 'on' : ''}" onclick="setPick(${m})">${hLbl(m)}</button>`).join('')}</div>
   <div class="field"><label>Ou digite em minutos</label><input class="inp" id="pkMin" type="number" min="10" max="600" value="${cur}" oninput="pickPreview()"></div>
   <div id="pkPrev"></div>
   <div class="btn-row mt"><button class="btn sec" onclick="closeModal()">Cancelar</button><button class="btn" onclick="beginSession(pendingSession, Math.max(10, +$('#pkMin').value || 240))">Começar</button></div>`);
  pickPreview();
}
function setPick(m) { $('#pkMin').value = m; document.querySelectorAll('.modal .seg button').forEach(b => b.classList.toggle('on', b.textContent === hLbl(m))); pickPreview(); }
function pickPreview() {
  const min = Math.max(10, +$('#pkMin').value || 240); const o = pendingSession; const tot = 54.3;
  const total = o.ids.reduce((t, id) => t + target(QBY[id], min), 0);
  $('#pkPrev').innerHTML = `<div class="stat-row"><div class="stat"><div class="v">${fmtT(min * 60 * 1.0 / tot)}</div><div class="k">peso 1,0</div></div><div class="stat"><div class="v">${fmtT(min * 60 * 1.2 / tot)}</div><div class="k">peso 1,2</div></div><div class="stat"><div class="v">${fmtT(min * 60 * 1.5 / tot)}</div><div class="k">peso 1,5</div></div></div>
   <p class="center" style="margin:0">Duração desta sessão: <b>${fmtDur(total)}</b><br><span class="muted" style="font-size:13px">soma do tempo de cada questão (tempo de prova × peso ÷ soma dos pesos)</span></p>`;
}
function startReview() { const { due, fresh } = dueList(); newSession({ kind: 'revisao', title: 'Revisão do dia', ids: shuffle(due).concat(fresh) }); }
function startPapel() {
  const ids = Q.filter(q => q.aberta?.habilitada && !q.cancelada);
  const pend = ids.filter(q => !DB.cards[q.id]?.hist.length || DB.cards[q.id].due <= Date.now());
  newSession({ kind: 'papel', title: 'Modo papel', paper: true, ids: shuffle(pend.length ? pend : ids).slice(0, 15).map(q => q.id) });
}
function startArea(a) {
  const qs = Q.filter(q => q.area === a && valid(q));
  const w = qs.map(q => ({ q, k: (!DB.cards[q.id]?.hist.length ? 0 : DB.cards[q.id].hist.at(-1).ok ? 2 : 1) + Math.random() }));
  newSession({ kind: 'area', title: a, ids: w.sort((x, y) => x.k - y.k).slice(0, 20).map(x => x.q.id) });
}
function startExamTraining(ex) { newSession({ kind: 'treino', title: 'EUQ ' + EXBY[ex].edicao, ids: Q.filter(q => q.exam === ex && !q.cancelada).sort((a, b) => a.num - b.num).map(q => q.id) }); }
function startSingle(id) { newSession({ kind: 'avulsa', title: 'Questão avulsa', ids: [id] }); }
function startSimulado(ex) {
  let ids = Q.filter(q => q.exam === ex && !q.discursiva).sort((a, b) => a.num - b.num).map(q => q.id);
  if (DB.settings.shuffle) ids = shuffle(ids);
  newSession({ kind: 'simulado', exam: ex, title: 'Simulado EUQ ' + EXBY[ex].edicao, ids, paper: false, explain: DB.settings.simExplain, timed: true });
}
function startMix() {
  const pick = (p, n) => shuffle(Q.filter(q => valid(q) && Math.abs(q.peso - p) < 0.01)).slice(0, n);
  const ids = shuffle([...pick(1.0, 18), ...pick(1.2, 14), ...pick(1.5, 13)]).map(q => q.id);
  newSession({ kind: 'simulado', exam: null, title: 'Simulado misto', ids, paper: false, explain: DB.settings.simExplain, timed: true });
}

/* ---------------- sessão: questão ---------------- */
function curQ() { return QBY[S.ids[S.i]]; }
function elapsed() { return (S.qAcc || 0) + (S.qStart ? (Date.now() - S.qStart) / 1000 : 0); }
function sessUsed() { return S.answers.reduce((a, r) => a + r.sec, 0) + (S.phase !== 'explain' ? elapsed() : 0); }
function sessao() {
  if (!S) S = DB.current;
  if (!S || !S.ids || !S.ids.length) return go('#/');
  if (S.i >= S.ids.length) return finish();
  if (S.phase === 'explain') return explicacao();
  const q = curQ();
  if (!S.qStart) S.qStart = Date.now();
  const usePaper = S.paper && q.aberta?.habilitada && !S.forceMC;
  const pct = Math.round(S.i / S.ids.length * 100);
  const head = `<div class="qtop"><button class="back iconbtn" onclick="quitSession()">✕</button><div class="progress"><i style="width:${pct}%"></i></div><div class="qcount">${S.i + 1}/${S.ids.length}</div></div>
    <div class="chips"><span class="chip p">${AREA[q.area]?.ic || ''} ${esc(q.area)}</span><span class="chip">EUQ ${q.edicao} · Q${q.num}</span><span class="chip">Peso ${fmtN(q.peso, 1)}</span>
    <span class="chip timer" id="tm">⏱ 0:00 / ${fmtT(target(q))}</span><span class="chip timer" id="tmTotal"></span>${q.cancelada ? '<span class="chip warn">Anulada</span>' : ''}</div>`;
  const figs = (q.figs || []).length ? `<div class="figs">${q.figs.map(f => `<img src="${f}" alt="figura" onclick="zoom('${f}')">`).join('')}</div>` : '';
  const stem = `<div class="qcard"><div class="num">QUESTÃO ${q.num}</div><div class="md">${md(usePaper ? (q.aberta.pergunta_aberta || q.enunciado) : q.enunciado)}</div>${figs}
    ${usePaper && q.aberta.pergunta_aberta ? `<details class="mt"><summary class="muted" style="cursor:pointer">Ver enunciado original</summary><div class="md mt">${md(q.enunciado)}</div></details>` : ''}</div>`;
  let body;
  if (q.discursiva) {
    body = `<div class="paper"><h3>📝 Questão discursiva</h3><div class="hint">Resolva no papel. Depois veja a resposta oficial e diga se acertou.</div>${q.aberta?.habilitada ? paperInput(q) : ''}</div>
     <div class="footer-actions"><button class="btn" onclick="selfGrade(null)">Ver resposta oficial</button></div>`;
  } else if (usePaper) {
    body = `<div class="paper"><h3>📝 Resolva no papel</h3><div class="hint">As alternativas estão escondidas. Faça a conta, escreva a <b>resposta final</b> e fotografe só ela (ou digite).</div>${paperInput(q)}</div>
     <div class="footer-actions static"><button class="btn out" onclick="S.forceMC=true;sessao()">Mostrar alternativas</button></div>`;
  } else {
    const sel = S.sel;
    body = `<div class="alts">${Object.entries(q.alternativas).map(([k, v], i) => `<button class="alt ${sel === k ? 'sel' : ''}" onclick="S.sel='${k}';sessao()"><span class="L L${i}">${k}</span><div class="md">${mdi(v)}</div></button>`).join('')}</div>
     <div class="footer-actions"><button class="btn" ${sel ? '' : 'disabled'} onclick="answerMC()">Confirmar resposta</button></div>`;
  }
  setApp(head + stem + body);
  startTick(q);
  if (S.paperState) restorePaper(q);
}
function startTick(q) {
  const upd = () => {
    const e = elapsed(), t = target(q); const el = $('#tm'); if (!el) return clearInterval(tick);
    el.textContent = `⏱ ${fmtT(e)} / ${fmtT(t)}`; el.classList.toggle('late', e > t);
    const tt = $('#tmTotal'); if (tt) { const rem = (S.duration || PROVA_SEG) - sessUsed(); tt.textContent = `⏳ ${rem >= 0 ? fmtT(rem) + ' restantes' : 'tempo esgotado +' + fmtT(-rem)}`; tt.classList.toggle('late', rem < 0); }
  };
  upd(); tick = setInterval(upd, 1000);
}
function stopClock() { if (S.qStart) { S.qAcc = (S.qAcc || 0) + (Date.now() - S.qStart) / 1000; S.qStart = null; } }
function answerMC() {
  const q = curQ(); stopClock();
  pushAnswer({ id: q.id, choice: S.sel, ok: !q.cancelada && S.sel === q.correta, sec: S.qAcc || 0, mode: 'alternativas' });
}
function pushAnswer(r) {
  S.answers.push(r); record(r.id, r); S.last = r;
  S.phase = S.explain || S.kind !== 'simulado' ? 'explain' : 'ask';
  if (S.phase === 'ask') nextQ(); else { DB.current = S; save(); sessao(); }
}
function nextQ() { S.i++; S.phase = 'ask'; S.sel = null; S.qAcc = 0; S.qStart = null; S.forceMC = false; S.paperState = null; S.last = null; DB.current = S; save(); sessao(); }
function quitSession() {
  modal(`<h3>Sair da sessão?</h3><p class="muted">Seu progresso nas questões já respondidas fica salvo.</p>
   <div class="btn-row mt"><button class="btn sec" onclick="closeModal()">Continuar</button><button class="btn" onclick="closeModal();${S.answers.length ? 'finish()' : "DB.current=null;S=null;save();go('#/')"}">${S.answers.length ? 'Encerrar e ver resultado' : 'Sair'}</button></div>`);
}

/* ---------------- modo papel ---------------- */
function paperInput(q) {
  return `<input type="file" id="ph" accept="image/*" capture="environment" hidden onchange="onPhoto(this)">
   <input type="file" id="gal" accept="image/*" hidden onchange="onPhoto(this)">
   <div class="btn-row"><button class="btn sec" onclick="$('#ph').click()">📷 Fotografar</button><button class="btn sec" onclick="$('#gal').click()">🖼️ Galeria</button></div>
   <div id="cropArea"></div>
   <div class="field mt"><label>Sua resposta final${q.aberta?.unidade ? ` <span class="muted">(${esc(q.aberta.unidade)})</span>` : ''}</label>
   <input class="inp" id="ans" placeholder="ex.: -3,06 kJ/mol · 1,3×10^-5 · CH2O" oninput="S.paperState=Object.assign(S.paperState||{}, {txt:this.value});prevAns()" autocomplete="off">
   <div class="readout md" id="prev"></div></div>
   <button class="btn" onclick="checkPaper()">Conferir</button><div id="verdict"></div>`;
}
function prevAns() { const v = $('#ans').value; const el = $('#prev'); if (!el) return; try { el.innerHTML = v ? katex.renderToString('\\mathrm{' + v.replace(/\\/g, '').replace(/[{}]/g, '').replace(/×|\*/g, '\\times ').replace(/ /g, '\\ ') + '}', { throwOnError: false }) : '<span class="muted">pré-visualização</span>'; } catch (e) { el.textContent = v; } }
function restorePaper() { const ps = S.paperState; if (ps.txt != null && $('#ans')) { $('#ans').value = ps.txt; prevAns(); } if (ps.verdict) showVerdict(ps.verdict); }
let photo = null, cropSel = null;
function onPhoto(inp) {
  const f = inp.files && inp.files[0]; if (!f) return;
  const img = new Image(); img.onload = () => {
    const max = 1600, sc = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); photo = c; cropSel = null; drawCrop();
  }; img.src = URL.createObjectURL(f);
}
function drawCrop() {
  const area = $('#cropArea'); if (!area || !photo) return;
  area.innerHTML = `<p class="muted" style="font-size:14px;margin:12px 0 0">Arraste o dedo para marcar <b>só a resposta final</b> (sem marcar = foto inteira).</p>
   <div class="cropwrap" id="cw"><canvas id="cc"></canvas><div class="sel" id="cs" hidden></div></div>
   <div class="btn-row"><button class="btn sec" onclick="rotatePhoto()">↻ Girar</button><button class="btn green" onclick="readPhoto()">🔍 Ler resposta</button></div><div id="ocrMsg"></div>`;
  const cc = $('#cc'); cc.width = photo.width; cc.height = photo.height; cc.getContext('2d').drawImage(photo, 0, 0);
  const cw = $('#cw'), cs = $('#cs'); let st = null;
  const pt = e => { const r = cw.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return { x: Math.max(0, Math.min(r.width, p.clientX - r.left)), y: Math.max(0, Math.min(r.height, p.clientY - r.top)), w: r.width, h: r.height }; };
  const down = e => { st = pt(e); e.preventDefault(); };
  const move = e => { if (!st) return; const p = pt(e); const x = Math.min(st.x, p.x), y = Math.min(st.y, p.y), w = Math.abs(p.x - st.x), h = Math.abs(p.y - st.y);
    Object.assign(cs.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }); cs.hidden = false;
    cropSel = { x: x / p.w, y: y / p.h, w: w / p.w, h: h / p.h }; e.preventDefault(); };
  const up = () => { st = null; if (cropSel && (cropSel.w < 0.03 || cropSel.h < 0.02)) { cropSel = null; cs.hidden = true; } };
  cw.addEventListener('mousedown', down); cw.addEventListener('mousemove', move); window.addEventListener('mouseup', up, { once: false });
  cw.addEventListener('touchstart', down, { passive: false }); cw.addEventListener('touchmove', move, { passive: false }); cw.addEventListener('touchend', up);
}
function rotatePhoto() { const c = document.createElement('canvas'); c.width = photo.height; c.height = photo.width; const k = c.getContext('2d'); k.translate(c.width, 0); k.rotate(Math.PI / 2); k.drawImage(photo, 0, 0); photo = c; cropSel = null; drawCrop(); }
/* ---------- NuExtract 2.0 2B no aparelho (plugin nativo; modelo baixado só quando necessário) ---------- */
const NX = (() => { const C = window.Capacitor; if (!C || !(C.isNativePlatform && C.isNativePlatform())) return null; return (C.Plugins && C.Plugins.NuExtract) || (C.registerPlugin ? C.registerPlugin('NuExtract') : null); })();
let nxState = { baixado: false, baixando: false };
async function nxStatus() { if (!NX) return nxState; try { nxState = await NX.status(); } catch (e) { } return nxState; }
const fmtGB = b => b >= 1e9 ? fmtN(b / 1e9, 1) + ' GB' : Math.round(b / 1e6) + ' MB';
let nxListener = null;
async function nxDownloadUI(el, after) {
  if (!NX) { el.innerHTML = '<p class="muted">O NuExtract roda só no app Android.</p>'; return; }
  await nxStatus();
  if (nxState.baixado) { el.innerHTML = `<div class="verdict ok"><div class="h">NuExtract pronto no aparelho ✓</div><span class="muted">${fmtGB(nxState.bytes)} ocupados</span></div>`; after && after(); return; }
  el.innerHTML = `<div class="spinner"></div><p class="center muted">Consultando o tamanho do modelo…</p>`;
  let info; try { info = await NX.info(); } catch (e) { el.innerHTML = `<div class="verdict erro"><div class="h">Sem conexão</div>O download do modelo precisa de internet (só uma vez). ${esc(e.message || e)}</div>`; return; }
  const draw = (feito, conferindo) => {
    const pct = info.total ? feito / info.total * 100 : 0;
    el.innerHTML = `<div class="paper"><h3>NuExtract 2.0 2B</h3><div class="hint">Modelo de visão que lê a folha no próprio celular, offline depois de baixado. Download único de <b>${fmtGB(info.total)}</b> (modelo ${fmtGB(info.modeloBytes)} + leitor de imagem ${fmtGB(info.mmprojBytes)}). Prefira Wi-Fi; se cair, continua de onde parou.</div>
      ${feito != null ? `<div class="mini-bar" style="height:10px"><i style="width:${pct.toFixed(1)}%"></i></div><p class="muted center" style="font-size:13px">${conferindo ? 'Conferindo o arquivo…' : `${fmtGB(feito)} de ${fmtGB(info.total)} (${pct.toFixed(0)}%)`}</p>
        <button class="btn sec" onclick="NX.cancelar()">Pausar</button>` : `<button class="btn" id="nxGo">⬇️ Baixar modelo (${fmtGB(info.total)})</button>`}</div>`;
    const b = $('#nxGo'); if (b) b.onclick = start;
  };
  const start = async () => {
    draw(nxState.bytes || 0);
    if (nxListener) { try { nxListener.remove(); } catch (e) { } }
    nxListener = await NX.addListener('progresso', ev => draw(ev.feito, ev.conferindo));
    try { await NX.baixar(); await nxStatus(); toast('Modelo baixado ✓'); nxDownloadUI(el, after); }
    catch (e) { el.innerHTML = `<div class="verdict quase"><div class="h">Download interrompido</div>${esc(e.message || e)}</div><button class="btn mt" id="nxRe">Continuar download</button>`; $('#nxRe').onclick = start; }
  };
  if (nxState.baixando) start(); else draw(null);
}
async function nxRead(canvas) {
  // reduz a imagem (menos tokens de visão = mais rápido)
  const max = 640, sc = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const c = document.createElement('canvas'); c.width = Math.round(canvas.width * sc); c.height = Math.round(canvas.height * sc);
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
  const r = await NX.ler({ imagem: c.toDataURL('image/png'), template: '{"resposta_final": "verbatim-string"}' });
  const t = r.texto || ''; const m = /\{[\s\S]*?\}/.exec(t);
  let ans = t.trim(); if (m) { try { ans = JSON.parse(m[0]).resposta_final || ans; } catch (e) { const mm = /"resposta_final"\s*:\s*"([^"]*)/.exec(t); if (mm) ans = mm[1]; } }
  return { latex: String(ans), raw: t, ms: r.ms, engine: 'NuExtract' };
}
function cropCanvas(enhance) {
  const s = cropSel || { x: 0, y: 0, w: 1, h: 1 };
  let c = document.createElement('canvas'); c.width = Math.max(8, Math.round(s.w * photo.width)); c.height = Math.max(8, Math.round(s.h * photo.height));
  c.getContext('2d').drawImage(photo, s.x * photo.width, s.y * photo.height, c.width, c.height, 0, 0, c.width, c.height);
  if (enhance) { OCR.enhance(c); c = OCR.autoTrim(c); }
  return c;
}
async function readPhoto(forceNX) {
  const msg = $('#ocrMsg');
  msg.innerHTML = `<div class="spinner"></div><p class="center muted" id="ocrSt">Lendo…</p>`;
  const st = t => { const e = $('#ocrSt'); if (e) e.textContent = t; };
  try {
    await nxStatus();
    const useNX = NX && nxState.baixado && (forceNX || DB.settings.engine === 'nuextract');
    let r;
    if (useNX) { st('NuExtract lendo no aparelho (pode levar alguns segundos)…'); r = await nxRead(cropCanvas(false)); }
    else {
      if (location.protocol === 'file:') throw new Error('No PC, o leitor precisa do servidor local: abra pelo arquivo "abrir-no-pc" (ele roda python -m http.server). Ou digite a resposta.');
      if (!(await OCR.available())) throw new Error('O modelo de leitura não está nesta versão do app (pasta models/p2t). Digite a resposta.');
      await OCR.loadBrowser(st); st('Reconhecendo…');
      r = await OCR.recognizeCanvas(cropCanvas(true)); r.engine = 'Pix2Text';
      if (OCR.looksGarbled(r.latex)) {
        if (NX && nxState.baixado) { st('Pix2Text não entendeu; tentando com NuExtract…'); r = await nxRead(cropCanvas(false)); }
        else {
          msg.innerHTML = `<div class="verdict quase"><div class="h">Leitura confusa</div>O leitor leve não entendeu a imagem. Marque um retângulo mais justo só em volta da resposta final, ou digite.${NX ? ' Se acontecer sempre, dá para usar o NuExtract (modelo maior, baixado só uma vez):' : ''}</div>${NX ? '<div id="nxOffer" class="mt"></div>' : ''}`;
          if (NX) nxDownloadUI($('#nxOffer'), () => { $('#nxOffer').insertAdjacentHTML('beforeend', '<button class="btn green mt" onclick="readPhoto(true)">🔍 Ler com NuExtract</button>'); });
          return;
        }
      }
    }
    const plain = Check.latexToPlain(r.latex);
    msg.innerHTML = `<p class="muted" style="margin:12px 0 4px;font-size:14px">O leitor (${r.engine}) entendeu:</p><div class="readout md">${(() => { try { return katex.renderToString(r.engine === 'NuExtract' ? '\\mathrm{' + plain.replace(/[\\{}]/g, '').replace(/ /g, '\\ ') + '}' : r.latex, { throwOnError: false, displayMode: true }); } catch (e) { return esc(r.latex); } })()}</div>
      <p class="muted" style="font-size:13px">Confira e corrija no campo abaixo, se precisar.${NX && r.engine === 'Pix2Text' ? ' <a href="javascript:void(0)" onclick="nxOfferAfter()">Leu errado? Tentar com NuExtract</a>' : ''}</p><div id="nxOffer"></div>`;
    $('#ans').value = plain; S.paperState = Object.assign(S.paperState || {}, { txt: plain, latex: r.latex }); prevAns();
  } catch (e) { msg.innerHTML = `<div class="verdict erro"><div class="h">Não consegui ler</div>${esc(e.message || e)}</div>`; }
}
async function nxOfferAfter() { await nxStatus(); if (nxState.baixado) return readPhoto(true); nxDownloadUI($('#nxOffer'), () => { $('#nxOffer').insertAdjacentHTML('beforeend', '<button class="btn green mt" onclick="readPhoto(true)">🔍 Ler com NuExtract</button>'); }); }
function checkPaper() {
  const q = curQ(); const v = $('#ans').value.trim();
  const res = Check.compare(v, q.aberta);
  if (res.status === 'vazio') return toast(res.msg);
  S.paperState = Object.assign(S.paperState || {}, { txt: v, verdict: res }); showVerdict(res);
}
function showVerdict(res) {
  const el = $('#verdict'); if (!el) return;
  const cls = res.status === 'ok' ? 'ok' : res.status === 'quase' ? 'quase' : 'erro';
  el.innerHTML = `<div class="verdict ${cls}"><div class="h">${esc(res.titulo)}</div><div>${esc(res.msg)}</div>
    <div class="disclaimer">⚠️ O sistema pode cometer erros. Se você chegou na resposta correta, desconsidere o falso positivo — quem decide é você:</div>
    <div class="btn-row mt"><button class="btn ${res.status === 'ok' ? 'green' : 'sec'}" onclick="selfGrade(true)">✔ Eu acertei</button><button class="btn ${res.status !== 'ok' ? 'red' : 'sec'}" onclick="selfGrade(false)">✘ Eu errei</button></div></div>`;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function selfGrade(ok) {
  const q = curQ(); stopClock();
  if (ok === null) { S.pendingSelf = true; S.phase = 'explain'; S.last = { id: q.id, ok: null, sec: S.qAcc || 0, mode: 'discursiva' }; return sessao(); }
  pushAnswer({ id: q.id, ok: !!ok && !q.cancelada, sec: S.qAcc || 0, mode: 'papel', paper: S.paperState ? { txt: S.paperState.txt, auto: S.paperState.verdict?.status } : null });
}

/* ---------------- explicação ---------------- */
function explicacaoHTML(q, r, opts = {}) {
  const ex = q.explicacao || {};
  const ok = r && r.ok;
  let banner;
  if (q.cancelada) banner = `<div class="result-banner na"><div class="emo">⚪</div><div><div class="h">Questão anulada</div><div class="s">${esc(q.motivo_cancelamento || 'Não conta na nota.')}</div></div></div>`;
  else if (!r || r.ok == null) banner = `<div class="result-banner na"><div class="emo">📖</div><div><div class="h">Resolução</div><div class="s">Compare com o que você fez</div></div></div>`;
  else banner = `<div class="result-banner ${ok ? 'ok' : 'no'}"><div class="emo">${ok ? '🎉' : '💡'}</div><div><div class="h">${ok ? 'Você acertou!' : 'Não foi dessa vez'}</div><div class="s">${q.discursiva ? '' : `Resposta correta: <b>${(q.correta || '').toUpperCase()}</b>`}${r.choice && !ok ? ` · você marcou ${r.choice.toUpperCase()}` : ''}${r.mode === 'papel' ? ' · resolvido no papel' : ''}</div></div></div>`;
  const t = target(q);
  const stats = r && r.sec != null ? `<div class="stat-row"><div class="stat"><div class="v" style="color:${r.sec > t ? 'var(--orange)' : 'var(--green)'}">${fmtT(r.sec)}</div><div class="k">seu tempo</div></div><div class="stat"><div class="v">${fmtT(t)}</div><div class="k">meta (peso)</div></div><div class="stat"><div class="v">${ok ? '+' + fmtN(q.peso, 1) : '0'}</div><div class="k">pontos</div></div></div>` : '';
  const alts = !q.discursiva && q.alternativas ? `<div class="alts" style="margin-bottom:14px">${Object.entries(q.alternativas).map(([k, v], i) => {
    const cls = k === q.correta ? 'right' : r && r.choice === k ? 'wrong' : '';
    return `<button class="alt ${cls}" disabled><span class="L L${i}">${k}</span><div class="md">${mdi(v)}</div></button>`; }).join('')}</div>` : '';
  const sec = (ic, c, title, html, open) => html ? `<details class="xsec" ${open ? 'open' : ''}><summary><span class="ic ${c}">${ic}</span>${title}</summary><div class="body md">${html}</div></details>` : '';
  const why = ex.por_que_nao ? Object.entries(ex.por_que_nao).map(([k, v]) => `<div class="why"><b>${k})</b> ${md(v)}</div>`).join('') : '';
  const paperInfo = r && r.paper && r.paper.txt ? `<div class="note" style="background:var(--surface);border-color:var(--line);color:var(--soft)">Sua resposta no papel: <b>${esc(r.paper.txt)}</b> · gabarito: <b>${esc(q.aberta?.texto_esperado || '')}</b></div>` : '';
  return `${banner}${stats}${paperInfo}
   ${q.obs_revisor ? `<div class="note">📌 ${md(q.obs_revisor)}</div>` : ''}
   ${opts.showStem ? `<div class="qcard"><div class="num">EUQ ${q.edicao} · QUESTÃO ${q.num}</div><div class="md">${md(q.enunciado)}</div>${(q.figs || []).length ? `<div class="figs">${q.figs.map(f => `<img src="${f}" onclick="zoom('${f}')">`).join('')}</div>` : ''}</div>` : ''}
   ${alts}
   ${sec('💡', 'bg-purple', 'Ideia-chave', md(ex.resumo), true)}
   ${q.discursiva ? sec('📄', 'bg-yellow', 'Resposta oficial', md(q.resposta_oficial), true) : ''}
   ${sec('🧮', 'bg-blue', 'Resolução passo a passo', md(ex.passos), true)}
   ${sec('📘', 'bg-green', 'Fundamentação teórica', md(ex.teoria), true)}
   ${sec('🚫', 'bg-red', 'Por que não as outras', why, false)}
   ${sec('🎯', 'bg-orange', 'Dicas de prova', md(ex.dicas), false)}`;
}
function explicacao() {
  const q = curQ(); const r = S.last;
  const c = card(q.id);
  const srs = !q.cancelada ? `<p class="muted center" style="margin:6px 0 8px;font-size:14px">Quando quer rever esta questão?</p><div class="srs">
    ${[['a', 'De novo'], ['h', 'Difícil'], ['g', 'Bom'], ['e', 'Fácil']].map(([k, l], g) => `<button class="${k}" onclick="gradeNext(${g})">${l}<small>${ivlLabel(previewIvl(c, g))}</small></button>`).join('')}</div>` : `<button class="btn" onclick="nextQ()">Próxima</button>`;
  const self = S.pendingSelf ? `<div class="paper mt"><h3>Você acertou?</h3><div class="hint">Compare sua resolução com a resposta oficial.</div><div class="btn-row"><button class="btn green" onclick="discSelf(true)">✔ Acertei</button><button class="btn red" onclick="discSelf(false)">✘ Errei</button></div></div>` : '';
  setApp(`<div class="qtop"><button class="back iconbtn" onclick="quitSession()">✕</button><div class="progress"><i style="width:${Math.round((S.i + 1) / S.ids.length * 100)}%"></i></div><div class="qcount">${S.i + 1}/${S.ids.length}</div></div>
   ${explicacaoHTML(q, r, { showStem: true })}${self}
   ${S.pendingSelf ? '' : `<div class="footer-actions">${srs}</div>`}`);
}
function discSelf(ok) { const r = S.last; S.pendingSelf = false; r.ok = ok; r.mode = 'discursiva'; S.answers.push(r); record(r.id, r); DB.current = S; save(); explicacao(); }
function gradeNext(g) { grade(curQ().id, g); nextQ(); }

/* ---------------- resultado ---------------- */
function finish() {
  stopClock && S && S.qStart && stopClock();
  const ans = S.answers.filter(a => a.ok != null);
  const p = pace(ans, S.provaMin);
  const res = { sid: S.sid, provaMin: S.provaMin || 240, duration: S.duration || null, kind: S.kind, title: S.title, exam: S.exam || null, date: Date.now(), n: ans.length, total: S.ids.length,
    acertos: ans.filter(a => a.ok).length, nota: notaDe(ans) ?? 0, answers: ans.map(a => ({ id: a.id, ok: a.ok, sec: Math.round(a.sec), choice: a.choice ?? null, mode: a.mode })),
    pace: { used: p.used, allot: p.allot, ratio: p.ratio, status: p.status } };
  if (ans.length) { DB.sessions.push(res); if (DB.sessions.length > 200) DB.sessions.shift(); }
  DB.current = null; S = null; save();
  go(ans.length ? '#/resultado/' + res.sid : '#/');
}
function ring(v, max = 10, color = 'var(--primary)') {
  const R = 74, C = 2 * Math.PI * R, f = Math.max(0, Math.min(1, v / max));
  return `<svg width="170" height="170"><circle cx="85" cy="85" r="${R}" stroke="var(--surface2)" stroke-width="14" fill="none"/><circle cx="85" cy="85" r="${R}" stroke="${color}" stroke-width="14" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - f)}"/></svg>`;
}
function areaBars(answers) {
  const by = {}; for (const a of answers) { const q = QBY[a.id]; if (!q || !valid(q)) continue; const b = by[q.area] = by[q.area] || { ok: 0, tot: 0 }; b.tot += q.peso; if (a.ok) b.ok += q.peso; }
  const rows = AREAS.filter(a => by[a.k]).map(a => { const v = by[a.k].ok / by[a.k].tot * 10; const col = v >= 7 ? 'var(--green)' : v >= 5 ? 'var(--orange)' : 'var(--red)';
    return `<div class="b"><span>${a.ic} ${a.k}</span><div class="track"><i style="width:${v * 10}%;background:${col}"></i></div><b class="n" style="text-align:right">${fmtN(v, 1)}</b></div>`; }).join('');
  return rows ? `<div class="bars">${rows}</div>` : '<p class="muted">—</p>';
}
function resultado(sid) {
  const r = DB.sessions.find(s => s.sid === sid); if (!r) return go('#/');
  const p = pace(r.answers, r.provaMin || 240);
  const col = r.nota >= 7 ? 'var(--green)' : r.nota >= 5 ? 'var(--orange)' : 'var(--red)';
  const pts = r.answers.reduce((a, x) => a + (x.ok && valid(QBY[x.id] || {}) ? QBY[x.id].peso : 0), 0);
  const ptsTot = r.answers.reduce((a, x) => a + (valid(QBY[x.id] || {}) ? QBY[x.id].peso : 0), 0);
  setApp(`<div class="topbar"><button class="back" onclick="go('#/')">←</button><h1>Resultado</h1></div>
   <p class="center muted" style="margin:-6px 0 0">${esc(r.title)} · tempo de prova ${fmtDur((r.provaMin || 240) * 60)}</p>
   <div class="ring">${ring(r.nota, 10, col)}<div class="c"><div><b>${fmtN(r.nota)}</b><br><span>nota estimada EUQ</span></div></div></div>
   <div class="stat-row"><div class="stat"><div class="v">${r.acertos}/${r.n}</div><div class="k">acertos</div></div><div class="stat"><div class="v">${fmtN(pts, 1)}/${fmtN(ptsTot, 1)}</div><div class="k">pontos (pesos)</div></div><div class="stat"><div class="v">${fmtT(p.used)}</div><div class="k">tempo</div></div></div>
   ${r.n < r.total ? `<p class="muted center" style="font-size:13px">Sessão encerrada com ${r.n} de ${r.total} questões. Na prova, questões em branco contam zero: a nota da prova inteira seria ${fmtN(10 * pts / Math.max(ptsTot, (r.exam ? EXBY[r.exam].pesoTotal : ptsTot)))}.</p>` : ''}
   ${paceHTML(p, r.answers.length)}
   <div class="section-h"><h2>Por área</h2></div>${areaBars(r.answers)}
   <div class="section-h"><h2>Questões</h2></div>
   <div class="list">${r.answers.map((a, i) => { const q = QBY[a.id]; if (!q) return ''; return `<button class="row-card" onclick="go('#/q/${encodeURIComponent(q.id)}/${r.sid}')"><div class="ic ${a.ok ? 'bg-green' : 'bg-red'}">${a.ok ? '✓' : '✗'}</div><div class="main"><div class="t">EUQ ${q.edicao} · Q${q.num}</div><div class="s">${esc(q.topico || q.area)} · ${fmtT(a.sec)} (meta ${fmtT(target(q, r.provaMin || 240))})</div></div><div class="end">›</div></button>`; }).join('')}</div>
   <div class="footer-actions static"><button class="btn" onclick="go('#/')">Voltar ao início</button></div>`);
}
function verQuestao(id, sid) {
  const q = QBY[id]; if (!q) return go('#/');
  const s = DB.sessions.find(x => x.sid === sid); const a = s ? s.answers.find(x => x.id === id) : (DB.cards[id]?.hist.at(-1) || null);
  setApp(`<div class="topbar"><button class="back" onclick="history.back()">←</button><h1>EUQ ${q.edicao} · Q${q.num}</h1></div>${explicacaoHTML(q, a, { showStem: true })}
   <div class="footer-actions static"><button class="btn sec" onclick="startSingle('${q.id}')">Refazer esta questão</button></div>`);
}

/* ---------------- desempenho ---------------- */
function stats() {
  const g = notaGeral(); const answered = Q.filter(q => DB.cards[q.id]?.hist.length);
  const last = answered.map(q => ({ id: q.id, ok: DB.cards[q.id].hist.at(-1).ok, sec: DB.cards[q.id].hist.at(-1).sec }));
  const p = pace(last);
  const sims = DB.sessions.filter(s => s.kind === 'simulado').slice(-8).reverse();
  const col = g.nota >= 7 ? 'var(--green)' : g.nota >= 5 ? 'var(--orange)' : 'var(--red)';
  setApp(`<div class="topbar"><h1>Desempenho</h1><span class="chip">🔥 ${DB.streak.n || 0} dia(s)</span></div>
   <div class="ring">${ring(g.nota || 0, 10, col)}<div class="c"><div><b>${g.nota == null ? '—' : fmtN(g.nota)}</b><br><span>nota estimada</span></div></div></div>
   <p class="center muted" style="font-size:14px;margin-top:0">${answered.length} de ${Q.length} questões respondidas · regra EUQ (pesos 1,0 / 1,2 / 1,5; anuladas fora)</p>
   <div class="section-h"><h2>Por área</h2></div>${areaBars(last)}
   <div class="section-h"><h2>Ritmo geral</h2></div>${last.length ? paceHTML(p, last.length) : '<p class="muted">Responda questões para medir seu ritmo.</p>'}
   <div class="section-h"><h2>Simulados</h2></div>
   <div class="list">${sims.length ? sims.map(s => `<button class="row-card" onclick="go('#/resultado/${s.sid}')"><div class="ic ${s.nota >= 7 ? 'bg-green' : s.nota >= 5 ? 'bg-orange' : 'bg-red'}">${fmtN(s.nota, 1)}</div><div class="main"><div class="t">${esc(s.title)}</div><div class="s">${new Date(s.date).toLocaleDateString('pt-BR')} · ${s.acertos}/${s.n} · ${fmtT(s.pace.used)} · ${({ adiantado: 'adiantado', prazo: 'no prazo', atrasado: 'atrasado' })[s.pace.status]}</div></div><div class="end">›</div></button>`).join('') : '<p class="muted">Nenhum simulado ainda.</p>'}</div>
   <div class="section-h"><h2>Por edição</h2></div><div class="list">${EXAMS.slice().reverse().map(examRow).join('')}</div>${nav('stats')}`);
}

/* ---------------- ajustes ---------------- */
function ajustes() {
  const st = DB.settings;
  setApp(`<div class="topbar"><h1>Ajustes</h1></div>
   <div class="field"><label>Questões novas por dia</label><input class="inp" type="number" min="0" max="200" value="${st.newPerDay}" onchange="DB.settings.newPerDay=+this.value;save()"></div>
   <label class="toggle"><span><b>Modo papel nas questões de cálculo</b><br><span class="muted" style="font-size:13px">Esconde as alternativas quando dá para responder com um valor</span></span><input type="checkbox" ${st.paperDefault ? 'checked' : ''} onchange="DB.settings.paperDefault=this.checked;save()"></label>
   <div class="section-h"><h2>Leitura da resposta no papel</h2></div>
   <div class="seg"><button class="${st.engine !== 'nuextract' ? 'on' : ''}" onclick="DB.settings.engine='p2t';save();ajustes()">Pix2Text (leve)</button><button class="${st.engine === 'nuextract' ? 'on' : ''}" onclick="DB.settings.engine='nuextract';save();ajustes()">NuExtract 2.0 2B</button></div>
   <p class="muted" style="font-size:14px">${st.engine === 'nuextract' ? 'NuExtract lê a foto com um modelo de visão no próprio celular (offline depois de baixado). Mais robusto com letra difícil, porém mais lento.' : 'Pix2Text (~35 MB) já vem no app e roda offline. Se ele não entender uma foto, o app oferece o NuExtract, que só é baixado se você quiser.'}</p>
   <div id="nxBox" class="mt"></div>
   <button class="btn sec mt" onclick="testOCR()">Testar o Pix2Text</button><div id="ocrTest" class="mt"></div>
   <div class="section-h"><h2>Progresso</h2></div>
   <div class="btn-row"><button class="btn sec" onclick="exportDB()">⬇️ Exportar</button><button class="btn sec" onclick="$('#imp').click()">⬆️ Importar</button></div>
   <input type="file" id="imp" accept="application/json" hidden onchange="importDB(this)">
   <button class="btn out mt" onclick="resetDB()">Apagar todo o progresso</button>
   <p class="muted center mt" style="font-size:13px">${Q.length} questões · ${EXAMS.length} edições (2022/1–2026/2) · funciona offline</p>${nav('ajustes')}`);
  if (NX && st.engine === 'nuextract') nxDownloadUI($('#nxBox')); else if (NX) nxStatus().then(s => { if (s.baixado && $('#nxBox')) $('#nxBox').innerHTML = `<p class="muted" style="font-size:13px">NuExtract baixado (${fmtGB(s.bytes)}). <a href="javascript:void(0)" onclick="NX.apagar().then(()=>{toast('Modelo apagado');ajustes()})">Apagar para liberar espaço</a></p>`; });
}
async function testOCR() {
  const el = $('#ocrTest'); el.innerHTML = '<div class="spinner"></div>';
  try {
    if (!(await OCR.available())) throw new Error('Modelo não incluído nesta versão.');
    const t0 = performance.now(); await OCR.loadBrowser(t => el.innerHTML = `<p class="muted">${t}</p>`);
    const c = document.createElement('canvas'); c.width = 320; c.height = 80; const k = c.getContext('2d'); k.fillStyle = '#fff'; k.fillRect(0, 0, 320, 80); k.fillStyle = '#000'; k.font = '44px serif'; k.fillText('-3,06', 40, 58);
    const r = await OCR.recognizeCanvas(c);
    el.innerHTML = `<div class="verdict ok"><div class="h">Leitor pronto ✓</div>Teste com "-3,06" digitado: leu <b>${esc(r.latex)}</b> em ${fmtN((performance.now() - t0) / 1000, 1)} s.</div>`;
  } catch (e) { el.innerHTML = `<div class="verdict erro"><div class="h">Falhou</div>${esc(e.message || e)}</div>`; }
}
function exportDB() {
  const blob = new Blob([JSON.stringify(DB)], { type: 'application/json' }); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `euq-progresso-${today()}.json`; a.click();
}
function importDB(inp) { const f = inp.files[0]; if (!f) return; f.text().then(t => { try { const d = JSON.parse(t); if (!d.cards) throw 0; localStorage.setItem(KEY, t); DB = loadDB(); toast('Progresso importado'); render(); } catch (e) { toast('Arquivo inválido'); } }); }
function resetDB() { modal(`<h3>Apagar todo o progresso?</h3><p class="muted">Isso não pode ser desfeito. Exporte antes se quiser guardar.</p><div class="btn-row mt"><button class="btn sec" onclick="closeModal()">Cancelar</button><button class="btn red" onclick="localStorage.removeItem(KEY);DB=loadDB();closeModal();go('#/')">Apagar</button></div>`); }

/* ---------------- modal / zoom ---------------- */
function modal(html) { $('#modal-root').innerHTML = `<div class="modal" onclick="if(event.target===this)closeModal()"><div class="sheet">${html}</div></div>`; }
function closeModal() { $('#modal-root').innerHTML = ''; }
function zoom(src) { $('#modal-root').innerHTML = `<div class="modal img" onclick="closeModal()"><img src="${src}"></div>`; }

// salva o relógio ao sair do app (Android pausa a WebView)
document.addEventListener('visibilitychange', () => { if (document.hidden && S && S.qStart) { stopClock(); DB.current = S; save(); } else if (!document.hidden && S && location.hash === '#/sessao' && S.phase !== 'explain') { S.qStart = Date.now(); } });
if (DB.current) S = DB.current;
render();
