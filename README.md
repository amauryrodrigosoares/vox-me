# Vox Me

App web e mobile (PWA) para quem quer **descobrir a própria voz**.

## Como funciona

1. A pessoa diz se a voz é **H** (masculina) ou **M** (feminina).
2. Conhece os tipos de voz do grupo, com a **extensão vocal** de cada um num gráfico de teclado e um botão **▶ Ouvir** que toca o som de referência do grave ao agudo:
   - **H:** Baixo (Mi2–Mi4), Barítono (Lá2–Lá4), Tenor (Dó3–Dó5)
   - **M:** Contralto (Fá3–Fá5), Mezzo-soprano (Lá3–Lá5), Soprano (Dó4–Dó6)
3. Canta a **nota mais grave**. Antes, pode ouvir uma escala de referência descendo.
4. Canta a **nota mais aguda**, com uma referência subindo.
5. Vê o resultado: o tipo de voz mais provável, a extensão medida, a comparação com cada tipo e a porcentagem de compatibilidade.

Durante a gravação o app mostra a nota em tempo real (nome em português + notação científica, Hz e afinação em cents) e um gráfico da altura da voz.

## Rodando

Não há build nem dependências: são arquivos estáticos.

```bash
npm run dev      # serve em http://localhost:5173
npm test         # testes da detecção de altura e da classificação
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
| `js/synth.js` | Voz sintetizada (vogal "á" com formantes e vibrato) para as referências |
| `js/voices.js` | Tipos de voz, extensões e classificação |
| `js/notes.js` | Conversões entre notas, MIDI e frequência |
| `sw.js`, `manifest.webmanifest` | PWA: instalação e uso offline |

## Classificação

A nota cantada só conta se for **sustentada** por pelo menos 0,35 s, o que descarta ruídos e escorregadas. A comparação com cada tipo dá mais peso à **nota grave** (60%) que ao centro da extensão (40%), porque o agudo de quem não estuda canto costuma ser limitado pela técnica, não pela voz.

É uma estimativa. Timbre e região de passagem também definem a classificação, e o app avisa isso no resultado.
