"""Gera imagens de teste (fórmulas renderizadas) para conferir o pipeline do leitor."""
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt, os
os.makedirs("model_cache/test", exist_ok=True)
tests = {"neg306": r"$-3{,}06\ \mathrm{kJ\,mol^{-1}}$", "sci": r"$1{,}3\times10^{-5}$", "ch2o": r"$\mathrm{CH_2O}$", "ph": r"$\mathrm{pH}=3{,}00$"}
for k, t in tests.items():
    fig = plt.figure(figsize=(4, 1.1), dpi=100); fig.text(0.05, 0.3, t, fontsize=30, family="cursive" if False else None)
    fig.savefig(f"model_cache/test/{k}.png", facecolor="white"); plt.close(fig)
print("ok")
