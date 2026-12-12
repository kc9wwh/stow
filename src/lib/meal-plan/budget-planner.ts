import { calculateMealPlanPricing } from "@/lib/pricing/engine";
import type {
  MealPlanPricingResult,
  PricingCanonicalIngredient,
  PricingMealInput,
  PricingPantryItem,
  PricingRecipeIngredientInput,
  PricingStoreItem,
} from "@/lib/pricing/types";

export type BudgetBasis = "checkout" | "amortized";
export type BudgetPlanMode = "add" | "replace";
export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack";

export interface BudgetPlannerRecipeCandidate {
  id: string;
  title: string;
  baseServings: number;
  tags: string[];
  averageStars: number | null;
  ratingCount: number;
  wouldMakeAgainPct: number | null;
  ingredients: PricingRecipeIngredientInput[];
}

export interface BudgetPlannerExistingMeal {
  recipeId: string;
  dayOfWeek: number;
  mealInput: PricingMealInput;
}

export interface GenerateBudgetPlanInput {
  candidates: BudgetPlannerRecipeCandidate[];
  existingMeals?: BudgetPlannerExistingMeal[];
  canonicalIngredients: PricingCanonicalIngredient[];
  storeItems: PricingStoreItem[];
  pantryItems: PricingPantryItem[];
  targetBudgetCents: number;
  budgetBasis?: BudgetBasis;
  mealCount?: number;
  servingsPerMeal?: number | null;
  mode?: BudgetPlanMode;
  pantryFirst?: boolean;
  preferTopRated?: boolean;
}

export interface BudgetSuggestionItem {
  recipeId: string;
  recipeTitle: string;
  baseServings: number;
  servingsOverride: number | null;
  effectiveServings: number;
  dayOfWeek: number;
  mealSlot: MealSlot;
  standaloneCheckoutCents: number;
  standaloneAmortizedCents: number;
  unpricedCount: number;
  pantryCoveredCount: number;
  totalIngredientCount: number;
  averageStars: number | null;
  ratingCount: number;
}

export interface BudgetPlanGenerationResult {
  status: "within_budget" | "partial_within_budget" | "over_budget" | "no_recipes";
  budgetBasis: BudgetBasis;
  mode: BudgetPlanMode;
  targetBudgetCents: number;
  requestedMealCount: number;
  suggestions: BudgetSuggestionItem[];
  projectedPricing: MealPlanPricingResult;
  suggestionsOnlyPricing: MealPlanPricingResult;
  standaloneSumCheckoutCents: number;
  standaloneSumAmortizedCents: number;
  pooledSavingsCents: number;
  remainingBudgetCents: number;
  closestFullPlanCostCents: number | null;
  message: string;
}

interface ScoredCandidate {
  candidate: BudgetPlannerRecipeCandidate;
  mealInput: PricingMealInput;
  servingsOverride: number | null;
  effectiveServings: number;
  standaloneCheckoutCents: number;
  standaloneAmortizedCents: number;
  standaloneMetricCents: number;
  pantryCoveredCount: number;
  unpricedCount: number;
  totalIngredientCount: number;
  pantryRatio: number;
  isSideOnly: boolean;
  inferredSlot: MealSlot;
  baseUtility: number;
}

interface SearchState {
  indices: number[];
  pricing: MealPlanPricingResult;
  metricCents: number;
  score: number;
}

const SIDE_TAGS = new Set(["side", "sides", "appetizer", "condiment", "sauce"]);
const MAIN_TAGS = new Set([
  "dinner",
  "main",
  "entree",
  "pasta",
  "skillet",
  "weeknight",
  "family-favorite",
  "meal-kit",
  "one-pot",
  "high-protein",
  "mexican",
  "seafood",
  "bowls",
]);

function inferMealSlot(tags: string[]): MealSlot {
  const lower = tags.map((t) => t.trim().toLowerCase());
  if (lower.includes("breakfast") || lower.includes("brunch")) return "breakfast";
  if (lower.includes("lunch")) return "lunch";
  if (lower.includes("snack")) return "snack";
  return "dinner";
}

