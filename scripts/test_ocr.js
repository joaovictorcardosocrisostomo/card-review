// Testa o MESMO código do app (www/ocr.js + www/check.js) no Node com onnxruntime-node.
const fs = require('fs'), path = require('path');
const { PNG } = require('pngjs');
const ort = require('onnxruntime-node');
const OCR = require('../www/ocr.js');
const Check = require('../www/check.js');
const dir = process.argv[2] || 'www/models/p2t';
(async () => {
  const env = { ort, providers: ['cpu'], loadJson: async n => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')), modelPath: async n => path.join(dir, n) };
  const t0 = Date.now(); await OCR.load(env); console.log('modelo carregado em', Date.now() - t0, 'ms', 'inputs enc', OCR.enc.inputNames, 'dec', OCR.dec.inputNames, 'byteLevel', OCR.byteLevel, 'start', OCR.startId, 'eos', OCR.eosId);
  const tdir = 'model_cache/test'; let fails = 0;
  for (const f of fs.readdirSync(tdir).filter(f => f.endsWith('.png'))) {
    const png = PNG.sync.read(fs.readFileSync(path.join(tdir, f)));
    const t = Date.now(); const r = await OCR.recognizeRGBA(png.data, png.width, png.height);
    console.log(`${f.padEnd(12)} -> ${JSON.stringify(r.latex)}  plain=${JSON.stringify(Check.latexToPlain(r.latex))}  nums=${JSON.stringify(Check.parseNumbers(r.latex))} (${Date.now() - t} ms)`);
    if (!r.latex) fails++;
  }
  if (fails) { console.error('leitura vazia em', fails, 'imagens'); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
