import { useEffect, useMemo, useRef, useState } from "react";

const DEFAULT_PATTERN = {
  targetOdd: 3,
  targetLow: 3,
  sumTarget: 180,
  sumTolerance: 25,
  sumMin: 150,
  sumMax: 200,
};

const storageKey = "mega-sena-active-numbers";
const cacheKey = "mega-sena-cache-v1";
const STRATEGIES = [
  {
    id: "pattern",
    label: "Padrao estatistico",
    description: "Frequencia basica, paridade e soma alvo.",
  },
  {
    id: "sumRange",
    label: "Faixa de soma 150-200",
    description: "Seleciona jogos dentro da faixa recorrente.",
  },
  {
    id: "quadrantFreq",
    label: "Quadrantes frequentes",
    description: "Replica a distribuicao Q1-Q4 observada.",
  },
  {
    id: "symmetry",
    label: "Simetria no volante",
    description: "Busca alinhamentos e proximidade por linhas/colunas.",
  },
  {
    id: "avoidExtremes",
    label: "Evitar extremidades",
    description: "Remove dezenas da borda do volante.",
  },
  {
    id: "expanded",
    label: "Jogo ampliado",
    description: "Permite gerar jogos com mais dezenas.",
  },
];

const QUADRANT_FREQUENCY = {
  Q1: 4347,
  Q2: 4429,
  Q3: 4558,
  Q4: 4402,
};
const QUADRANT_TOTAL = Object.values(QUADRANT_FREQUENCY).reduce(
  (sum, value) => sum + value,
  0
);
const QUADRANT_PROPORTION = Object.fromEntries(
  Object.entries(QUADRANT_FREQUENCY).map(([key, value]) => [
    key,
    value / QUADRANT_TOTAL,
  ])
);

const SCORE_WEIGHTS = {
  pattern: 0.4,
  quadrantFreq: 0.3,
  sumRange: 0.2,
  avoidExtremes: 0.05,
  symmetry: 0.03,
  expanded: 0.02,
};
const weightsKey = "mega-sena-model-weights-v1";
const trainingLogKey = "mega-sena-training-log-v1";

const toTwoDigits = (value) => String(value).padStart(2, "0");