function isSideOnlyRecipe(tags: string[]): boolean {
  const lower = tags.map((t) => t.trim().toLowerCase());
  const hasSide = lower.some((t) => SIDE_TAGS.has(t));
  const hasMain = lower.some((t) => MAIN_TAGS.has(t));
  return hasSide && !hasMain;
}

export function getBudgetMetricCents(
  pricing: MealPlanPricingResult,
  basis: BudgetBasis
): number {
  return basis === "amortized"
    ? pricing.amortizedTotalCents
    : pricing.estimatedCheckoutCents;
}

export function assignDayIndices(
  count: number,
  occupiedDays: number[] = []
): number[] {
  const occupiedCounts = new Map<number, number>();
  for (let d = 0; d < 7; d++) occupiedCounts.set(d, 0);
  for (const d of occupiedDays) {
    if (d >= 0 && d <= 6) {
      occupiedCounts.set(d, (occupiedCounts.get(d) ?? 0) + 1);
    }
  }

  const assigned: number[] = [];
  for (let i = 0; i < count; i++) {
    let bestDay = 0;
    let bestLoad = Infinity;
    for (let d = 0; d < 7; d++) {
      const load = occupiedCounts.get(d) ?? 0;
      if (load < bestLoad) {
        bestLoad = load;
        bestDay = d;
      }
    }
    assigned.push(bestDay);
    occupiedCounts.set(bestDay, (occupiedCounts.get(bestDay) ?? 0) + 1);
  }
  return assigned;
}

