"""Referência oficial (model card): optimum ORTModelForVision2Seq + TrOCRProcessor, modelo fp32."""
import glob
from PIL import Image
from transformers import TrOCRProcessor
from optimum.onnxruntime import ORTModelForVision2Seq
d = "model_cache/fp32"
proc = TrOCRProcessor.from_pretrained(d)
model = ORTModelForVision2Seq.from_pretrained(d, use_cache=False)
for f in sorted(glob.glob("model_cache/test/*.png")):
    pv = proc(images=[Image.open(f).convert("RGB")], return_tensors="pt").pixel_values
    ids = model.generate(pv, max_new_tokens=100)
    print(f, "->", repr(proc.batch_decode(ids, skip_special_tokens=True)[0]))
