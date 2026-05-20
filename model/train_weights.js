const fs = require("fs");
const path = require("path");

const API_BASE = "https://servicebus2.caixa.gov.br/portaldeloterias/api/megasena";

const DEFAULT_WEIGHTS = {
  pattern: 0.4,
  quadrantFreq: 0.3,
  sumRange: 0.2,
  avoidExtremes: 0.05,
  symmetry: 0.03,
  expanded: 0.02,
};

const toGridPosition = (n) => ({
  row: Math.ceil(n / 10),
  col: ((n - 1) % 10) + 1,
});

const isExtremity = (n) => {
  const { row, col } = toGridPosition(n);
  return row === 1 || row === 6 || col === 1 || col === 10;
};

const quadrantOf = (n) => {
  if (n <= 30) {
    return n % 10 <= 5 ? "Q1" : "Q2";
  }
  return n % 10 <= 5 ? "Q3" : "Q4";
};

const computeMetrics = (numbers) => {
  const odd = numbers.filter((n) => n % 2 !== 0).length;
  const low = numbers.filter((n) => n <= 30).length;
  const sum = numbers.reduce((acc, value) => acc + value, 0);
  const quadrants = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };

  numbers.forEach((value) => {
    quadrants[quadrantOf(value)] += 1;
  });

  return {
    odd,
    even: numbers.length - odd,
    low,
    high: numbers.length - low,
    sum,
    quadrants,
  };
};

const computePattern = (draws) => {
  const totals = draws.reduce(
    (acc, draw) => {
      acc.odd += draw.filter((n) => n % 2 !== 0).length;
      acc.low += draw.filter((n) => n <= 30).length;
      acc.sum += draw.reduce((sum, value) => sum + value, 0);
      return acc;
    },
    { odd: 0, low: 0, sum: 0 }
  );

  const avgOdd = Math.round(totals.odd / draws.length);
  const avgLow = Math.round(totals.low / draws.length);
  const avgSum = totals.sum / draws.length;

  const variance = draws.reduce((acc, draw) => {
    const sum = draw.reduce((total, value) => total + value, 0);
    return acc + Math.pow(sum - avgSum, 2);
  }, 0);

  const std = Math.sqrt(variance / draws.length) || 25;

  return {
    targetOdd: Math.min(Math.max(avgOdd, 0), 6),
    targetLow: Math.min(Math.max(avgLow, 0), 6),
    sumTarget: Math.round(avgSum),
    sumTolerance: Math.round(Math.max(15, Math.min(std, 45))),
    sumMin: 150,
    sumMax: 200,
  };
};

const scoreSymmetry = (numbers) => {
  const rows = new Map();
  const cols = new Map();

  numbers.forEach((value) => {
    const { row, col } = toGridPosition(value);
    rows.set(row, (rows.get(row) || 0) + 1);
    cols.set(col, (cols.get(col) || 0) + 1);
  });

  const rowScore = Array.from(rows.values()).reduce(
    (acc, count) => acc + Math.max(0, count - 1),
    0
  );
  const colScore = Array.from(cols.values()).reduce(
    (acc, count) => acc + Math.max(0, count - 1),
    0
  );

  return rowScore + colScore;
};

const quadrantDistance = (quadrants, size) => {
  const QUADRANT_FREQUENCY = { Q1: 4347, Q2: 4429, Q3: 4558, Q4: 4402 };
  const total = Object.values(QUADRANT_FREQUENCY).reduce((sum, value) => sum + value, 0);
  const proportion = Object.fromEntries(
    Object.entries(QUADRANT_FREQUENCY).map(([key, value]) => [key, value / total])
  );
  const target = Object.keys(quadrants).reduce((acc, key) => {
    acc[key] = proportion[key] * size;
    return acc;
  }, {});

  return Object.keys(quadrants).reduce(
    (acc, key) => acc + Math.abs(quadrants[key] - target[key]),
    0
  );
};

const randomGame = () => {
  const numbers = new Set();
  while (numbers.size < 6) {
    numbers.add(Math.floor(Math.random() * 60) + 1);
  }
  return Array.from(numbers).sort((a, b) => a - b);
};

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

const trainLogisticRegression = (features, labels, options) => {
  const { learningRate, iterations, lambda } = options;
  const featureCount = features[0].length;
  const weights = Array(featureCount + 1).fill(0);

  for (let iter = 0; iter < iterations; iter += 1) {
    const gradients = Array(featureCount + 1).fill(0);
    for (let i = 0; i < features.length; i += 1) {
      const x = features[i];
      let z = weights[0];
      for (let j = 0; j < featureCount; j += 1) {
        z += weights[j + 1] * x[j];
      }
      const prediction = sigmoid(z);
      const error = prediction - labels[i];
      gradients[0] += error;
      for (let j = 0; j < featureCount; j += 1) {
        gradients[j + 1] += error * x[j];
      }
    }

    for (let j = 0; j < weights.length; j += 1) {
      const reg = j === 0 ? 0 : lambda * weights[j];
      weights[j] -= (learningRate * (gradients[j] / features.length + reg));
    }
  }

  return weights;
};