export function generateBudgetMealPlan(
  input: GenerateBudgetPlanInput
): BudgetPlanGenerationResult {
  const budgetBasis: BudgetBasis = input.budgetBasis ?? "checkout";
  const mode: BudgetPlanMode = input.mode ?? "replace";
  const mealCount = Math.max(1, Math.min(14, Math.floor(input.mealCount ?? 3)));
  const pantryFirst = input.pantryFirst !== false;
  const preferTopRated = input.preferTopRated !== false;
  const targetBudgetCents = Math.max(0, Math.round(input.targetBudgetCents));

  const existingMeals = mode === "add" ? (input.existingMeals ?? []) : [];
  const existingMealInputs = existingMeals.map((m) => m.mealInput);
  const existingRecipeIds = new Set(existingMeals.map((m) => m.recipeId));

  const basePricing = calculateMealPlanPricing({
    meals: existingMealInputs,
    canonicalIngredients: input.canonicalIngredients,
    storeItems: input.storeItems,
    pantryItems: input.pantryItems,
  });

  if (input.candidates.length === 0) {
    return {
      status: "no_recipes",
      budgetBasis,
      mode,
      targetBudgetCents,
      requestedMealCount: mealCount,
      suggestions: [],
      projectedPricing: basePricing,
      suggestionsOnlyPricing: calculateMealPlanPricing({
        meals: [],
        canonicalIngredients: input.canonicalIngredients,
        storeItems: input.storeItems,
        pantryItems: input.pantryItems,
      }),
      standaloneSumCheckoutCents: 0,
      standaloneSumAmortizedCents: 0,
      pooledSavingsCents: 0,
      remainingBudgetCents: targetBudgetCents - getBudgetMetricCents(basePricing, budgetBasis),
      closestFullPlanCostCents: null,
      message: "No saved recipes found in your catalog. Import or create recipes first.",
    };
  }

  // Prefer recipes not already in the current week when mode === "add"
  const unusedCandidates =
    mode === "add"
      ? input.candidates.filter((c) => !existingRecipeIds.has(c.id))
      : input.candidates;
  const eligibleRaw = unusedCandidates.length > 0 ? unusedCandidates : input.candidates;

  const scoredAll: ScoredCandidate[] = eligibleRaw.map((c) => {
    const baseServings = c.baseServings > 0 ? c.baseServings : 4;
    const desiredServings =
      input.servingsPerMeal && input.servingsPerMeal > 0
        ? Math.round(input.servingsPerMeal)
        : baseServings;
    const servingsOverride = desiredServings !== baseServings ? desiredServings : null;
    const mealInput: PricingMealInput = {
      recipeId: c.id,
      recipeTitle: c.title,
      baseServings,
      servingsOverride,
      ingredients: c.ingredients,
    };

    const standalone = calculateMealPlanPricing({
      meals: [mealInput],
      canonicalIngredients: input.canonicalIngredients,
      storeItems: input.storeItems,
      pantryItems: input.pantryItems,
    });

    const totalIngredientCount = c.ingredients.filter((i) => !i.isOptional).length;
    const pantryCoveredCount =
      standalone.pantryCoveredItems.length + standalone.runningLowItems.length;
    const pricedOrCovered =
      standalone.itemsToBuy.length + pantryCoveredCount + standalone.unpricedCount;
    const pantryRatio = pricedOrCovered > 0 ? pantryCoveredCount / pricedOrCovered : 0;

    const standaloneMetricCents = getBudgetMetricCents(standalone, budgetBasis);
    const sideOnly = isSideOnlyRecipe(c.tags);

    let utility = 0;
    if (pantryFirst) {
      utility += pantryRatio * 600 + pantryCoveredCount * 40;
    }
    if (preferTopRated && c.averageStars !== null) {
      utility += (c.averageStars - 3) * 280;
      if (c.wouldMakeAgainPct !== null) {
        utility += (c.wouldMakeAgainPct - 50) * 2;
      }
    }
    if (sideOnly) {
      utility -= 350;
    }
    utility -= standalone.unpricedCount * 220;

    return {
      candidate: c,
      mealInput,
      servingsOverride,
      effectiveServings: desiredServings,
      standaloneCheckoutCents: standalone.estimatedCheckoutCents,
      standaloneAmortizedCents: standalone.amortizedTotalCents,
      standaloneMetricCents,
      pantryCoveredCount,
      unpricedCount: standalone.unpricedCount,
      totalIngredientCount,
      pantryRatio,
      isSideOnly: sideOnly,
      inferredSlot: inferMealSlot(c.tags),
      baseUtility: utility,
    };
  });

  // Pre-prune to top 24 candidates if catalog is very large while keeping cheapest + highest utility
  let pool = scoredAll;
  if (pool.length > 24) {
    const byCost = [...pool].sort(
      (a, b) => a.standaloneMetricCents - b.standaloneMetricCents
    );
    const byUtility = [...pool].sort(
      (a, b) =>
        b.baseUtility - b.standaloneMetricCents * 0.35 -
        (a.baseUtility - a.standaloneMetricCents * 0.35)
    );
    const chosenSet = new Set<ScoredCandidate>();
    for (const item of byCost.slice(0, 14)) chosenSet.add(item);
    for (const item of byUtility) {
      if (chosenSet.size >= 24) break;
      chosenSet.add(item);
    }
    pool = Array.from(chosenSet);
  } else {
    pool = [...pool].sort(
      (a, b) =>
        a.standaloneMetricCents - b.standaloneMetricCents ||
        b.baseUtility - a.baseUtility
    );
  }

  const desiredCount = Math.min(mealCount, pool.length);

  const evaluateCombo = (indices: number[]): SearchState => {
    const chosenMeals = indices.map((idx) => pool[idx].mealInput);
    const pricing = calculateMealPlanPricing({
      meals: [...existingMealInputs, ...chosenMeals],
      canonicalIngredients: input.canonicalIngredients,
      storeItems: input.storeItems,
      pantryItems: input.pantryItems,
    });
    const metricCents = getBudgetMetricCents(pricing, budgetBasis);
    const standaloneSum = indices.reduce(
      (sum, idx) => sum + pool[idx].standaloneMetricCents,
      0
    );
    const baseMetric = getBudgetMetricCents(basePricing, budgetBasis);
    const incrementalMetric = Math.max(0, metricCents - baseMetric);
    const poolingBonus = Math.max(0, standaloneSum - incrementalMetric) * 0.45;
    const utilitySum = indices.reduce((sum, idx) => sum + pool[idx].baseUtility, 0);

    // Reward higher utility & ingredient pooling while keeping cost efficient
    const score = utilitySum + poolingBonus - metricCents * 0.12;
    return { indices, pricing, metricCents, score };
  };

  const BEAM_WIDTH = 28;
  let beam: SearchState[] = [evaluateCombo([])];
  const bestFeasibleBySize = new Map<number, SearchState>();
  let cheapestFullPlan: SearchState | null = null;

  for (let step = 1; step <= desiredCount; step++) {
    const seenKeys = new Set<string>();
    const nextStates: SearchState[] = [];

    for (const state of beam) {
      const used = new Set(state.indices);
      for (let i = 0; i < pool.length; i++) {
        if (used.has(i)) continue;
        const nextIndices = [...state.indices, i].sort((a, b) => a - b);
        const key = nextIndices.join(",");
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const evaluated = evaluateCombo(nextIndices);
        nextStates.push(evaluated);

        if (evaluated.metricCents <= targetBudgetCents) {
          const prevBest = bestFeasibleBySize.get(step);
          if (!prevBest || evaluated.score > prevBest.score) {
            bestFeasibleBySize.set(step, evaluated);
          }
        }
        if (step === desiredCount) {
          if (
            !cheapestFullPlan ||
            evaluated.metricCents < cheapestFullPlan.metricCents ||
            (evaluated.metricCents === cheapestFullPlan.metricCents &&
              evaluated.score > cheapestFullPlan.score)
          ) {
            cheapestFullPlan = evaluated;
          }
        }
      }
    }

    if (nextStates.length === 0) break;

    // Keep diverse beam: best under-budget states + lowest-cost states
    const feasible = nextStates
      .filter((s) => s.metricCents <= targetBudgetCents)
      .sort((a, b) => b.score - a.score);
    const byCheapest = [...nextStates].sort(
      (a, b) => a.metricCents - b.metricCents || b.score - a.score
    );

    const nextBeam: SearchState[] = [];
    const beamKeys = new Set<string>();
    for (const s of feasible.slice(0, Math.ceil(BEAM_WIDTH * 0.6))) {
      const key = s.indices.join(",");
      if (!beamKeys.has(key)) {
        beamKeys.add(key);
        nextBeam.push(s);
      }
    }
    for (const s of byCheapest) {
      if (nextBeam.length >= BEAM_WIDTH) break;
      const key = s.indices.join(",");
      if (!beamKeys.has(key)) {
        beamKeys.add(key);
        nextBeam.push(s);
      }
    }
    beam = nextBeam;
  }

  // Local 1-swap refinement on best feasible plan
  const refineFeasible = (initial: SearchState): SearchState => {
    let current = initial;
    let improved = true;
    while (improved) {
      improved = false;
      const used = new Set(current.indices);
      for (let pos = 0; pos < current.indices.length; pos++) {
        for (let candIdx = 0; candIdx < pool.length; candIdx++) {
          if (used.has(candIdx)) continue;
          const swapped = [...current.indices];
          swapped[pos] = candIdx;
          swapped.sort((a, b) => a - b);
          const candidateState = evaluateCombo(swapped);
          if (
            candidateState.metricCents <= targetBudgetCents &&
            candidateState.score > current.score + 1e-6
          ) {
            current = candidateState;
            improved = true;
            break;
          }
        }
        if (improved) break;
      }
    }
    return current;
  };

  let chosenState: SearchState;
  let status: BudgetPlanGenerationResult["status"];
  let closestFullPlanCostCents: number | null = null;

  const fullFeasible = bestFeasibleBySize.get(desiredCount);
  if (fullFeasible) {
    chosenState = refineFeasible(fullFeasible);
    status = "within_budget";
  } else {
    let bestPartialSize = 0;
    for (let k = desiredCount - 1; k >= 1; k--) {
      if (bestFeasibleBySize.has(k)) {
        bestPartialSize = k;
        break;
      }
    }
    if (bestPartialSize > 0) {
      chosenState = refineFeasible(bestFeasibleBySize.get(bestPartialSize)!);
      status = "partial_within_budget";
      closestFullPlanCostCents = cheapestFullPlan?.metricCents ?? null;
    } else {
      chosenState = cheapestFullPlan ?? evaluateCombo([0]);
      status = "over_budget";
      closestFullPlanCostCents = chosenState.metricCents;
    }
  }

  const occupiedDays = mode === "add" ? existingMeals.map((m) => m.dayOfWeek) : [];
  const dayIndices = assignDayIndices(chosenState.indices.length, occupiedDays);

  const suggestions: BudgetSuggestionItem[] = chosenState.indices.map(
    (poolIdx, i) => {
      const sc = pool[poolIdx];
      return {
        recipeId: sc.candidate.id,
        recipeTitle: sc.candidate.title,
        baseServings: sc.candidate.baseServings,
        servingsOverride: sc.servingsOverride,
        effectiveServings: sc.effectiveServings,
        dayOfWeek: dayIndices[i] ?? i % 7,
        mealSlot: sc.inferredSlot,
        standaloneCheckoutCents: sc.standaloneCheckoutCents,
        standaloneAmortizedCents: sc.standaloneAmortizedCents,
        unpricedCount: sc.unpricedCount,
        pantryCoveredCount: sc.pantryCoveredCount,
        totalIngredientCount: sc.totalIngredientCount,
        averageStars: sc.candidate.averageStars,
        ratingCount: sc.candidate.ratingCount,
      };
    }
  );

  const suggestionsOnlyPricing = calculateMealPlanPricing({
    meals: chosenState.indices.map((idx) => pool[idx].mealInput),
    canonicalIngredients: input.canonicalIngredients,
    storeItems: input.storeItems,
    pantryItems: input.pantryItems,
  });

  const standaloneSumCheckoutCents = suggestions.reduce(
    (sum, s) => sum + s.standaloneCheckoutCents,
    0
  );
  const standaloneSumAmortizedCents = suggestions.reduce(
    (sum, s) => sum + s.standaloneAmortizedCents,
    0
  );
  const standaloneSumMetric =
    budgetBasis === "amortized"
      ? standaloneSumAmortizedCents
      : standaloneSumCheckoutCents;
  const baseMetricCents = getBudgetMetricCents(basePricing, budgetBasis);
  const incrementalProjectedMetric = Math.max(
    0,
    chosenState.metricCents - baseMetricCents
  );
  const pooledSavingsCents = Math.max(
    0,
    standaloneSumMetric - incrementalProjectedMetric
  );
  const remainingBudgetCents = targetBudgetCents - chosenState.metricCents;

  const formatUsd = (cents: number) => `$${(Math.abs(cents) / 100).toFixed(2)}`;
  const basisLabel = budgetBasis === "amortized" ? "amortized cost" : "checkout spend";
  let message = "";

  if (status === "within_budget") {
    const catalogNote =
      desiredCount < mealCount
        ? ` (all ${desiredCount} available saved recipes)`
        : "";
    message = `Selected ${suggestions.length} meals${catalogNote} within your ${formatUsd(targetBudgetCents)} ${basisLabel} budget (${formatUsd(remainingBudgetCents)} remaining).`;
  } else if (status === "partial_within_budget") {
    const fullNote =
      closestFullPlanCostCents !== null
        ? ` Cheapest ${desiredCount}-meal option is ${formatUsd(closestFullPlanCostCents)}.`
        : "";
    message = `Fitted ${suggestions.length} of ${mealCount} requested meals within ${formatUsd(targetBudgetCents)} (${basisLabel}).${fullNote}`;
  } else if (mode === "add" && baseMetricCents > targetBudgetCents) {
    message = `Already-scheduled meals (${formatUsd(baseMetricCents)}) exceed your ${formatUsd(targetBudgetCents)} budget. Switch to "Replace week" or raise your target budget.`;
  } else {
    message = `Cheapest ${suggestions.length}-meal plan is ${formatUsd(chosenState.metricCents)} (${formatUsd(Math.abs(remainingBudgetCents))} over your ${formatUsd(targetBudgetCents)} ${basisLabel} budget).`;
  }

  return {
    status,
    budgetBasis,
    mode,
    targetBudgetCents,
    requestedMealCount: mealCount,
    suggestions,
    projectedPricing: chosenState.pricing,
    suggestionsOnlyPricing,
    standaloneSumCheckoutCents,
    standaloneSumAmortizedCents,
    pooledSavingsCents,
    remainingBudgetCents,
    closestFullPlanCostCents,
    message,
  };
}
