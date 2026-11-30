package br.victor.euqrevisao;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.llamatik.core.platform.GenStream;
import com.llamatik.core.platform.MultimodalBridge;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * NuExtract 2.0 2B (visão, Qwen2-VL) rodando no aparelho via Llamatik/llama.cpp.
 * O modelo NÃO vem no APK: é baixado só quando o usuário pede (retoma downloads
 * interrompidos e confere tamanho + SHA-256), como no app de orçamentos.
 */
@CapacitorPlugin(name = "NuExtract")
public class NuExtractPlugin extends Plugin {
    private static final String REPO = "numind/NuExtract-2.0-2B-GGUF";
    private static final String API = "https://huggingface.co/api/models/" + REPO + "/tree/main";
    private static final String RAW = "https://huggingface.co/" + REPO + "/resolve/main/";

    private final ExecutorService rede = Executors.newSingleThreadExecutor();
    private final ExecutorService ia = Executors.newSingleThreadExecutor();
    private volatile boolean cancelar = false;
    private volatile boolean baixando = false;
    private volatile boolean carregado = false;

    private File dir() { File d = new File(getContext().getFilesDir(), "nuextract"); d.mkdirs(); return d; }
    private File modelo() { return new File(dir(), "modelo.gguf"); }
    private File mmproj() { return new File(dir(), "mmproj.gguf"); }
    private File pronto() { return new File(dir(), "pronto.json"); }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        boolean ok = pronto().exists() && modelo().exists() && mmproj().exists();
        r.put("baixado", ok);
        r.put("baixando", baixando);
        long parcial = tamanho(new File(dir(), "modelo.part")) + tamanho(new File(dir(), "mmproj.part"));
        r.put("bytes", ok ? modelo().length() + mmproj().length() : parcial);
        r.put("carregado", carregado);
        call.resolve(r);
    }

    /** Descobre os arquivos (Q3_K_M, o menor com boa leitura, + mmproj) e tamanhos/SHA pela API do Hugging Face. */
    @PluginMethod
    public void info(PluginCall call) {
        rede.execute(() -> {
            try { call.resolve(listar()); } catch (Exception e) { call.reject("Sem conexão para consultar o modelo: " + e.getMessage()); }
        });
    }

    private JSObject listar() throws Exception {
        JSONArray arr = new JSONArray(ler(API));
        JSONObject best = null, proj = null;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject f = arr.getJSONObject(i);
            String p = f.optString("path");
            if (!p.endsWith(".gguf")) continue;
            String low = p.toLowerCase();
            if (low.contains("mmproj")) {
                // prefere o projetor mais leve disponível (F16/Q8 < BF16/F32)
                if (proj == null || f.optLong("size") < proj.optLong("size")) proj = f;
            } else if (low.contains("q3_k_m")) best = f;
        }
        if (best == null || proj == null) throw new IOException("arquivos do modelo não encontrados no repositório");
        JSObject r = new JSObject();
        r.put("modelo", best.getString("path"));
        r.put("modeloBytes", best.getLong("size"));
        r.put("modeloSha", best.optJSONObject("lfs") != null ? best.getJSONObject("lfs").optString("oid") : "");
        r.put("mmproj", proj.getString("path"));
        r.put("mmprojBytes", proj.getLong("size"));
        r.put("mmprojSha", proj.optJSONObject("lfs") != null ? proj.getJSONObject("lfs").optString("oid") : "");
        r.put("total", best.getLong("size") + proj.getLong("size"));
        return r;
    }

    @PluginMethod
    public void baixar(PluginCall call) {
        if (baixando) { call.reject("Download já em andamento"); return; }
        call.setKeepAlive(true);
        baixando = true; cancelar = false;
        rede.execute(() -> {
            try {
                JSObject inf = listar();
                long total = inf.getLong("total");
                long base = 0;
                String[][] arqs = {
                        {inf.getString("modelo"), "modelo", inf.getString("modeloSha"), String.valueOf(inf.getLong("modeloBytes"))},
                        {inf.getString("mmproj"), "mmproj", inf.getString("mmprojSha"), String.valueOf(inf.getLong("mmprojBytes"))}};
                for (String[] a : arqs) {
                    File fim = new File(dir(), a[1] + ".gguf");
                    long tam = Long.parseLong(a[3]);
                    if (!(fim.exists() && fim.length() == tam)) baixarArquivo(RAW + a[0], a[1], tam, a[2], base, total);
                    base += tam;
                }
                FileOutputStream o = new FileOutputStream(pronto());
                o.write(inf.toString().getBytes("UTF-8")); o.close();
                JSObject r = new JSObject(); r.put("ok", true); r.put("bytes", total);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(cancelar ? "Download pausado. Toque em baixar de novo para continuar de onde parou." : "Falha no download: " + e.getMessage());
            } finally { baixando = false; }
        });
    }

    private void baixarArquivo(String url, String nome, long tam, String sha, long base, long total) throws Exception {
        File parcial = new File(dir(), nome + ".part");
        int falhas = 0;
        while (parcial.length() < tam) {
            if (cancelar) throw new IOException("cancelado");
            try {
                HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
                con.setConnectTimeout(20000); con.setReadTimeout(30000); con.setInstanceFollowRedirects(true);
                if (parcial.length() > 0) con.setRequestProperty("Range", "bytes=" + parcial.length() + "-");
                int cod = con.getResponseCode();
                if (cod != 200 && cod != 206) throw new IOException("servidor respondeu " + cod);
                boolean continuar = cod == 206;
                long feito = continuar ? parcial.length() : 0;
                try (InputStream in = con.getInputStream(); FileOutputStream out = new FileOutputStream(parcial, continuar)) {
                    byte[] buf = new byte[1 << 16]; int n; long ultimo = 0;
                    while ((n = in.read(buf)) >= 0) {
                        if (cancelar) throw new IOException("cancelado");
                        out.write(buf, 0, n); feito += n;
                        long agora = System.currentTimeMillis();
                        if (agora - ultimo > 400) {
                            ultimo = agora;
                            JSObject ev = new JSObject();
                            ev.put("feito", base + feito); ev.put("total", total); ev.put("arquivo", nome);
                            notifyListeners("progresso", ev);
                        }
                    }
                }
                con.disconnect(); falhas = 0;
            } catch (IOException e) {
                if (cancelar) throw e;
                if (++falhas > 5) throw new IOException("sem conexão (" + e.getMessage() + ")");
                Thread.sleep(3000);
            }
        }
        JSObject ev = new JSObject(); ev.put("feito", base + tam); ev.put("total", total); ev.put("arquivo", nome); ev.put("conferindo", true);
        notifyListeners("progresso", ev);
        if (parcial.length() != tam || (sha != null && !sha.isEmpty() && !sha.equalsIgnoreCase(sha256(parcial)))) {
            parcial.delete();
            throw new IOException("o arquivo " + nome + " veio corrompido, tente de novo");
        }
        File fim = new File(dir(), nome + ".gguf");
        fim.delete();
        if (!parcial.renameTo(fim)) throw new IOException("não consegui salvar " + nome);
    }

    @PluginMethod
    public void cancelar(PluginCall call) { cancelar = true; call.resolve(); }

    @PluginMethod
    public void apagar(PluginCall call) {
        ia.execute(() -> {
            if (carregado) { try { MultimodalBridge.INSTANCE.release(); } catch (Throwable t) { } carregado = false; }
            File[] fs = dir().listFiles();
            if (fs != null) for (File f : fs) f.delete();
            call.resolve();
        });
    }

    /** Lê a resposta final manuscrita de uma imagem (base64 PNG/JPEG). */
    @PluginMethod
    public void ler(PluginCall call) {
        String b64 = call.getString("imagem");
        String template = call.getString("template", "{\"resposta_final\": \"verbatim-string\"}");
        if (b64 == null) { call.reject("imagem ausente"); return; }
        if (!(pronto().exists() && modelo().exists() && mmproj().exists())) { call.reject("modelo não baixado"); return; }
        final byte[] img = Base64.decode(b64.replaceFirst("^data:[^,]+,", ""), Base64.DEFAULT);
        ia.execute(() -> {
            try {
                if (!carregado) {
                    carregado = MultimodalBridge.INSTANCE.initModel(modelo().getAbsolutePath(), mmproj().getAbsolutePath());
                    if (!carregado) { call.reject("não consegui carregar o modelo"); return; }
                }
                // Formato do NuExtract 2.0: o template vai em "# Template:"; a Llamatik põe a imagem no início
                // e não aplica template de chat, então fechamos o turno do usuário e abrimos o do assistente.
                String prompt = "# Template:\n" + template + "<|im_end|>\n<|im_start|>assistant\n";
                final StringBuilder sb = new StringBuilder();
                final String[] erro = {null};
                long t0 = System.currentTimeMillis();
                MultimodalBridge.INSTANCE.analyzeImageBytesStream(img, prompt, new GenStream() {
                    @Override public void onDelta(String text) { sb.append(text); }
                    @Override public void onComplete() { }
                    @Override public void onError(String message) { erro[0] = message; }
                });
                if (erro[0] != null && sb.length() == 0) { call.reject("erro do modelo: " + erro[0]); return; }
                JSObject r = new JSObject();
                r.put("texto", sb.toString());
                r.put("ms", System.currentTimeMillis() - t0);
                call.resolve(r);
            } catch (Throwable t) {
                call.reject("falha na leitura: " + t.getMessage());
            }
        });
    }

    private static long tamanho(File f) { return f.exists() ? f.length() : 0; }

    private static String ler(String url) throws IOException {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(20000); con.setReadTimeout(30000);
        try (InputStream in = con.getInputStream(); ByteArrayOutputStream bo = new ByteArrayOutputStream()) {
            byte[] b = new byte[8192]; int n; while ((n = in.read(b)) >= 0) bo.write(b, 0, n);
            return bo.toString("UTF-8");
        }
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) { byte[] b = new byte[1 << 20]; int n; while ((n = in.read(b)) > 0) md.update(b, 0, n); }
        StringBuilder s = new StringBuilder(); for (byte x : md.digest()) s.append(String.format("%02x", x)); return s.toString();
    }
}
