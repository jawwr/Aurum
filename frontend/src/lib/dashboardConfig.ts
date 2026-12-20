import type { DashboardConfig, DashboardWidgetConfig, DashboardWidgetInput, WidgetSort } from "@/types";

// Mirrors the backend ListDiagram's own defaults — the two must stay in sync
// so an unconfigured list widget behaves identically on both sides.
export const DEFAULT_LIST_SORT: WidgetSort = "none";
export const DEFAULT_LIST_LIMIT = 5;

/** `crypto.randomUUID()` is unavailable in some browsers when the app is
 * opened over plain HTTP on a LAN address. Widget IDs only need to be unique
 * within the saved Dashboard, so keep creation working in that context too. */
export function createDashboardWidgetId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `widget-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Normalize dependent Value fields at the form boundary as well as in the
 * controls, so saved configs cannot retain a hidden numerator filter or an
 * invalid count-based net calculation. */
export function normalizeDashboardWidgetInput(input: DashboardWidgetInput): DashboardWidgetInput {
  const isPercent = input.type === "value" && input.metric === "percent";
  const isValueSum = input.type === "value" && input.metric === "sum";
  const isNetSum = isValueSum && input.value_sum_mode === "net";
  const isNetPercent = isPercent && input.percent_mode === "net";
  const percentMode = isPercent ? input.percent_mode ?? "filtered" : null;
  const percentMetric = isNetPercent ? "sum" : isPercent ? input.percent_metric ?? "sum" : null;
  return {
    ...input,
    dimension: input.type === "value" ? "total" : input.dimension,
    granularity: input.type === "value" ? null : input.granularity,
    transaction_type: isNetPercent || isNetSum ? null : input.transaction_type,
    value_sum_mode: isValueSum ? input.value_sum_mode ?? "filtered" : null,
    percent_mode: percentMode,
    percent_metric: percentMetric,
    denominator_metric: isPercent ? percentMetric : null,
    denominator_transaction_type: isPercent ? input.denominator_transaction_type ?? null : null,
  };
}

export function cloneDashboardConfig(config: DashboardConfig): DashboardConfig {
  return structuredClone(config);
}

export function dashboardConfigsEqual(left: DashboardConfig, right: DashboardConfig): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Persisted visualization options for a widget submission. Only the list
 * diagram reads options (sort, limit); the chart types keep the empty
 * options object they've always saved. */
export function buildVisualizationOptions(
  input: Pick<DashboardWidgetInput, "type" | "sort" | "limit">,
): DashboardWidgetConfig["visualization"]["options"] {
  if (input.type !== "list") return {};
  return {
    sort: input.sort ?? DEFAULT_LIST_SORT,
    limit: input.limit ?? DEFAULT_LIST_LIMIT,
  };
}

/** Read a saved list widget's sort/limit back for the edit form, falling
 * back to the defaults for anything missing or malformed — the backend
 * already rejected genuinely invalid values at save time. */
export function readListOptions(
  options: DashboardWidgetConfig["visualization"]["options"],
): { sort: WidgetSort; limit: number } {
  const sort = options.sort;
  const limit = options.limit;
  return {
    sort: sort === "value_desc" || sort === "value_asc" ? sort : DEFAULT_LIST_SORT,
    limit: typeof limit === "number" && Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_LIST_LIMIT,
  };
}

export function upsertDashboardWidget(
  config: DashboardConfig,
  widget: DashboardWidgetConfig,
): DashboardConfig {
  const exists = config.widgets.some((item) => item.id === widget.id);
  return {
    ...cloneDashboardConfig(config),
    widgets: exists
      ? config.widgets.map((item) => item.id === widget.id ? widget : item)
      : [...config.widgets, widget],
  };
}

export function removeDashboardWidget(config: DashboardConfig, widgetId: string): DashboardConfig {
  return {
    ...cloneDashboardConfig(config),
    widgets: config.widgets.filter((item) => item.id !== widgetId),
  };
}
