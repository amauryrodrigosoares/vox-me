# Vox Me

App web e mobile (PWA) para quem quer **descobrir a própria voz**.

## Como funciona

1. A pessoa diz se a voz é **H** (masculina) ou **M** (feminina).
2. Conhece os tipos de voz do grupo, com a **extensão vocal** de cada um num gráfico de teclado e um botão **▶ Ouvir** que toca o som de referência do grave ao agudo:
   - **H:** Baixo (Mi2–Mi4), Barítono (Lá2–Lá4), Tenor (Dó3–Dó5)
   - **M:** Contralto (Fá3–Fá5), Mezzo-soprano (Lá3–Lá5), Soprano (Dó4–Dó6)
3. Canta a **nota mais grave**. Antes, pode ouvir uma escala de referência descendo.
4. Canta a **nota mais aguda**, com uma referência subindo.
   A nota só vale se a pessoa **segurar firme por 1 segundo** (±50 cents): um medidor enche enquanto ela sustenta e fica verde quando a nota é registrada. Notas só "esbarradas" não contam.
   Depois de cada gravação, o app sugere uma nota **meio tom além** e a pessoa tenta alcançar. Se conseguir, vem a próxima. Uma tentativa que falha não piora o resultado.
5. Vê o resultado: o tipo de voz mais provável, a extensão medida, a comparação com cada tipo e a porcentagem de compatibilidade.

Durante a gravação o app mostra a nota em tempo real (nome em português + notação científica, Hz e afinação em cents) e um gráfico da altura da voz.

## Treino

- **Treinar:** vocalizes guiados em quatro níveis. As notas alvo passam na tela com a linha da voz por cima, e cada repetição sobe meio tom dentro da extensão medida no teste.
  - **Sem fone:** o app canta o trecho, fica em silêncio e a pessoa repete.
  - **Com fone:** o app canta junto.

| Nível | Tolerância | Vocalizes | Abre com |
|---|---|---|---|
| 1 · Primeiros passos | 50 cents | Nota sustentada, Três notas, Vibração de lábios | — |
| 2 · Base | 35 cents | Escala de 5 notas, Arpejo | 4 ★ no nível 1 |
| 3 · Extensão | 25 cents | Arpejo de oitava, Escala de 9 notas, Sirene (glissando, 40 cents) | 4 ★ no nível 2 |
| 4 · Desafio | 15 cents | Saltos de 5ª e 8ª, Escala cromática, Staccato | 6 ★ no nível 3 |
- **Análise:** a pessoa envia ou grava uma música só com a voz e recebe um relatório de afinação, com uma base musical no fone ou à capela (veja abaixo).
- **Afinador:** mostra a nota cantada em tempo real, com nota alvo opcional.
- **Progresso:** dias seguidos, evolução da extensão e notas por vocalize, guardados só no aparelho (`localStorage`).

### Como a nota de 0 a 10 é calculada

Cada nota cantada vale pela **proximidade** com a nota do vocalize, medida em cents (100 cents = 1 semitom):

| Distância | Nota |
|---|---|
| até 10 cents | 10 |
| no limite da tolerância do nível | 6 |
| o dobro da tolerância ou mais | 0 |

Entre esses pontos a nota cai aos poucos. O que conta é o **tempo segurando a nota**: cada instante vale pela proximidade, e silêncio, nota errada ou voz escorregando valem zero. Bater a nota de passagem não basta. Segurar afinado em 85% da duração já vale a nota cheia, o que perdoa o ataque e a respiração. O início de cada nota não conta. Na sirene, a nota alvo desliza junto com a linha.

Durante o exercício, cada barra é pintada em tempo real (verde afinado, amarelo perto, vermelho fora) e o resultado mostra a porcentagem do tempo em que a pessoa ficou afinada.

A nota final é a média: a partir de 5 vale 1 estrela, 7 vale 2 e 8,5 vale 3.

## Análise vocal

O áudio (até 8 minutos) é analisado no próprio aparelho, num Web Worker, e não é enviado nem guardado. Só o resumo fica no histórico.

