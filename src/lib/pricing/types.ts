export type PantryStatus = "in_stock" | "running_low" | "out_of_stock";

export interface PricingCanonicalIngredient {
  id: string;
  canonicalName: string;
  displayName: string;
  category: string;
  gramsPerCup?: number | null;
  gramsPerEach?: number | null;
  aliases?: string[];
}

export interface PricingStoreItem {
  id: string;
  aisleId: string;
  aisleName?: string;
  aisleNumber?: string | null;
  aisleSortOrder?: number;
  canonicalIngredientId: string;
  productName: string;
  packageLabel: string;
  packageQty: number;
  packageUnit: string;
  priceCents: number;
  isPreferred?: boolean;
}

export interface PricingPantryItem {
  canonicalIngredientId: string;
  status: PantryStatus;
}

export interface PricingRecipeIngredientInput {
  canonicalIngredientId?: string | null;
  canonicalNameFallback: string;
  rawText: string;
  quantity?: number | null;
  unit?: string | null;
  isOptional?: boolean;
}

export interface PricingMealInput {
  recipeId: string;
  recipeTitle: string;
  baseServings: number;
  servingsOverride?: number | null;
  ingredients: PricingRecipeIngredientInput[];
}

export interface PricedPurchaseItem {
  canonicalIngredientId: string;
  canonicalName: string;
  displayName: string;
  storeItemId: string;
  aisleId: string;
  aisleName: string;
  aisleNumber: string | null;
  aisleSortOrder: number;
  productName: string;
  packageLabel: string;
  packageQty: number;
  packageUnit: string;
  unitPriceCents: number;
  packagesToBuy: number;
  lineTotalCents: number;
  requiredQtySummary: string;
  usedFallbackDensity: boolean;
  mealsUsing: string[];
}

export interface PantryCoveredItem {
  canonicalIngredientId: string;
  canonicalName: string;
  displayName: string;
  status: "in_stock";
  requiredQtySummary: string;
  amortizedCents: number;
  mealsUsing: string[];
}

export interface RunningLowPromptItem {
  canonicalIngredientId: string;
  canonicalName: string;
  displayName: string;
  requiredQtySummary: string;
  storeItemId: string | null;
  aisleId: string | null;
  packageLabel: string | null;
  estimatedRestockCents: number | null;
  mealsUsing: string[];
}

export interface UnpricedIngredientItem {
  canonicalIngredientId: string | null;
  canonicalName: string;
  displayName: string;
  requiredQtySummary: string;
  mealsUsing: string[];
}

export interface MealPlanPricingResult {
  estimatedCheckoutCents: number;
  amortizedTotalCents: number;
  perServingAmortizedCents: number;
  totalServings: number;
  unpricedCount: number;
  itemsToBuy: PricedPurchaseItem[];
  pantryCoveredItems: PantryCoveredItem[];
  runningLowItems: RunningLowPromptItem[];
  unpricedItems: UnpricedIngredientItem[];
}