const buildFeatureVector = (numbers, pattern) => {
  const size = numbers.length;
  const metrics = computeMetrics(numbers);
  const oddDiff = Math.abs(metrics.odd - pattern.targetOdd);
  const lowDiff = Math.abs(metrics.low - pattern.targetLow);
  const sumDiff = Math.abs(metrics.sum - pattern.sumTarget);
  const sumInRange = metrics.sum >= pattern.sumMin && metrics.sum <= pattern.sumMax;
  const symmetryScore = scoreSymmetry(numbers);
  const quadrantDiff = quadrantDistance(metrics.quadrants, size);
  const quadrantThreshold = Math.max(2, Math.round(size * 0.35));
  const extremesCount = numbers.filter(isExtremity).length;

  const patternScore =
    1 - Math.min(1, (oddDiff + lowDiff) / 6 + sumDiff / (pattern.sumTolerance || 1));
  const quadrantScore = 1 - Math.min(1, quadrantDiff / quadrantThreshold);
  const sumRangeScore = sumInRange ? 1 : 0;
  const avoidExtremesScore = 1 - Math.min(1, extremesCount / size);
  const symmetryScoreNormalized = Math.min(1, symmetryScore / 3);
  const expandedScore = 0;

  return [
    patternScore,
    quadrantScore,
    sumRangeScore,
    avoidExtremesScore,
    symmetryScoreNormalized,
    expandedScore,
  ];
};

const normalizeWeights = (weights) => {
  const keys = Object.keys(DEFAULT_WEIGHTS);
  const total = keys.reduce((sum, key) => sum + Math.abs(weights[key]), 0);
  if (!total) return DEFAULT_WEIGHTS;
  return keys.reduce((acc, key) => {
    acc[key] = Math.abs(weights[key]) / total;
    return acc;
  }, {});
};

const fetchJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`API error: ${response.status}`);
  }
  return response.json();
};

const buildDataset = async (lastCount, negativesMultiplier) => {
  const latest = await fetchJson(API_BASE);
  const latestNumber = Number(latest.numero);
  if (!latestNumber) {
    throw new Error("Nao foi possivel obter o ultimo concurso.");
  }

  const draws = [];
  for (let i = 0; i < lastCount; i += 1) {
    const contestNumber = latestNumber - i;
    const data = await fetchJson(`${API_BASE}/${contestNumber}`);
    if (Array.isArray(data.listaDezenas) && data.listaDezenas.length === 6) {
      draws.push(data.listaDezenas.map((value) => Number(value)));
    }
  }

  const negatives = [];
  for (let i = 0; i < draws.length * negativesMultiplier; i += 1) {
    negatives.push(randomGame());
  }

  return { draws, negatives };
};

const main = async () => {
  const args = process.argv.slice(2);
  const lastArgIndex = args.indexOf("--last");
  const negArgIndex = args.indexOf("--negatives");
  const lastCount = lastArgIndex >= 0 ? Number(args[lastArgIndex + 1]) : 200;
  const negativesMultiplier = negArgIndex >= 0 ? Number(args[negArgIndex + 1]) : 2;

  const { draws, negatives } = await buildDataset(lastCount, negativesMultiplier);
  if (!draws.length) {
    throw new Error("Sem dados suficientes para treino.");
  }

  const pattern = computePattern(draws);
  const features = [];
  const labels = [];

  draws.forEach((draw) => {
    features.push(buildFeatureVector(draw, pattern));
    labels.push(1);
  });

  negatives.forEach((draw) => {
    features.push(buildFeatureVector(draw, pattern));
    labels.push(0);
  });

  const weights = trainLogisticRegression(features, labels, {
    learningRate: 0.35,
    iterations: 1200,
    lambda: 0.01,
  });

  const weightMap = {
    pattern: weights[1],
    quadrantFreq: weights[2],
    sumRange: weights[3],
    avoidExtremes: weights[4],
    symmetry: weights[5],
    expanded: weights[6],
  };

  const normalized = normalizeWeights(weightMap);

  const outputDir = path.join(__dirname, "..", "public", "model");
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(
    path.join(outputDir, "weights.json"),
    JSON.stringify(normalized, null, 2)
  );

  console.log("Pesos salvos em public/model/weights.json");
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
