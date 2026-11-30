# EUQ Revisão (card-review)

Este é um app de revisão no estilo Anki para o **Exame Unificado de Química (EUQ)**. Ele tem as 10 edições, de 2022/1 a 2026/2, com gabarito oficial e explicação detalhada de cada questão. Funciona **100% offline**.

## O que tem
- **Revisão espaçada (SM-2):** depois de cada questão você escolhe De novo / Difícil / Bom / Fácil, e o app agenda a próxima revisão.
- **Explicação após cada resposta:** ideia-chave, resolução passo a passo, fundamentação teórica, por que as outras alternativas estão erradas e dicas de prova.
- **Nota estimada de 0 a 10 pela regra da EUQ:** `nota = 10 × Σ pesos acertados ÷ Σ pesos válidos`. Os pesos são 1,0 / 1,2 / 1,5, e as questões anuladas ficam de fora.
- **Tempo de prova à sua escolha:** ao iniciar, você escolhe o tempo total (padrão EUQ: 4 h). Cada questão recebe `tempo × peso ÷ Σ pesos`, e a sessão dura a soma do tempo das suas questões. No resultado aparece "terminou adiantado / no prazo / atrasado", junto com quanto você precisa acelerar e uma projeção para a prova inteira.
- **Simulado:** pode ser de uma edição ou misto (45 questões na proporção oficial de pesos), em ordem aleatória, com cronômetro de 4 h.
- **Modo papel:** nas questões de cálculo, as alternativas ficam escondidas. Você resolve no papel, fotografa a resposta final (ou digita), e o app compara com o gabarito usando uma tolerância numérica. A mensagem diz "quase lá, a correta seria…" e avisa: *"o sistema pode cometer erros; se você chegou na resposta correta, desconsidere o falso positivo"*. Quem decide se acertou é você.

## Leitor de manuscrito
- **No aparelho (padrão):** usa o [Pix2Text-MFR 1.5](https://huggingface.co/breezedeus/pix2text-mfr-1.5), um TrOCR treinado para fórmulas (licença MIT). Ele é quantizado para int8 no CI (~35 MB) e roda via onnxruntime-web (WebAssembly) dentro do app. O pré-processamento corrige sombra e luz desigual, apaga as pautas do caderno e recorta só a tinta.
- **NuExtract 2.0 2B no aparelho (opcional):** é um modelo de visão (Qwen2-VL) que roda via [Llamatik](https://github.com/ferranpons/Llamatik)/llama.cpp dentro do APK. Ele **não vem no app**: só é baixado quando você escolhe usá-lo, ou quando o Pix2Text não entende uma foto e você aceita a troca. São cerca de 820 MB do modelo Q3_K_M (o menor NuExtract que lê imagem) mais o projetor de imagem, vindos de `numind/NuExtract-2.0-2B-GGUF`. O download continua de onde parou se a conexão cair, e o app confere tamanho e SHA-256 no fim.

## Build
Cada push na `main` faz o seguinte no GitHub Actions:
1. Baixa e quantiza o modelo.
2. Testa o leitor com o mesmo código do app.
3. Gera o APK assinado (keystore fixo em `android/app/release.keystore`).
4. Gera o `euq-revisao-web.zip`, para usar no PC. Abra pelo `abrir-no-pc.bat` ou `.sh`.

Os dois arquivos saem como Release.
