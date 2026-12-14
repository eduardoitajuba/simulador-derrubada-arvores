# Simulação de derrubada direcionada com corda guia

Simulador 3D, no navegador, da derrubada direcionada de uma árvore com **corda guia fixa**
e **corda de tração lateral**. Mostra por que a queda sai a 90° da linha tronco–estaca,
quanto a corda de tração multiplica a força de quem puxa e se as cordas aguentam.

**Abrir o simulador:** <https://eduardoitajuba.github.io/simulador-derrubada-arvores/>

> ⚠️ **Simulação didática.** Os resultados são estimativas de um modelo simplificado
> (massa calculada pelo DAP, madeira e cordas com valores típicos). Não substituem a
> avaliação de um profissional habilitado nem os procedimentos e EPIs exigidos para
> o corte de árvores, que é uma atividade de alto risco.

## Dois modos

- **Didático** (`index.html`): cena técnica com cotas, vetores e etapas. A queda é
  simulada inteira e dá para voltar e avançar no tempo com o controle deslizante.
- **Realista** (`realista.html`): cena de campo com terreno, galpão, pessoa puxando,
  som e partículas. Duas espécies (folhosa e gerivá) e uma camada "Raio-X" com a geometria.

## O que dá para ajustar

- **Árvore e locação:** altura, DAP, altura da amarração e distância da estaca guia.
  A massa sai do DAP. As medidas ficam no endereço da página, então o link guarda o
  cenário: `…/realista.html?H=20&tie=13.5&guia=13.5&dap=50`.
- **Tração:** força de quem puxa (F), desvio inicial da corda (α), inclinação da árvore
  para trás (θ₀) e para o lado (φ₀).
- **Cordas:** diâmetro de 10, 12 ou 16 mm, com carga e fator de segurança na corda guia
  e na de tração.

## A física, em resumo

- A amarração fica a *r* da dobradiça e a estaca guia a *d* da base, com a corda esticada
  (L² = r² + d²). Esses dois vínculos só se cruzam no plano x = 0, por isso a árvore cai
  a 90° da linha de base.
- Puxando o meio da corda de tração de lado, a tração é T = F·cos β / (2·sen α). Com α
  pequeno, T fica muitas vezes maior que F. A corda estica sob carga (rigidez EA), então
  α cresce e o ganho cai à medida que a árvore avança.
- A queda é a rotação de um corpo rígido em torno da dobradiça:
  I·θ'' = g·Σm·h·cos φ·sen θ − c·θ' + τ_tração.
- A corda guia não é carregada pela queda em si, só pelas cargas laterais: inclinação
  lateral, força centrífuga e a componente lateral da puxada.

## Desenvolvimento

Requer Node.js 20 ou mais novo.

```bash
npm install
npm run dev      # servidor de desenvolvimento (as duas páginas)
npm test         # testes da física (vitest)
npm run build    # gera dist/index.html e dist/realista.html autocontidos
npm run preview  # serve dist/
```

Os arquivos de `dist/` abrem offline, inclusive direto do disco (`file://`). A cada push
na `main`, o GitHub Actions testa, gera e publica o `dist/` no GitHub Pages.

Estrutura:

- `src/core/`: física compartilhada (geometria, tração, corda guia, dobradiça, cordas,
  locação e massa da árvore), com testes.
- `src/didatico/` e `src/realista/`: as cenas de cada modo.
- `src/ui/`: painéis laterais e gráfico, comuns aos dois modos.

Feito com [Three.js](https://threejs.org/) e [Vite](https://vitejs.dev/).

## Licença

[MIT](LICENSE)
