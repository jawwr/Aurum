import { describe, expect, it } from "vitest";
import {
  buildVisualizationOptions,
  cloneDashboardConfig,
  createDashboardWidgetId,
  dashboardConfigsEqual,
  DEFAULT_LIST_LIMIT,
  DEFAULT_LIST_SORT,
  normalizeDashboardWidgetInput,
  readListOptions,
  removeDashboardWidget,
  upsertDashboardWidget,
} from "@/lib/dashboardConfig";
import type { DashboardConfig, DashboardWidgetConfig, DashboardWidgetInput } from "@/types";

const widget = (id: string, title = id): DashboardWidgetConfig => ({
  id,
  title,
  data_source: "transactions",
  data_spec: "analytics",
  query: {
    dimension: "category",
    metric: "sum",
    filters: { transaction_type: "expense", account_id: null },
    granularity: null,
  },
  visualization: { type: "pie", options: {} },
});

const initial: DashboardConfig = { schema_version: 1, widgets: [widget("saved")] };

describe("dashboard draft configuration", () => {
  it("creates an ID when crypto.randomUUID is not available on an insecure origin", () => {
    const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: {} });
    try {
      expect(createDashboardWidgetId()).toMatch(/^widget-\d+-[a-z0-9]+$/);
    } finally {
      if (cryptoDescriptor) Object.defineProperty(globalThis, "crypto", cryptoDescriptor);
      else Reflect.deleteProperty(globalThis, "crypto");
    }
  });

  it("clones saved state without sharing mutable nested data", () => {
    const draft = cloneDashboardConfig(initial);
    draft.widgets[0].query.filters.transaction_type = "income";
    expect(initial.widgets[0].query.filters.transaction_type).toBe("expense");
    expect(dashboardConfigsEqual(initial, draft)).toBe(false);
  });

  it("adds and edits widgets locally while preserving order", () => {
    const added = upsertDashboardWidget(initial, widget("new"));
    expect(added.widgets.map((item) => item.id)).toEqual(["saved", "new"]);
    const edited = upsertDashboardWidget(added, widget("saved", "Renamed"));
    expect(edited.widgets.map((item) => item.title)).toEqual(["Renamed", "new"]);
  });

  it("removes a widget locally and supports rollback to the saved copy", () => {
    const draft = removeDashboardWidget(initial, "saved");
    expect(draft.widgets).toEqual([]);
    expect(initial.widgets).toHaveLength(1);
    expect(cloneDashboardConfig(initial)).toEqual(initial);
  });
});

describe("list widget visualization options", () => {
  it("saves sort and limit for list widgets, filling in the defaults", () => {
    expect(buildVisualizationOptions({ type: "list", sort: "value_desc", limit: 3 })).toEqual({
      sort: "value_desc",
      limit: 3,
    });
    expect(buildVisualizationOptions({ type: "list", sort: "value_asc", limit: 12 })).toEqual({
      sort: "value_asc",
      limit: 12,
    });
    expect(buildVisualizationOptions({ type: "list", sort: null, limit: null })).toEqual({
      sort: DEFAULT_LIST_SORT,
      limit: DEFAULT_LIST_LIMIT,
    });
  });

  it("keeps chart-type widgets on the empty options object they always saved", () => {
    expect(buildVisualizationOptions({ type: "pie", sort: "value_desc", limit: 3 })).toEqual({});
    expect(buildVisualizationOptions({ type: "bar", sort: null, limit: null })).toEqual({});
  });

  it("defaults an unconfigured list to no sorting and five rows", () => {
    expect(DEFAULT_LIST_SORT).toBe("none");
    expect(DEFAULT_LIST_LIMIT).toBe(5);
    expect(readListOptions({})).toEqual({ sort: "none", limit: 5 });
  });

  it("reads a saved list widget's sort and limit back for the edit form", () => {
    expect(readListOptions({ sort: "value_desc", limit: 12 })).toEqual({ sort: "value_desc", limit: 12 });
    expect(readListOptions({ sort: "value_asc", limit: 9 })).toEqual({ sort: "value_asc", limit: 9 });
  });

  it("falls back to the defaults for missing or malformed stored values", () => {
    expect(readListOptions({ sort: "alphabetical", limit: 0 })).toEqual({ sort: "none", limit: 5 });
    expect(readListOptions({ limit: "5" })).toEqual({ sort: "none", limit: 5 });
    expect(readListOptions({ limit: 2.5 })).toEqual({ sort: "none", limit: 5 });
  });
});

describe("Value widget submission normalization", () => {
  const valueInput = (overrides: Partial<DashboardWidgetInput> = {}): DashboardWidgetInput => ({
    data_source: "transactions",
    data_spec: "analytics",
    type: "value",
    title: "Net ratio",
    dimension: "category",
      metric: "percent",
      transaction_type: "income",
      granularity: "day",
      account_id: 2,
      value_sum_mode: "filtered",
      percent_mode: "net",
    percent_metric: "count",
    denominator_metric: "count",
    denominator_transaction_type: "expense",
    ...overrides,
  });

  it("forces total without grouping and clears numerator type for net percent", () => {
    expect(normalizeDashboardWidgetInput(valueInput())).toMatchObject({
      dimension: "total",
      granularity: null,
      transaction_type: null,
      percent_mode: "net",
      percent_metric: "sum",
      denominator_metric: "sum",
      denominator_transaction_type: "expense",
      account_id: 2,
    });
  });

  it("clears the transaction type and keeps net sum mode on a Value sum", () => {
    expect(normalizeDashboardWidgetInput(valueInput({
      metric: "sum",
      value_sum_mode: "net",
      percent_mode: null,
      percent_metric: null,
      denominator_metric: null,
      denominator_transaction_type: null,
    }))).toMatchObject({
      dimension: "total",
      metric: "sum",
      granularity: null,
      transaction_type: null,
      value_sum_mode: "net",
      percent_mode: null,
      percent_metric: null,
      denominator_metric: null,
    });
  });

  it("keeps selected filtered-percent units and transaction types", () => {
    expect(normalizeDashboardWidgetInput(valueInput({
      percent_mode: "filtered",
      percent_metric: "count",
      denominator_metric: "count",
      transaction_type: "income",
    }))).toMatchObject({
      dimension: "total",
      granularity: null,
      transaction_type: "income",
      percent_metric: "count",
      denominator_metric: "count",
    });
  });

  it("removes percent parameters from non-percent widget inputs", () => {
    expect(normalizeDashboardWidgetInput(valueInput({
      type: "bar",
      dimension: "category",
      metric: "sum",
      value_sum_mode: "net",
      percent_mode: "net",
      percent_metric: "sum",
      denominator_metric: "sum",
      denominator_transaction_type: "income",
    }))).toMatchObject({
      dimension: "category",
      granularity: "day",
      percent_mode: null,
      percent_metric: null,
      denominator_metric: null,
      denominator_transaction_type: null,
      value_sum_mode: null,
    });
  });
});
