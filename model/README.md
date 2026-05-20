---
status: em-andamento

tags: [MEGA-SENA]---

# Modelo de pesos

Este diretorio contem o script de treino para gerar `public/model/weights.json`.

## Treinar com API

```bash
node model/train_weights.js --last 200 --negatives 2
```

Parametros:
- `--last`: quantidade de concursos recentes usados.
- `--negatives`: quantidade de jogos aleatorios por concurso (classe negativa).

## Saida
- `public/model/weights.json`

Use o botao "Carregar do modelo" na UI para aplicar os pesos treinados.
