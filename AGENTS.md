# Simulação de corte de árvores — derrubada direcionada com corda guia

Animações 3D (Three.js) de derrubada direcionada. Padrão: árvore H = 12 m, amarração a 8 m,
corda guia até a estaca em (8, 0, 0), queda a 90° (+Z). A locação (altura, DAP, amarração,
estaca guia) vem do endereço da página (`?H=&tie=&guia=&dap=`, ver `src/core/site.js`):
a cena é montada uma vez, então o painel "Árvore e locação" aplica recarregando a página. Corda de tração lateral
(T = F / (2·sen α)) contra a inclinação para trás θ₀. Textos e comentários em português.

## Páginas
- `index.html` → `src/didatico/`: modo didático. A queda é simulada inteira com
  `core/hinge.js` quando um controle muda e guardada como θ(t); animação, slider e etapas
  leem essa tabela (dá para voltar e avançar no tempo).
- `realista.html` → `src/realista/`: modo realista. A queda é integrada (corpo rígido
  na dobradiça), com espécies, áudio, partículas e camada Raio-X.
- Os HTML da raiz têm só o markup; o CSS e o JS ficam em `src/`.

## Comandos
- `npm run dev`: servidor de desenvolvimento (as duas páginas).
- `npm run build`: gera `dist/index.html` e `dist/realista.html` autocontidos
  (vite-plugin-singlefile; uma passada por página, porque o plugin não aceita várias entradas).
- `npm test`: testes (vitest).
- `npm run preview`: serve `dist/`.
- Publicação: `.github/workflows/pages.yml` testa, gera e publica `dist/` no GitHub Pages a cada push na `main`.

## Regras
- Three.js fixado em 0.160.0 e importado do npm (`three`, `three/addons/...`): o build não
  pode depender de CDN nem de assets externos; deve abrir offline e via `file://`.
- A física compartilhada fica em `src/core/`; o que for de um modo só fica na pasta dele.
- Nada de 12 m / 8 m fixos no código: use `H`, `R_TIE`, `ANCHOR`, `A2` e `H_SCALE` (visual pensado
  para 12 m, escalado) de `core/constants.js`; massas e raios do tronco vêm de `core/tree.js` (DAP).
  Sem parâmetros na URL o resultado tem de ser o mesmo de antes.
- `src/ui/` é a interface comum aos dois modos: coluna lateral de painéis recolhíveis (`panels.js`/`panels.css`:
  árvore e locação em `sitePanel.js`, previsão da tração, gráfico da tração, segurança das cordas). O veredito da previsão vem da mesma
  simulação da queda (`simulateFall`).
- Ao mexer na física, confira os dois modos e os testes.
- `src/didatico/main.js` e `src/realista/main.js` continuam grandes de propósito: dividi-los
  exige trocar as globais mutáveis (`LEAN`, `S`, `time`, constantes da espécie) por um objeto
  de estado. Só fazer isso se for mexer muito nas cenas, um modo por vez, conferindo no navegador.
- `realista/random.js` precisa ser o primeiro consumidor de `rand()`: a ordem das chamadas define o cenário.