const loadCache = () => {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(cacheKey);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const loadModelWeights = () => {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(weightsKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const loadTrainingLog = () => {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(trainingLogKey);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const normalizeWeights = (weights, fallback = SCORE_WEIGHTS) => {
  if (!weights || typeof weights !== "object") return fallback;
  const keys = Object.keys(fallback);
  const cleaned = keys.reduce((acc, key) => {
    const value = Number(weights[key]);
    acc[key] = Number.isFinite(value) && value >= 0 ? value : fallback[key];
    return acc;
  }, {});
  const total = Object.values(cleaned).reduce((sum, value) => sum + value, 0);
  if (total <= 0) return fallback;
  return keys.reduce((acc, key) => {
    acc[key] = cleaned[key] / total;
    return acc;
  }, {});
};

const parseNumbers = (text) => {
  if (!text) return [];
  const parts = text
    .split(/[^0-9]+/)
    .map((value) => parseInt(value, 10))
    .filter((value) => Number.isFinite(value));

  const unique = Array.from(new Set(parts));
  return unique.filter((value) => value >= 1 && value <= 60).sort((a, b) => a - b);
};

const normalizeDraws = (items) =>
  items
    .map((item) => item.dezenas)
    .filter((draw) => Array.isArray(draw) && draw.length === 6);

const countOdd = (numbers) => numbers.filter((n) => n % 2 !== 0).length;
const countLow = (numbers) => numbers.filter((n) => n <= 30).length;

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
  if (!numbers.length) {
    return {
      odd: 0,
      even: 0,
      low: 0,
      high: 0,
      sum: 0,
      quadrants: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 },
    };
  }

  const odd = countOdd(numbers);
  const low = countLow(numbers);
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
  if (!draws.length) return DEFAULT_PATTERN;

  const totals = draws.reduce(
    (acc, draw) => {
      acc.odd += countOdd(draw);
      acc.low += countLow(draw);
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

  const std = Math.sqrt(variance / draws.length) || DEFAULT_PATTERN.sumTolerance;

  return {
    targetOdd: Math.min(Math.max(avgOdd, 0), 6),
    targetLow: Math.min(Math.max(avgLow, 0), 6),
    sumTarget: Math.round(avgSum),
    sumTolerance: Math.round(Math.max(15, Math.min(std, 45))),
    sumMin: DEFAULT_PATTERN.sumMin,
    sumMax: DEFAULT_PATTERN.sumMax,
  };
};

const randomNumber = () => Math.floor(Math.random() * 60) + 1;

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
  const target = Object.keys(quadrants).reduce((acc, key) => {
    acc[key] = QUADRANT_PROPORTION[key] * size;
    return acc;
  }, {});

  return Object.keys(quadrants).reduce(
    (acc, key) => acc + Math.abs(quadrants[key] - target[key]),
    0
  );
};

const scoreGame = (numbers, pattern, size, strategyFlags, weights) => {
  if (!numbers.length) {
    return { total: 0, breakdown: {} };
  }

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
  const expandedScore = size > 6 ? 1 : 0;

  const breakdown = {
    pattern: patternScore,
    quadrantFreq: quadrantScore,
    sumRange: sumRangeScore,
    avoidExtremes: avoidExtremesScore,
    symmetry: symmetryScoreNormalized,
    expanded: expandedScore,
  };

  const total = Object.entries(weights).reduce(
    (acc, [key, weight]) => acc + breakdown[key] * weight,
    0
  );

  return {
    total,
    breakdown,
    meta: {
      oddDiff,
      lowDiff,
      sumDiff,
      sumInRange,
      quadrantDiff,
      quadrantThreshold,
      extremesCount,
      symmetryScore,
    },
  };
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
      weights[j] -= learningRate * (gradients[j] / features.length + reg);
    }
  }

  return weights;
};

const buildFeatureVector = (numbers, pattern, size) => {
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
  const expandedScore = size > 6 ? 1 : 0;

  return [
    patternScore,
    quadrantScore,
    sumRangeScore,
    avoidExtremesScore,
    symmetryScoreNormalized,
    expandedScore,
  ];
};

const randomGame = (size) => {
  const numbers = new Set();
  while (numbers.size < size) {
    numbers.add(Math.floor(Math.random() * 60) + 1);
  }
  return Array.from(numbers).sort((a, b) => a - b);
};

const generateNumbers = (pattern, fixed = [], size, strategyFlags) => {
  const fixedSet = new Set(fixed);
  const maxAttempts = 2500;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const numbers = new Set(fixedSet);

    while (numbers.size < size) {
      const candidate = randomNumber();
      if (strategyFlags.avoidExtremes && isExtremity(candidate)) {
        continue;
      }
      numbers.add(candidate);
    }

    const result = Array.from(numbers).sort((a, b) => a - b);
    const metrics = computeMetrics(result);

    const oddDiff = Math.abs(metrics.odd - pattern.targetOdd);
    const lowDiff = Math.abs(metrics.low - pattern.targetLow);
    const sumDiff = Math.abs(metrics.sum - pattern.sumTarget);
    const sumInRange = metrics.sum >= pattern.sumMin && metrics.sum <= pattern.sumMax;
    const symmetryScore = scoreSymmetry(result);
    const quadrantDiff = quadrantDistance(metrics.quadrants, size);
    const quadrantThreshold = Math.max(2, Math.round(size * 0.35));

    const matchesPattern =
      oddDiff <= 1 && lowDiff <= 1 && sumDiff <= pattern.sumTolerance;
    const matchesSumRange = sumInRange;
    const matchesSymmetry = symmetryScore >= 2;
    const matchesQuadrantFreq = quadrantDiff <= quadrantThreshold;
    const matchesAvoidExtremes = strategyFlags.avoidExtremes
      ? result.every((value) => !isExtremity(value))
      : true;

    const passPattern = !strategyFlags.pattern || matchesPattern;
    const passSumRange = !strategyFlags.sumRange || matchesSumRange;
    const passSymmetry = !strategyFlags.symmetry || matchesSymmetry;
    const passQuadrantFreq = !strategyFlags.quadrantFreq || matchesQuadrantFreq;

    if (
      passPattern &&
      passSumRange &&
      passSymmetry &&
      passQuadrantFreq &&
      matchesAvoidExtremes
    ) {
      return result;
    }
  }

  const fallback = new Set(fixedSet);
  while (fallback.size < size) {
    const candidate = randomNumber();
    if (strategyFlags.avoidExtremes && isExtremity(candidate)) {
      continue;
    }
    fallback.add(candidate);
  }

  return Array.from(fallback).sort((a, b) => a - b);
};

const buildGameWithFixedNumbers = (fixedNumbers, pattern, size, strategyFlags) =>
  generateNumbers(pattern, fixedNumbers, size, strategyFlags);

const intersect = (left, right) => {
  const rightSet = new Set(right);
  return left.filter((value) => rightSet.has(value));
};

const updateActiveNumbers = (active, lastDraw, pattern, size, strategyFlags) => {
  if (active.length !== size || lastDraw.length !== 6) {
    return { next: active, hits: [] };
  }

  const hits = intersect(active, lastDraw);

  if (hits.length === 0) {
    return { next: active, hits };
  }

  if (hits.length >= 4) {
    return { next: active, hits };
  }

  const remaining = active.filter((value) => !hits.includes(value));
  const next = buildGameWithFixedNumbers(remaining, pattern, size, strategyFlags);
  return { next, hits };
};

const normalizeApiContest = (data) => {
  const dezenas = Array.isArray(data.listaDezenas)
    ? data.listaDezenas.map((value) => Number(value)).filter(Boolean)
    : [];
  return {
    numero: data.numero ? Number(data.numero) : null,
    data: data.dataApuracao || "",
    dezenas,
  };
};

