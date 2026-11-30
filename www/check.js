/* Comparação da resposta escrita (digitada ou lida do papel) com o gabarito.
   Funciona no navegador (window.Check) e no Node (module.exports). */
(function (root) {
  const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };

  // LaTeX/OCR -> texto simples
  function latexToPlain(s) {
    if (!s) return '';
    let t = String(s);
    t = t.replace(/(\d\s*[.,])\s*[oO](?=\s|$|[^a-zA-Z])/g, '$10');       // "2, o" -> "2,0"
    t = t.replace(/([x×X]|\\times|\\cdot)\s*-\s*(10\s*\^)/g, '$1 $2');        // "x -10^-5" -> "x 10^-5
    t = t.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, m => '^' + m.split('').map(c => SUP[c]).join(''));
    t = t.replace(/\\(?:mathrm|text|mathbf|operatorname|mathit|rm|ce)\s*\{([^{}]*)\}/g, '$1');
    t = t.replace(/\\(?:left|right|displaystyle|,|;|:|!|quad|qquad)/g, ' ');
    t = t.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
    t = t.replace(/\\(?:times|cdot|ast)/g, '×').replace(/[·∙⋅*]/g, '×');
    t = t.replace(/\\(?:approx|simeq|sim)/g, '≈').replace(/\\(?:Delta)/g, 'Δ').replace(/\\(?:degree|circ)/g, '°');
    t = t.replace(/\\(?:mu)/g, 'µ').replace(/\\(?:lambda)/g, 'λ');
    t = t.replace(/\\[a-zA-Z]+/g, ' ');
    t = t.replace(/[{}]/g, '').replace(/~/g, ' ');
    t = t.replace(/−|−|–|—/g, '-');
    return t.replace(/\s+/g, ' ').trim();
  }

  // extrai números (aceita vírgula decimal, notação científica 3,2x10^-5, 3.2e-5, 3,2 × 10-5)
  function parseNumbers(s) {
    const t = latexToPlain(s).replace(/(\d)\s+(?=\d{3}\b)/g, '$1'); // "96 485" -> "96485"
    const re = /([+-]?)\s*(\d+(?:[.,]\d+)?|[.,]\d+)(?:\s*(?:[x×X]|\*)\s*10\s*\^?\s*\(?\s*([+-]?\s*\d+)\s*\)?|[eE]([+-]?\d+)(?![a-zA-Z]))?/g;
    const out = []; let m;
    while ((m = re.exec(t))) {
      // ignora o "10" que é base de potência isolada já capturada
      let mant = parseFloat(m[2].replace(',', '.'));
      let exp = m[3] != null ? parseInt(m[3].replace(/\s/g, ''), 10) : (m[4] != null ? parseInt(m[4], 10) : 0);
      let v = mant * Math.pow(10, exp);
      if (m[1] === '-') v = -v;
      out.push(v);
    }
    // "10^-5" sozinho
    if (!out.length) {
      const p = /10\s*\^\s*\(?([+-]?\d+)/.exec(t);
      if (p) out.push(Math.pow(10, parseInt(p[1], 10)));
    }
    return out;
  }

  function fmtNum(v) {
    if (v == null || !isFinite(v)) return String(v);
    const a = Math.abs(v);
    if (a !== 0 && (a < 1e-3 || a >= 1e5)) {
      const e = Math.floor(Math.log10(a)); const m = v / Math.pow(10, e);
      return `${m.toFixed(2).replace('.', ',')} × 10^${e}`;
    }
    return (+v.toPrecision(4)).toString().replace('.', ',');
  }

  function norm(s) {
    return latexToPlain(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[_^]/g, '').replace(/[()\[\],.;:!?"'`]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  function sim(a, b) { const L = Math.max(a.length, b.length); return L ? 1 - lev(a, b) / L : 1; }

  function closeNum(x, y, tr, ta) {
    const d = Math.abs(x - y);
    if (ta != null && d <= ta) return true;
    return d <= tr * Math.max(Math.abs(y), 1e-300);
  }

  /* Retorna {status:'ok'|'quase'|'erro'|'vazio', titulo, msg, lido, esperado} */
  function compare(answer, ab) {
    const tr = ab.tolerancia_rel ?? 0.02, ta = ab.tolerancia_abs;
    const plain = latexToPlain(answer);
    const esperadoTxt = ab.texto_esperado || (ab.valor != null ? `${fmtNum(ab.valor)} ${ab.unidade || ''}`.trim() : '');
    if (!plain) return { status: 'vazio', titulo: 'Nenhuma resposta lida', msg: 'Digite ou fotografe sua resposta final.', esperado: esperadoTxt };
    const base = { lido: plain, esperado: esperadoTxt };

    if (ab.tipo === 'numero' || (ab.valores && ab.valores.length)) {
      const nums = parseNumbers(answer);
      const target = ab.valores && ab.valores.length ? ab.valores : [ab.valor];
      if (!nums.length) return { ...base, status: 'erro', titulo: 'Não encontrei um número', msg: `Não consegui ler um valor numérico na sua resposta. A resposta correta seria ${esperadoTxt}.` };
      // compara em ordem; se tiver mais números lidos, procura a melhor janela
      let best = null;
      for (let s = 0; s + target.length <= Math.max(nums.length, target.length); s++) {
        const got = nums.slice(s, s + target.length);
        if (got.length < target.length) break;
        const res = target.map((y, i) => classify(got[i], y, tr, ta));
        const score = res.reduce((a, r) => a + ({ ok: 3, quase: 2, sinal: 1, ordem: 1, erro: 0 })[r], 0);
        if (!best || score > best.score) best = { score, res, got };
      }
      if (!best) best = { res: target.map(() => 'erro'), got: nums };
      const r = best.res;
      const lido = best.got.map(fmtNum).join('; ');
      if (r.every(x => x === 'ok')) return { ...base, lido, status: 'ok', titulo: 'Confere! 🎉', msg: `Sua resposta (${lido}) bate com o gabarito (${esperadoTxt}).` };
      if (r.includes('sinal')) return { ...base, lido, status: 'quase', titulo: 'Quase lá!', msg: `O valor absoluto está certo, mas o sinal não. A resposta correta seria ${esperadoTxt}.` };
      if (r.includes('ordem')) return { ...base, lido, status: 'quase', titulo: 'Quase lá!', msg: `Os algarismos batem, mas a ordem de grandeza não — confira potências de 10 e unidades (ex.: J × kJ, mL × L). A resposta correta seria ${esperadoTxt}.` };
      if (r.every(x => x === 'ok' || x === 'quase')) {
        const pct = target.map((y, i) => Math.abs(best.got[i] - y) / Math.abs(y || 1) * 100);
        return { ...base, lido, status: 'quase', titulo: 'Quase lá!', msg: `Você chegou perto (diferença de ~${Math.max(...pct).toFixed(1).replace('.', ',')}%, pode ser arredondamento). A resposta correta seria ${esperadoTxt}.` };
      }
      return { ...base, lido, status: 'erro', titulo: 'Não confere', msg: `Você chegou em ${lido}. A resposta correta seria ${esperadoTxt}.` };
    }

    // texto / expressão
    const a = norm(answer), b = norm(ab.texto_esperado || '');
    const ac = a.replace(/\s/g, ''), bc = b.replace(/\s/g, '');
    const alts = (ab.aceitas || []).map(norm).map(x => x.replace(/\s/g, ''));
    if (ac === bc || alts.includes(ac) || (bc.length > 3 && ac.includes(bc))) return { ...base, status: 'ok', titulo: 'Confere! 🎉', msg: `Sua resposta bate com o gabarito: ${esperadoTxt}.` };
    const s = sim(ac, bc);
    if (s >= 0.6) return { ...base, status: 'quase', titulo: 'Quase lá!', msg: `Está parecido, mas não idêntico. A resposta correta seria ${esperadoTxt}.` };
    return { ...base, status: 'erro', titulo: 'Não confere', msg: `A resposta correta seria ${esperadoTxt}.` };
  }

  function classify(x, y, tr, ta) {
    if (closeNum(x, y, tr, ta)) return 'ok';
    if (closeNum(-x, y, tr, ta) && y !== 0) return 'sinal';
    if (closeNum(x, y, tr * 3, ta != null ? ta * 3 : null)) return 'quase';
    if (x !== 0 && y !== 0) {
      const r = Math.log10(Math.abs(x / y));
      if (Math.abs(r - Math.round(r)) < 0.01 && Math.round(r) !== 0) return 'ordem';
    }
    return 'erro';
  }

  const api = { compare, parseNumbers, latexToPlain, fmtNum, norm };
  if (typeof module !== 'undefined') module.exports = api; else root.Check = api;
})(typeof window !== 'undefined' ? window : globalThis);
