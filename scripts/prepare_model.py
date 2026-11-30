"""Baixa o Pix2Text-MFR 1.5 (TrOCR p/ fórmulas, MIT) e quantiza para int8 (MatMul/Gemm) -> www/models/p2t/."""
import os, sys, urllib.request, shutil
from onnxruntime.quantization import quantize_dynamic, QuantType

REPO = "breezedeus/pix2text-mfr-1.5"
FILES = ["config.json", "generation_config.json", "preprocessor_config.json", "special_tokens_map.json",
         "tokenizer.json", "tokenizer_config.json", "encoder_model.onnx", "decoder_model.onnx"]
raw = "model_cache/fp32"; out = "www/models/p2t"
os.makedirs(raw, exist_ok=True); os.makedirs(out, exist_ok=True)
for f in FILES:
    p = os.path.join(raw, f)
    if not os.path.exists(p):
        print("baixando", f, flush=True)
        urllib.request.urlretrieve(f"https://huggingface.co/{REPO}/resolve/main/{f}", p)
for f in FILES:
    src, dst = os.path.join(raw, f), os.path.join(out, f)
    if f.endswith(".onnx"):
        quantize_dynamic(src, dst, weight_type=QuantType.QUInt8, op_types_to_quantize=["MatMul", "Gemm"])
    else:
        shutil.copy(src, dst)
for f in sorted(os.listdir(out)):
    print(f"{f:28s} {os.path.getsize(os.path.join(out, f))/1e6:8.2f} MB")