const computeCacheSummary = (draws) => {
  if (!draws.length) return null;
  const totals = draws.reduce(
    (acc, draw) => {
      const metrics = computeMetrics(draw);
      acc.sum += metrics.sum;
      acc.odd += metrics.odd;
      acc.low += metrics.low;
      acc.quadrants.Q1 += metrics.quadrants.Q1;
      acc.quadrants.Q2 += metrics.quadrants.Q2;
      acc.quadrants.Q3 += metrics.quadrants.Q3;
      acc.quadrants.Q4 += metrics.quadrants.Q4;
      return acc;
    },
    { sum: 0, odd: 0, low: 0, quadrants: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 } }
  );

  const count = draws.length;
  return {
    count,
    avgSum: Math.round(totals.sum / count),
    avgOdd: Math.round(totals.odd / count),
    avgLow: Math.round(totals.low / count),
    quadrants: totals.quadrants,
  };
};

const MetricRow = ({ label, value }) => (
  <div className="metric-row">
    <span>{label}</span>
    <strong>{value}</strong>
  </div>
);

const MetricsCard = ({ title, numbers }) => {
  const metrics = useMemo(() => computeMetrics(numbers), [numbers]);

  return (
    <div className="card metrics-card">
      <div className="card-title">{title}</div>
      {numbers.length ? (
        <div className="metrics-grid">
          <MetricRow label="Pares" value={metrics.even} />
          <MetricRow label="Impares" value={metrics.odd} />
          <MetricRow label="Baixas" value={metrics.low} />
          <MetricRow label="Altas" value={metrics.high} />
          <MetricRow label="Soma" value={metrics.sum} />
          <MetricRow label="Q1" value={metrics.quadrants.Q1} />
          <MetricRow label="Q2" value={metrics.quadrants.Q2} />
          <MetricRow label="Q3" value={metrics.quadrants.Q3} />
          <MetricRow label="Q4" value={metrics.quadrants.Q4} />
        </div>
      ) : (
        <p className="helper">Informe dezenas para ver as metricas.</p>
      )}
    </div>
  );
};

const MetricsLine = ({ title, numbers }) => {
  const metrics = useMemo(() => computeMetrics(numbers), [numbers]);

  if (!numbers.length) {
    return (
      <div className="metrics-line">
        <span className="metrics-line-title">{title}</span>
        <span className="metrics-line-muted">sem dezenas</span>
      </div>
    );
  }

  return (
    <div className="metrics-line">
      <span className="metrics-line-title">{title}</span>
      <span>
        <strong>{metrics.odd}</strong>I/<strong>{metrics.even}</strong>P
      </span>
      <span className="dot" aria-hidden="true" />
      <span>
        <strong>{metrics.low}</strong>B/<strong>{metrics.high}</strong>A
      </span>
      <span className="dot" aria-hidden="true" />
      <span>
        Soma <strong>{metrics.sum}</strong>
      </span>
      <span className="dot" aria-hidden="true" />
      <span>
        Q <strong>{metrics.quadrants.Q1}</strong>
        {metrics.quadrants.Q2}
        {metrics.quadrants.Q3}
        {metrics.quadrants.Q4}
      </span>
    </div>
  );
};

const NumbersBadge = ({ numbers, highlightExtremes = false }) => (
  <div className="numbers-badges">
    {numbers.map((value) => (
      <span
        key={value}
        className={`badge ${highlightExtremes && isExtremity(value) ? "badge-extreme" : ""}`}
      >
        {toTwoDigits(value)}
      </span>
    ))}
  </div>
);

const VolanteGrid = ({ numbers }) => {
  const selected = new Set(numbers);
  return (
    <div className="volante">
      {Array.from({ length: 60 }).map((_, index) => {
        const value = index + 1;
        const isSelected = selected.has(value);
        return (
          <div
            key={value}
            className={`volante-cell ${isSelected ? "selected" : ""}`}
          >
            {toTwoDigits(value)}
          </div>
        );
      })}
    </div>
  );
};

