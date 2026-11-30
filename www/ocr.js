/* Leitura offline de resposta manuscrita com Pix2Text-MFR (TrOCR: encoder ViT + decoder) via ONNX Runtime.
   O núcleo é independente do navegador para poder ser testado no Node (CI). */
(function (root) {
  const OCR = {
    base: 'models/p2t/', ready: false, _loading: null, error: null,
    cfg: null, pre: null, gen: null, enc: null, dec: null, inv: null, special: new Set(), byteLevel: false, startId: 2, eosId: 2,
  };

  function bytesToUnicode() {
    const bs = [];
    for (let i = 33; i <= 126; i++) bs.push(i);
    for (let i = 161; i <= 172; i++) bs.push(i);
    for (let i = 174; i <= 255; i++) bs.push(i);
    const cs = bs.slice(); let n = 0;
    for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n); n++; }
    const m = {}; bs.forEach((b, i) => { m[String.fromCharCode(cs[i])] = b; }); return m;
  }

  /* env: {ort, loadJson(name) -> obj, modelPath(name) -> string|ArrayBuffer} */
  OCR.load = function (env, onProgress) {
    if (OCR.ready) return Promise.resolve(OCR);
    if (OCR._loading) return OCR._loading;
    OCR._loading = (async () => {
      const ort = env.ort;
      onProgress && onProgress('Lendo configuração…');
      OCR.cfg = await env.loadJson('config.json');
      OCR.pre = await env.loadJson('preprocessor_config.json');
      try { OCR.gen = await env.loadJson('generation_config.json'); } catch (e) { OCR.gen = {}; }
      const tok = await env.loadJson('tokenizer.json');
      const vocab = (tok.model && tok.model.vocab) || {};
      OCR.inv = [];
      if (Array.isArray(vocab)) vocab.forEach((v, i) => { OCR.inv[i] = Array.isArray(v) ? v[0] : v; });
      else for (const k in vocab) OCR.inv[vocab[k]] = k;
      (tok.added_tokens || []).forEach(t => { OCR.inv[t.id] = t.content; if (t.special) OCR.special.add(t.id); });
      const dtype = tok.decoder && (tok.decoder.type || '');
      OCR.byteLevel = /ByteLevel/i.test(JSON.stringify(tok.decoder || {})) || /ByteLevel/i.test(JSON.stringify(tok.pre_tokenizer || {}));
      OCR._b2u = OCR.byteLevel ? bytesToUnicode() : null;
      OCR._metaspace = /Metaspace/i.test(dtype) || /Metaspace/i.test(JSON.stringify(tok.decoder || {}));
      const c = OCR.cfg, g = OCR.gen;
      OCR.startId = g.decoder_start_token_id ?? c.decoder_start_token_id ?? (c.decoder && c.decoder.decoder_start_token_id) ?? 2;
      OCR.eosId = g.eos_token_id ?? c.eos_token_id ?? (c.decoder && c.decoder.eos_token_id) ?? 2;
      OCR.padId = g.pad_token_id ?? c.pad_token_id ?? 1;
      OCR.maxLen = Math.min(g.max_length || 256, 200);
      onProgress && onProgress('Carregando encoder…');
      const opts = { executionProviders: env.providers || ['wasm'], graphOptimizationLevel: 'all' };
      OCR.enc = await ort.InferenceSession.create(await env.modelPath('encoder_model.onnx'), opts);
      onProgress && onProgress('Carregando decoder…');
      OCR.dec = await ort.InferenceSession.create(await env.modelPath('decoder_model.onnx'), opts);
      OCR.ort = ort; OCR.ready = true;
      return OCR;
    })().catch(e => { OCR._loading = null; OCR.error = e; throw e; });
    return OCR._loading;
  };

  /* rgba: Uint8ClampedArray (w*h*4). Retorna Float32Array [3,H,W] normalizado. */
  OCR.preprocess = function (rgba, w, h) {
    const p = OCR.pre || {};
    let H = 384, W = 384;
    if (p.size) { if (typeof p.size === 'number') H = W = p.size; else { H = p.size.height || p.size.shortest_edge || H; W = p.size.width || p.size.shortest_edge || W; } }
    const mean = p.image_mean || [0.5, 0.5, 0.5], std = p.image_std || [0.5, 0.5, 0.5];
    const rs = p.rescale_factor || 1 / 255;
    const out = new Float32Array(3 * H * W);
    // reamostragem bilinear direta (como ViTImageProcessor resize)
    const sx = w / W, sy = h / H;
    for (let y = 0; y < H; y++) {
      const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5)); const y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), dy = fy - y0;
      for (let x = 0; x < W; x++) {
        const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5)); const x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), dx = fx - x0;
        for (let ch = 0; ch < 3; ch++) {
          const a = rgba[(y0 * w + x0) * 4 + ch], b = rgba[(y0 * w + x1) * 4 + ch], c = rgba[(y1 * w + x0) * 4 + ch], d = rgba[(y1 * w + x1) * 4 + ch];
          const v = (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
          out[ch * H * W + y * W + x] = (v * rs - mean[ch]) / std[ch];
        }
      }
    }
    return { data: out, H, W };
  };

  OCR.decodeTokens = function (ids) {
    const toks = ids.filter(i => !OCR.special.has(i) && i !== OCR.startId && i !== OCR.eosId && i !== OCR.padId).map(i => OCR.inv[i] || '');
    let s = toks.join('');
    if (OCR.byteLevel) {
      const bytes = []; for (const ch of s) { const b = OCR._b2u[ch]; if (b != null) bytes.push(b); }
      s = new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    } else if (OCR._metaspace) s = s.replace(/▁/g, ' ');
    return s.trim();
  };

  // limpa o LaTeX "espaçado" do modelo: "- 3 . 0 6" -> "-3.06"
  OCR.clean = function (latex) {
    let s = latex.replace(/\s+/g, ' ');
    for (let i = 0; i < 3; i++) s = s.replace(/([0-9.,^_{}()\-+=]) (?=[0-9.,^_{}()\-+=])/g, '$1');
    return s.trim();
  };

  OCR.recognizeRGBA = async function (rgba, w, h) {
    const ort = OCR.ort;
    const { data, H, W } = OCR.preprocess(rgba, w, h);
    const encIn = {}; encIn[OCR.enc.inputNames[0]] = new ort.Tensor('float32', data, [1, 3, H, W]);
    const encOut = await OCR.enc.run(encIn);
    const hidden = encOut[OCR.enc.outputNames[0]];
    const seqLen = hidden.dims[1];
    const ids = [OCR.startId];
    for (let step = 0; step < OCR.maxLen; step++) {
      const feeds = {};
      for (const name of OCR.dec.inputNames) {
        if (/input_ids/.test(name)) feeds[name] = new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]);
        else if (/encoder_hidden_states/.test(name)) feeds[name] = hidden;
        else if (/encoder_attention_mask/.test(name)) feeds[name] = new ort.Tensor('int64', new BigInt64Array(seqLen).fill(1n), [1, seqLen]);
        else if (/attention_mask/.test(name)) feeds[name] = new ort.Tensor('int64', new BigInt64Array(ids.length).fill(1n), [1, ids.length]);
        else if (/use_cache_branch/.test(name)) feeds[name] = new ort.Tensor('bool', [false], [1]);
      }
      const out = await OCR.dec.run(feeds);
      const logits = out.logits || out[OCR.dec.outputNames[0]];
      const V = logits.dims[2], off = (ids.length - 1) * V, L = logits.data;
      let best = 0, bv = -Infinity;
      for (let v = 0; v < V; v++) { const x = L[off + v]; if (x > bv) { bv = x; best = v; } }
      if (best === OCR.eosId) break;
      ids.push(best);
      // corta repetições degeneradas
      if (ids.length > 24 && ids.slice(-8).every(t => t === best)) break;
    }
    const raw = OCR.decodeTokens(ids);
    return { latex: OCR.clean(raw), raw, tokens: ids.length - 1 };
  };

  /* ---------- navegador ---------- */
  OCR.browserEnv = function () {
    const ort = root.ort;
    if (ort) { ort.env.wasm.wasmPaths = 'lib/ort/'; ort.env.wasm.numThreads = 1; }
    return {
      ort,
      loadJson: async n => { const r = await fetch(OCR.base + n); if (!r.ok) throw new Error(n + ' ' + r.status); return r.json(); },
      modelPath: async n => { const r = await fetch(OCR.base + n); if (!r.ok) throw new Error('modelo ausente: ' + n); return new Uint8Array(await r.arrayBuffer()); },
    };
  };
  OCR.ensureOrt = function () {
    if (root.ort) return Promise.resolve();
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'lib/ort/ort.wasm.min.js'; s.onload = res; s.onerror = () => rej(new Error('onnxruntime não encontrado')); document.head.appendChild(s); });
  };
  OCR.available = async function () {
    try { const r = await fetch(OCR.base + 'config.json', { method: 'GET' }); return r.ok; } catch (e) { return false; }
  };
  OCR.loadBrowser = async function (onProgress) { await OCR.ensureOrt(); return OCR.load(OCR.browserEnv(), onProgress); };
  OCR.recognizeCanvas = async function (canvas) {
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return OCR.recognizeRGBA(img.data, canvas.width, canvas.height);
  };

  /* Pré-processamento de foto: tons de cinza + realce de contraste (tinta escura em papel claro). */
  OCR.enhance = function (canvas) {
    const ctx = canvas.getContext('2d'); const im = ctx.getImageData(0, 0, canvas.width, canvas.height); const d = im.data;
    const hist = new Uint32Array(256); const g = new Uint8ClampedArray(d.length / 4);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) { const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; g[j] = v; hist[g[j]]++; }
    const total = g.length; let acc = 0, lo = 0, hi = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.02) { lo = v; break; } }
    acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.25) { hi = v; break; } } // papel = 25% mais claro
    const span = Math.max(30, hi - lo);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      let v = (g[j] - lo) / span * 255; v = v > 200 ? 255 : v; // fundo limpo
      d[i] = d[i + 1] = d[i + 2] = Math.max(0, Math.min(255, v)); d[i + 3] = 255;
    }
    ctx.putImageData(im, 0, 0); return canvas;
  };
  /* Recorta a tinta: remove bordas brancas e adiciona margem (o modelo foi treinado com fórmulas recortadas). */
  OCR.autoTrim = function (canvas) {
    const ctx = canvas.getContext('2d'); const { width: w, height: h } = canvas; const d = ctx.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (d[(y * w + x) * 4] < 140) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    if (x1 < 0) return canvas;
    const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.06) + 6;
    const cw = x1 - x0 + 1 + 2 * pad, ch = y1 - y0 + 1 + 2 * pad;
    const c2 = document.createElement('canvas'); c2.width = cw; c2.height = ch; const k = c2.getContext('2d');
    k.fillStyle = '#fff'; k.fillRect(0, 0, cw, ch); k.drawImage(canvas, x0, y0, x1 - x0 + 1, y1 - y0 + 1, pad, pad, x1 - x0 + 1, y1 - y0 + 1);
    return c2;
  };

  /* Modo alternativo: servidor llama.cpp/Ollama com modelo de visão (ex.: NuExtract 2.0 2B, Qwen2.5-VL 3B).
     url: endpoint OpenAI-compatível, ex.: http://192.168.0.10:8080/v1/chat/completions */
  OCR.viaServer = async function (dataUrl, url, model) {
    const template = '{"resposta_final": "verbatim-string"}';
    const body = {
      model: model || 'nuextract', temperature: 0, max_tokens: 200,
      messages: [{ role: 'user', content: [
        { type: 'text', text: `# Template:\n${template}\n# Context:\nA imagem mostra a resposta final manuscrita de uma questão de química (número com unidade, fórmula ou expressão). Transcreva exatamente o que está escrito.` },
        { type: 'image_url', image_url: { url: dataUrl } }] }],
    };
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('Servidor respondeu ' + r.status);
    const j = await r.json(); const txt = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || j.response || '';
    const m = /\{[\s\S]*\}/.exec(txt);
    if (m) { try { const o = JSON.parse(m[0]); return { latex: o.resposta_final || txt, raw: txt }; } catch (e) { } }
    return { latex: txt.trim(), raw: txt };
  };

  if (typeof module !== 'undefined') module.exports = OCR; else root.OCR = OCR;
})(typeof window !== 'undefined' ? window : globalThis);
