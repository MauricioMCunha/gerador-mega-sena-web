---
status: em-andamento

tags: [MEGA-SENA]---

# Gerador Mega-Sena Web

Aplicação web minimalista para gerar dezenas com base em padroes recentes e exibir métricas no mesmo painel.

## Rodando com Docker

```bash
docker compose up --build
```

Acesse: http://localhost:5173

Se o seu Docker nao tiver o subcomando compóse, use:

```bash
docker-compose up --build
```

## Rodando local (sem Docker)

```bash
npm install
npm run dev
```

## Como usar
- Informe o ultimo jogo (seu) se estiver repetindo concursos seguidos.
- Deixe o ultimo jogo em branco para iniciar a estratégia com um novo conjunto.
- O historico recente e exibido a partir do cache local (visualização).
- Defina a quantidade de jogos e clique em "Gerar dezenas".
- Escolha um jogo gerado para virar o jogo ativo.
- Clique em "Aplicar estratégia" para manter ou ajustar o jogo ativo com base nos acertos.
- Use os botoes de estratégia para combinar regras (padrao, soma, simetria, jogo ampliado).

## Estratégia atual
- 0 acertos: mantem as mesmas dezenas.
- 1 a 3 acertos: substitui apenas as dezenas que repetiram no sorteio.
- 4 a 6 acertos: mantem as dezenas (regra atual).
- Soma total das dezenas entre 150 e 200.
- Simetria basica: alinhamentos em linhas/colunas do volante.
- Quadrantes frequentes: aproximar a distribuição Q1-Q4 observada.
- Evitar extremidades: remove dezenas da borda do volante.
- Historico recente destaca dezenas de extremidade.

## Pesos do ranking
- Manual: usa pesos fixos definidos pelo projeto.
- Rede neural: aceita JSON de pesos e normaliza automaticamente.
- Treinar agora: usa o cache local para recalcular pesos na UI.
- O app registra os ultimos treinos (data, dataset e hiperparametros).

## API da Mega-Sena
- Endpoint usado via proxy do Vite: `/api/megasena`
- O proxy aponta para `https://servicebus2.caixa.gov.br/portaldeloterias/api/megasena`
- Use o botao "Atualizar via API" para preencher o ultimo sorteio.
- O app armazena localmente os ultimos concursos em cache e preenche o historico recente.
- Use o botao "Carregar do cache" para preencher o historico sem chamar a API.

## Treinar pesos

```bash
node model/train_weights.js --last 200 --negatives 2
```

Gera `public/model/weights.json`. Use "Carregar do modelo" na UI.