export default function App() {
  const [lastDrawInput, setLastDrawInput] = useState("");
  const [gamesCount, setGamesCount] = useState(3);
  const [numbersPerGame, setNumbersPerGame] = useState(6);
  const historyDrawerKey = "mega-sena-history-drawer-open";
  const advancedDrawerKey = "mega-sena-advanced-drawer-open";
  const [generatedGames, setGeneratedGames] = useState([]);
  const [showGeneratedModal, setShowGeneratedModal] = useState(false);
  const [modalGameIndex, setModalGameIndex] = useState(0);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(() => {
    try {
      return localStorage.getItem(historyDrawerKey) === "true";
    } catch {
      return false;
    }
  });
  const [showAdvancedDrawer, setShowAdvancedDrawer] = useState(() => {
    try {
      return localStorage.getItem(advancedDrawerKey) === "true";
    } catch {
      return false;
    }
  });
  const [activeNumbers, setActiveNumbers] = useState(() => {
    const stored = localStorage.getItem(storageKey);
    return stored ? parseNumbers(stored) : [];
  });
  const [suggestedNumbers, setSuggestedNumbers] = useState([]);
  const [statusMessage, setStatusMessage] = useState("");
  const [showToast, setShowToast] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [apiInfo, setApiInfo] = useState(null);
  const [apiLoading, setApiLoading] = useState(false);
  const [trainingWeights, setTrainingWeights] = useState(false);
  const [cacheSize, setCacheSize] = useState(10);
  const [cache, setCache] = useState(() => loadCache());
  const [weightSource, setWeightSource] = useState("manual");
  const [modelWeights, setModelWeights] = useState(() => loadModelWeights());
  const [modelWeightsInput, setModelWeightsInput] = useState(() => {
    const loaded = loadModelWeights();
    return loaded ? JSON.stringify(loaded, null, 2) : "";
  });
  const [trainingLog, setTrainingLog] = useState(() => loadTrainingLog());
  const lastGameSyncRef = useRef("");
  const [selectedStrategies, setSelectedStrategies] = useState({
    pattern: true,
    sumRange: true,
    quadrantFreq: false,
    symmetry: false,
    avoidExtremes: false,
    expanded: false,
  });

  const lastDraw = useMemo(() => parseNumbers(lastDrawInput), [lastDrawInput]);
  const apiDraw = useMemo(
    () => (apiInfo?.dezenas?.length ? apiInfo.dezenas.map((n) => Number(n)) : []),
    [apiInfo]
  );
  const recentDraws = useMemo(() => normalizeDraws(cache), [cache]);
  const pattern = useMemo(() => {
    const base = recentDraws.length ? recentDraws : [];
    return computePattern(base);
  }, [recentDraws]);

  const cacheSummary = useMemo(
    () => computeCacheSummary(cache.map((item) => item.dezenas)),
    [cache]
  );

  const size = selectedStrategies.expanded ? Math.min(Math.max(numbersPerGame, 7), 10) : 6;
  const strategyFlags = useMemo(
    () => ({
      pattern: selectedStrategies.pattern,
      sumRange: selectedStrategies.sumRange,
      quadrantFreq: selectedStrategies.quadrantFreq,
      symmetry: selectedStrategies.symmetry,
      avoidExtremes: selectedStrategies.avoidExtremes,
    }),
    [selectedStrategies]
  );

  useEffect(() => {
    if (activeNumbers.length) {
      localStorage.setItem(storageKey, activeNumbers.join(", "));
    }
  }, [activeNumbers]);

  useEffect(() => {
    setSuggestedNumbers([]);
  }, [activeNumbers]);

  useEffect(() => {
    const parsedLast = parseNumbers(lastDrawInput);
    const current = activeNumbers.join(", ");
    if (!lastDrawInput.trim()) {
      if (activeNumbers.length) {
        setActiveNumbers([]);
      }
      lastGameSyncRef.current = "";
      return;
    }
    if (parsedLast.length === 6) {
      const nextValue = parsedLast.join(", ");
      if (current !== nextValue && lastGameSyncRef.current !== nextValue) {
        setActiveNumbers(parsedLast);
        lastGameSyncRef.current = nextValue;
        setStatusMessage("Ultimo jogo atualizado e aplicado ao jogo ativo.");
      }
    }
  }, [lastDrawInput, activeNumbers]);

  useEffect(() => {
    if (cache.length) {
      localStorage.setItem(cacheKey, JSON.stringify(cache));
    }
  }, [cache]);

  useEffect(() => {
    if (!statusMessage) return;
    setShowToast(true);
    const timer = setTimeout(() => setShowToast(false), 4200);
    return () => clearTimeout(timer);
  }, [statusMessage]);

  useEffect(() => {
    if (!showMoreMenu) return;

    const handleClickOutside = () => {
      setShowMoreMenu(false);
    };

    window.addEventListener("click", handleClickOutside);
    return () => window.removeEventListener("click", handleClickOutside);
  }, [showMoreMenu]);

  useEffect(() => {
    if (trainingLog.length) {
      localStorage.setItem(trainingLogKey, JSON.stringify(trainingLog));
    }
  }, [trainingLog]);

  useEffect(() => {
    try {
      localStorage.setItem(historyDrawerKey, String(showHistoryDrawer));
    } catch {
      // ignore
    }
  }, [showHistoryDrawer, historyDrawerKey]);

  useEffect(() => {
    try {
      localStorage.setItem(advancedDrawerKey, String(showAdvancedDrawer));
    } catch {
      // ignore
    }
  }, [showAdvancedDrawer, advancedDrawerKey]);

  useEffect(() => {
    if (!showHistoryDrawer && !showAdvancedDrawer) return;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setShowHistoryDrawer(false);
        setShowAdvancedDrawer(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showHistoryDrawer, showAdvancedDrawer]);

  const handleGenerate = () => {
    const count = Number(gamesCount) || 1;
    const nextGames = Array.from({ length: Math.min(Math.max(count, 1), 12) }).map(() =>
      generateNumbers(pattern, [], size, strategyFlags)
    );
    setGeneratedGames(nextGames);
    setStatusMessage(`Jogos gerados: ${nextGames.length}.`);
  };

  const handleLoadCache = () => {
    if (!cache.length) {
      setStatusMessage("Sem cache local para carregar.");
      return;
    }
    setStatusMessage(`Historico recente carregado do cache (${cache.length}).`);
  };

  const handleFetchLatest = async () => {
    setApiLoading(true);
    try {
      const response = await fetch("/api/megasena");
      if (!response.ok) {
        throw new Error(`Falha na API: ${response.status}`);
      }
      const data = await response.json();
      const normalized = normalizeApiContest(data);
      setApiInfo({
        concurso: normalized.numero ? String(normalized.numero) : "",
        dataApuracao: normalized.data,
        dezenas: normalized.dezenas,
      });

      const safeSize = Math.min(Math.max(Number(cacheSize) || 1, 1), 30);
      const latestNumber = normalized.numero;
      if (latestNumber) {
        const targets = Array.from({ length: safeSize }).map(
          (_, index) => latestNumber - index
        );
        const responses = await Promise.all(
          targets.map(async (numero) => {
            const res = await fetch(`/api/megasena/${numero}`);
            if (!res.ok) return null;
            const payload = await res.json();
            return normalizeApiContest(payload);
          })
        );
        const freshCache = responses
          .filter((item) => item && item.dezenas.length === 6)
          .sort((a, b) => b.numero - a.numero);

        if (freshCache.length) {
          setCache(freshCache);
          setStatusMessage(
            `API atualizada e cache local salvo (${freshCache.length} concursos).`
          );
        } else {
          setStatusMessage("API atualizada, mas cache nao foi preenchido.");
        }
      } else {
        setStatusMessage("API atualizada, mas nao foi possivel ler o concurso.");
      }
    } catch (error) {
      setStatusMessage("Nao foi possivel acessar a API da Mega-Sena.");
    } finally {
      setApiLoading(false);
    }
  };

  const handleApplyStrategy = () => {
    if (!apiDraw.length) {
      setStatusMessage("Atualize via API para validar acertos.");
      return;
    }
    const { next, hits } = updateActiveNumbers(
      activeNumbers,
      apiDraw,
      pattern,
      size,
      strategyFlags
    );

    if (hits.length === 0) {
      setStatusMessage("Nenhum acerto. Mantendo as mesmas dezenas.");
      setSuggestedNumbers([]);
      return;
    }

    if (hits.length >= 4) {
      setStatusMessage(
        `Acertos fortes (${hits.length}). Mantendo as mesmas dezenas por estrategia.`
      );
      setSuggestedNumbers([]);
      return;
    }

    setSuggestedNumbers(next);
    setStatusMessage(
      `Acertos parciais (${hits.length}). Substituindo somente as dezenas repetidas.`
    );
  };

  const hits = useMemo(() => intersect(activeNumbers, apiDraw), [activeNumbers, apiDraw]);
  const activeWeights = useMemo(
    () => (weightSource === "model" ? normalizeWeights(modelWeights) : SCORE_WEIGHTS),
    [weightSource, modelWeights]
  );
  const rankedGames = useMemo(() => {
    if (!generatedGames.length) return [];
    return generatedGames
      .map((game, index) => ({
        index,
        game,
        score: scoreGame(game, pattern, size, strategyFlags, activeWeights),
      }))
      .sort((a, b) => b.score.total - a.score.total);
  }, [generatedGames, pattern, size, strategyFlags, activeWeights]);

  const handleModelWeightsSave = () => {
    try {
      const parsed = JSON.parse(modelWeightsInput);
      const normalized = normalizeWeights(parsed);
      setModelWeights(normalized);
      localStorage.setItem(weightsKey, JSON.stringify(normalized));
      setStatusMessage("Pesos da rede neural atualizados.");
    } catch (error) {
      setStatusMessage("JSON de pesos invalido.");
    }
  };

  const handleTrainNow = () => {
    if (!cache.length) {
      setStatusMessage("Atualize via API para treinar com dados recentes.");
      return;
    }
    setTrainingWeights(true);
    try {
      const draws = cache.map((item) => item.dezenas).filter((draw) => draw.length === 6);
      const sample = draws.slice(0, Math.min(draws.length, cacheSize));
      if (sample.length < 20) {
        setStatusMessage("Cache insuficiente para treino (minimo 20 concursos).");
        setTrainingWeights(false);
        return;
      }
      const pattern = computePattern(sample);
      const trainingMeta = {
        date: new Date().toISOString(),
        totalDraws: sample.length,
        negatives: sample.length * 2,
        learningRate: 0.35,
        iterations: 800,
        lambda: 0.01,
        latestConcurso: cache[0]?.numero || null,
      };
      const features = [];
      const labels = [];

      sample.forEach((draw) => {
        features.push(buildFeatureVector(draw, pattern, 6));
        labels.push(1);
      });

      const negativesCount = sample.length * 2;
      for (let i = 0; i < negativesCount; i += 1) {
        const draw = randomGame(6);
        features.push(buildFeatureVector(draw, pattern, 6));
        labels.push(0);
      }

      const weights = trainLogisticRegression(features, labels, {
        learningRate: trainingMeta.learningRate,
        iterations: trainingMeta.iterations,
        lambda: trainingMeta.lambda,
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
      setModelWeights(normalized);
      setModelWeightsInput(JSON.stringify(normalized, null, 2));
      localStorage.setItem(weightsKey, JSON.stringify(normalized));
      setTrainingLog((prev) => [trainingMeta, ...prev].slice(0, 10));
      setWeightSource("model");
      setStatusMessage("Treino concluido. Pesos atualizados pela rede neural.");
    } catch (error) {
      setStatusMessage("Falha ao treinar pesos com o cache atual.");
    } finally {
      setTrainingWeights(false);
    }
  };

  const handleLoadModelFile = async () => {
    try {
      const response = await fetch(`/model/weights.json?ts=${Date.now()}`);
      if (!response.ok) {
        throw new Error("Arquivo de pesos nao encontrado.");
      }
      const data = await response.json();
      const normalized = normalizeWeights(data);
      setModelWeights(normalized);
      setModelWeightsInput(JSON.stringify(normalized, null, 2));
      localStorage.setItem(weightsKey, JSON.stringify(normalized));
      setWeightSource("model");
      setStatusMessage("Pesos carregados do modelo.");
    } catch (error) {
      setStatusMessage("Nao foi possivel carregar os pesos do modelo.");
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-title">
          <div className="brand">Mega-Sena</div>
        </div>

        <div className="topbar-kpis" aria-label="Resumo">
          <span>
            Concurso <strong>{apiInfo?.concurso || "-"}</strong>
          </span>
          <span className="dot" aria-hidden="true" />
          <span>
            Cache <strong>{cache.length}</strong>
          </span>
          <span className="dot" aria-hidden="true" />
          <span>
            Acertos <strong>{hits.length}</strong>
          </span>
          <span className="dot" aria-hidden="true" />
          <span>
            Padrao <strong>{pattern.targetOdd}I/{pattern.targetLow}B</strong>
          </span>
          <span className="dot" aria-hidden="true" />
          <span>
            Soma <strong>{pattern.sumTarget}±{pattern.sumTolerance}</strong>
          </span>
        </div>

        <div className="topbar-actions">
          <button
            className={showHistoryDrawer ? "primary" : "ghost"}
            onClick={() => setShowHistoryDrawer((prev) => !prev)}
          >
            Historico
          </button>
          <button
            className={showAdvancedDrawer ? "primary" : "ghost"}
            onClick={() => setShowAdvancedDrawer((prev) => !prev)}
          >
            Avancado
          </button>
          <button className="ghost" onClick={handleFetchLatest} disabled={apiLoading}>
            {apiLoading ? "Atualizando..." : "Atualizar"}
          </button>
          <button className="primary" onClick={handleGenerate}>
            Gerar
          </button>
          <button
            className="ghost"
            onClick={() => {
              if (!generatedGames.length) return;
              setModalGameIndex(0);
              setShowGeneratedModal(true);
            }}
            disabled={!generatedGames.length}
          >
            Jogos
          </button>
        </div>
      </header>

      <main className="dashboard">
        <section className="panel panel-controls">
          <div className="card">
            <div className="card-title">Controles</div>

            <label className="field">
              <span>Ultimo jogo (seu)</span>
              <input
                type="text"
                value={lastDrawInput}
                onChange={(event) => setLastDrawInput(event.target.value)}
                placeholder="Ex: 17, 29, 32, 36, 45, 48"
              />
            </label>

            <div className="split">
              <label className="field">
                <span>Cache (ultimos)</span>
                <input
                  type="number"
                  min="1"
                  max="30"
                  value={cacheSize}
                  onChange={(event) => setCacheSize(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Jogos</span>
                <input
                  type="number"
                  min="1"
                  max="12"
                  value={gamesCount}
                  onChange={(event) => setGamesCount(event.target.value)}
                />
              </label>
            </div>

            {selectedStrategies.expanded && (
              <label className="field">
                <span>Dezenas (7 a 10)</span>
                <input
                  type="number"
                  min="7"
                  max="10"
                  value={numbersPerGame}
                  onChange={(event) => setNumbersPerGame(event.target.value)}
                />
              </label>
            )}

            <div className="divider" />

            <div className="card-title">Estrategias</div>
            <div className="strategy-group">
              {STRATEGIES.map((strategy) => (
                <button
                  key={strategy.id}
                  type="button"
                  className={`strategy-button ${
                    selectedStrategies[strategy.id] ? "active" : ""
                  }`}
                  onClick={() =>
                    setSelectedStrategies((prev) => ({
                      ...prev,
                      [strategy.id]: !prev[strategy.id],
                    }))
                  }
                >
                  <span>{strategy.label}</span>
                  <small>{strategy.description}</small>
                </button>
              ))}
            </div>
            <p className="helper">Extremidades: 01-10, 51-60, colunas 1 e 10.</p>

            <div className="card subtle-card">
              <div className="card-title">Ranking (avancado)</div>
              <p className="helper">
                Pesos e treino foram movidos para o painel "Avancado".
              </p>
              <div className="actions">
                <button className="ghost" onClick={() => setShowAdvancedDrawer(true)}>
                  Abrir avancado
                </button>
              </div>
            </div>

            <div className="actions">
              <div className="menu-wrap">
                <button
                  className={showMoreMenu ? "primary" : "ghost"}
                  onClick={(event) => {
                    event.stopPropagation();
                    setShowMoreMenu((prev) => !prev);
                  }}
                >
                  Mais
                </button>

                {showMoreMenu ? (
                  <div
                    className="menu"
                    role="menu"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      className="menu-item"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        handleLoadCache();
                      }}
                    >
                      Carregar do cache
                    </button>
                    <button
                      className="menu-item"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        handleApplyStrategy();
                      }}
                    >
                      Aplicar estrategia
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-title">Jogos</div>

            <div className="game-row">
              <span className="game-row-label">Ativo</span>
              {activeNumbers.length ? (
                <NumbersBadge numbers={activeNumbers} />
              ) : (
                <span className="helper">-</span>
              )}
            </div>

            <div className="game-row">
              <span className="game-row-label">Sug.</span>
              {suggestedNumbers.length ? (
                <>
                  <NumbersBadge numbers={suggestedNumbers} />
                  <button
                    className="ghost"
                    onClick={() => {
                      setActiveNumbers(suggestedNumbers);
                      setSuggestedNumbers([]);
                      setStatusMessage("Jogo sugerido aplicado como jogo ativo.");
                    }}
                  >
                    Aplicar
                  </button>
                </>
              ) : (
                <span className="helper">-</span>
              )}
            </div>

            {hits.length > 0 ? (
              <p className="helper">Acertos no ultimo sorteio: {hits.join(", ")}</p>
            ) : null}

            <div className="divider" />

            <div className="status-row">
              <span>Gerados</span>
              <strong>{generatedGames.length}</strong>
            </div>

            <div className="actions">
              <button
                className="ghost"
                onClick={() => {
                  if (!generatedGames.length) return;
                  setModalGameIndex(0);
                  setShowGeneratedModal(true);
                }}
                disabled={!generatedGames.length}
              >
                Ver jogos
              </button>
            </div>
          </div>

        </section>

        <section className="panel panel-analytics">
          <div className="card">
            <div className="card-title">Metricas</div>
            <div className="metrics-stack">
              <MetricsLine title="API" numbers={apiDraw} />
              <MetricsLine title="Ativo" numbers={activeNumbers} />
              <MetricsLine title="Anterior" numbers={lastDraw} />
            </div>
          </div>

          <div className="card">
            <div className="card-title">Dados</div>

            <div className="data-rows">
              <div className="data-row">
                <span className="data-label">Concurso</span>
                <strong className="data-value">{apiInfo?.concurso || "-"}</strong>
                <span className="dot" aria-hidden="true" />
                <span className="data-label">Data</span>
                <strong className="data-value">{apiInfo?.dataApuracao || "-"}</strong>
              </div>

              <div className="data-row">
                <span className="data-label">Cache</span>
                <strong className="data-value">{cache.length}</strong>
                <span className="dot" aria-hidden="true" />
                <span className="data-label">Medias</span>
                {cacheSummary ? (
                  <strong className="data-value">
                    soma {cacheSummary.avgSum} • I {cacheSummary.avgOdd} • B {cacheSummary.avgLow}
                  </strong>
                ) : (
                  <span className="helper">-</span>
                )}
              </div>
            </div>

            {apiInfo?.dezenas?.length ? (
              <div className="data-badges">
                <NumbersBadge numbers={apiInfo.dezenas.map((n) => Number(n))} />
              </div>
            ) : null}
          </div>

        </section>
      </main>

      {showToast && statusMessage ? (
        <div className="toast" role="status" aria-live="polite">
          <span>{statusMessage}</span>
          <button className="toast-close" onClick={() => setShowToast(false)}>
            Fechar
          </button>
        </div>
      ) : null}

      {showHistoryDrawer && (
        <div
          className="drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Historico de concursos"
          onClick={() => setShowHistoryDrawer(false)}
        >
          <aside className="drawer" onClick={(event) => event.stopPropagation()}>
            <div className="drawer-header">
              <div>
                <div className="mini-title">Historico</div>
                <div className="drawer-title">Concursos no cache</div>
              </div>
              <button className="ghost" onClick={() => setShowHistoryDrawer(false)}>
                Fechar
              </button>
            </div>

            <div className="drawer-body">
              {cache.length ? (
                <div className="history-list">
                  {cache.map((item) => (
                    <div key={item.numero} className="history-item">
                      <div className="history-meta">
                        <span>Concurso {item.numero}</span>
                        <strong>{item.data || "-"}</strong>
                      </div>
                      <NumbersBadge numbers={item.dezenas} highlightExtremes />
                      <div className="history-meta">
                        <span>Extremidades</span>
                        <strong>{item.dezenas.filter(isExtremity).length}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="helper">Sem historico. Atualize via API.</p>
              )}
            </div>
          </aside>
        </div>
      )}

      {showAdvancedDrawer && (
        <div
          className="drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Painel avancado"
          onClick={() => setShowAdvancedDrawer(false)}
        >
          <aside className="drawer" onClick={(event) => event.stopPropagation()}>
            <div className="drawer-header">
              <div>
                <div className="mini-title">Avancado</div>
                <div className="drawer-title">Pesos + treino</div>
              </div>
              <button className="ghost" onClick={() => setShowAdvancedDrawer(false)}>
                Fechar
              </button>
            </div>

            <div className="drawer-body">
              <div className="card subtle-card">
                <div className="card-title">Pesos do ranking</div>
                <div className="actions">
                  <button
                    className={weightSource === "manual" ? "primary" : "ghost"}
                    onClick={() => setWeightSource("manual")}
                  >
                    Manual
                  </button>
                  <button
                    className={weightSource === "model" ? "primary" : "ghost"}
                    onClick={() => setWeightSource("model")}
                  >
                    Rede neural
                  </button>
                </div>

                {weightSource === "model" ? (
                  <>
                    <label className="field">
                      <span>Pesos (JSON)</span>
                      <textarea
                        rows={7}
                        value={modelWeightsInput}
                        onChange={(event) => setModelWeightsInput(event.target.value)}
                        placeholder='{"pattern":0.4,"quadrantFreq":0.3,"sumRange":0.2,"avoidExtremes":0.05,"symmetry":0.03,"expanded":0.02}'
                      />
                    </label>
                    <div className="actions">
                      <button className="ghost" onClick={handleModelWeightsSave}>
                        Aplicar pesos
                      </button>
                      <button className="ghost" onClick={handleLoadModelFile}>
                        Carregar do modelo
                      </button>
                      <button
                        className="ghost"
                        onClick={handleTrainNow}
                        disabled={trainingWeights}
                      >
                        {trainingWeights ? "Treinando..." : "Treinar agora"}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="helper">
                    Pesos fixos: padrao 40%, quadrantes 30%, soma 20%, demais 10%.
                  </p>
                )}

                {trainingLog.length ? (
                  <div className="training-log">
                    <div className="card-title">Ultimos treinos</div>
                    <div className="training-list">
                      {trainingLog.map((entry, index) => (
                        <div key={`${entry.date}-${index}`} className="training-item">
                          <div className="training-meta">
                            <span>{new Date(entry.date).toLocaleString()}</span>
                            <strong>
                              {entry.totalDraws} concursos • {entry.negatives} negativos
                            </strong>
                          </div>
                          <div className="training-meta">
                            <span>
                              lr {entry.learningRate} • iter {entry.iterations} • lambda{" "}
                              {entry.lambda}
                            </span>
                            <strong>Ultimo {entry.latestConcurso || "-"}</strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </aside>
        </div>
      )}

      {showGeneratedModal && (
        <div
          className="modal-backdrop"
          onClick={() => setShowGeneratedModal(false)}
        >
          <div
            className="modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <p className="eyebrow">Jogos gerados</p>
                <h2>Escolha um jogo para ativar</h2>
              </div>
              <button
                className="ghost"
                onClick={() => setShowGeneratedModal(false)}
              >
                Fechar
              </button>
            </div>
            {generatedGames.length ? (
              <div className="modal-body">
                <div className="modal-preview">
                  <div className="card-title">
                    Visualizacao no volante (Jogo {modalGameIndex + 1})
                  </div>
                  <VolanteGrid numbers={generatedGames[modalGameIndex]} />
                  <NumbersBadge numbers={generatedGames[modalGameIndex]} />
                  {rankedGames.length ? (
                    <div className="rank-card">
                      <div className="rank-title">Potencial estimado</div>
                      <div className="rank-score">
                        {Math.round(
                          rankedGames.find((item) => item.index === modalGameIndex)
                            ?.score.total * 100 || 0
                        )}
                        %
                      </div>
                      <p className="helper">
                        Baseado nos pesos definidos (padrao, quadrantes e soma).
                      </p>
                    </div>
                  ) : null}
                </div>
                <div className="modal-list">
                  {rankedGames.length ? (
                    <div className="rank-list">
                      {rankedGames.map((item, rank) => (
                        <button
                          key={item.index}
                          className={`rank-item ${
                            modalGameIndex === item.index ? "active" : ""
                          }`}
                          onClick={() => setModalGameIndex(item.index)}
                        >
                          <div className="rank-header">
                            <strong>
                              #{rank + 1} • Jogo {item.index + 1}
                            </strong>
                            <span>Score {Math.round(item.score.total * 100)}%</span>
                          </div>
                          <NumbersBadge numbers={item.game} />
                          <div className="rank-details">
                            <span>
                              Padrao {Math.round(item.score.breakdown.pattern * 100)}%
                            </span>
                            <span>
                              Quadrantes{" "}
                              {Math.round(item.score.breakdown.quadrantFreq * 100)}%
                            </span>
                            <span>
                              Soma {Math.round(item.score.breakdown.sumRange * 100)}%
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <div className="actions">
                    <button
                      className="primary"
                      onClick={() => {
                        setActiveNumbers(generatedGames[modalGameIndex]);
                        setShowGeneratedModal(false);
                      }}
                    >
                      Usar jogo selecionado
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="helper">Sem jogos para exibir.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