1. **Altura:** YIN a cada 10 ms, com limiar relativo ao volume da gravação e correção de saltos de oitava.
2. **Notas:** Viterbi sobre os semitons, em que trocar de nota tem um custo. Assim o vibrato não divide a nota.
3. **Referência com base:** a pessoa escolhe a base, o app toca no fone e grava a voz no mesmo relógio. A afinação, o tom (inclusive modulações) e os acordes vêm da base. Se ela vazar no microfone, o app avisa.
   A música pode ter voz: a pessoa diz se tem alguém cantando e escolhe cantar **junto com o cantor** ou com ele **mais baixo** (o app abafa o centro do estéreo, com resultado que varia de música para música). A evolução só compara análises feitas do mesmo jeito.
4. **Referência à capela:** um Viterbi acha a escala e a afinação própria da pessoa, que pode andar um pouco entre as frases. Se o resultado não for claramente melhor que a sorte, o app diz que não deu para avaliar.
5. **Avaliação:** centro de cada nota em cents (até 25 afinado, até 45 um pouco fora), oscilação, queda no final e entrada por baixo. Portamento não é avaliado e vibrato não desconta.
6. **Orientação:** padrões que se repetem, trechos para rever com áudio e o vocalize indicado.

**Desconto da sorte:** sempre existe uma nota por perto, então cantar ao acaso também "acerta". O app embaralha as alturas da própria gravação 24 vezes, passa tudo pela mesma avaliação e só dá pontos pelo que ficou acima disso. Uma nota no lugar no meio de um trecho perdido também não conta como afinada. A calibração usa cantores simulados de vários níveis (`tests/realistic-singer.mjs`).

**Limite:** o app não conhece a melodia. Uma nota trocada por outra que combina com o tom ou com o acorde não é percebida.

## Rodando

Não há build nem dependências: são arquivos estáticos.

```bash
npm run dev      # serve em http://localhost:5173
npm test         # testes da detecção, da classificação e dos vocalizes
npm run icons    # regenera os ícones PNG
```

> O microfone só funciona em **HTTPS** ou **localhost**. Para testar no celular, publique o site (GitHub Pages, Netlify, Vercel…) ou use um túnel HTTPS (ex.: `cloudflared tunnel --url http://localhost:5173`).

No celular, use "Adicionar à tela inicial" para instalar como app.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `index.html` | As telas do fluxo |
| `styles.css` | Visual (mobile first, tema escuro) |
| `js/app.js` | Navegação, gravação, gráficos e resultado |
| `js/pitch.js` | Detecção de altura (algoritmo YIN) e acesso ao microfone |
| `js/train.js` | Lista de vocalizes e o exercício guiado |
| `js/exercises.js` | Catálogo, transposição e pontuação (funções puras) |
| `js/analysis.js` | Análise vocal: altura, notas, referência, tom e medidas (funções puras) |
| `js/reference.js`, `js/scale.js` | Com o que comparar cada nota, escalas e desconto da sorte (funções puras) |
| `js/backing.js` | Afinação, tom e acordes da base, e vazamento no microfone (funções puras) |
| `js/recorder-worklet.js` | Grava a voz no mesmo relógio da base |
| `js/analysis-worker.js` | Roda a análise fora da tela |
| `js/coach.js` | Padrões, trechos para rever e recomendações (funções puras) |
| `js/review.js` | Tela da análise: envio, gravação, mapa e relatório |
| `js/hold.js` | Detecta notas sustentadas por 1 segundo no teste de voz |
| `js/tuner.js` | Afinador |
| `js/progress.js`, `js/store.js` | Tela de progresso e dados no aparelho |
| `js/roll.js` | Desenho do teclado e da linha da voz |
| `js/synth.js` | Voz sintetizada (vogal "á" com formantes e vibrato) para as referências |
| `js/voices.js` | Tipos de voz, extensões e classificação |
| `js/notes.js` | Conversões entre notas, MIDI e frequência |
| `sw.js`, `manifest.webmanifest` | PWA: instalação e uso offline |

## Classificação

A nota cantada só conta se for **sustentada** por pelo menos 0,35 s, o que descarta ruídos e escorregadas. A comparação com cada tipo dá mais peso à **nota grave** (60%) que ao centro da extensão (40%), porque o agudo de quem não estuda canto costuma ser limitado pela técnica, não pela voz.

É uma estimativa. Timbre e região de passagem também definem a classificação, e o app avisa isso no resultado.
