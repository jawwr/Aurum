import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddWidgetModal } from "@/components/dashboard/AddWidgetModal";
import { setCurrency, setLanguage } from "@/lib/i18n";
import type { DashboardWidgetConfig, DashboardWidgetInput, DashboardWidgetManifest } from "@/types";

const manifest = vi.hoisted(() => ({
  data_sources: [{
    id: "transactions",
    specifications: [{
      id: "analytics",
      dimensions: ["total"],
      metrics: ["sum", "count", "percent"],
      metrics_by_dimension: { total: ["sum", "count", "percent"] },
      filters: ["transaction_type", "account_id", "granularity"],
      required_parameters: ["dimension", "metric"],
      dimension_kinds: { total: "time_series" },
      result_kinds_by_dimension: { total: ["time_series", "scalar"] },
      metric_result_kinds: { percent: ["scalar"] },
      required_by_dimension: {},
      forbidden_by_dimension: {},
      forbidden_metrics_by_dimension: {},
      filter_options: {
        transaction_type: ["expense", "income", "transfer"],
        granularity: ["day", "week", "month"],
      },
      compatible_diagrams: ["value"],
    }],
  }],
  diagrams: [{
    type: "value",
    dataset_kind: "scalar",
    allowed_dimensions: ["total"],
    allowed_metrics: ["sum", "count", "percent"],
    allowed_metrics_by_dimension: { total: ["sum", "count", "percent"] },
    needs_granularity: false,
    compatible_data_specs: ["transactions:analytics"],
  }],
})) as DashboardWidgetManifest;

vi.mock("@/hooks/useDashboardWidgets", () => ({
  useWidgetTypes: () => ({ data: manifest }),
}));

vi.mock("@/hooks/useAccounts", () => ({
  useAccounts: () => ({ data: [{ id: 1, name: "Main", type: "checking", currency: "USD", color: null, is_archived: false }] }),
}));

function changeValue(container: HTMLElement, selector: string, value: string) {
  const control = container.querySelector(selector) as HTMLSelectElement | HTMLInputElement | null;
  if (!control) throw new Error(`Missing form control: ${selector}`);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")?.set;
  setter?.call(control, value);
  control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

describe("AddWidgetModal Value configuration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    setLanguage("en");
    setCurrency("USD");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("submits total without a grouping selector and clears net numerator filters", async () => {
    const onSubmit = vi.fn<(input: DashboardWidgetInput) => void>();
    await act(async () => {
      root.render(createElement(AddWidgetModal, {
        open: true,
        onClose: () => undefined,
        onSubmit,
      }));
    });

    const valueButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Value");
    if (!valueButton) throw new Error("Missing Value widget type button");
    await act(async () => valueButton.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(container.querySelector("#widget-dimension")).toBeNull();

    await act(async () => {
      changeValue(container, "#widget-title", "Net ratio");
      changeValue(container, "#widget-metric", "percent");
    });
    await act(async () => changeValue(container, "#widget-percent-transaction-type", "expense"));
    await act(async () => changeValue(container, "#widget-percent-mode", "net"));

    const form = container.querySelector("form");
    if (!form) throw new Error("Missing widget form");
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      type: "value",
      dimension: "total",
      granularity: null,
      metric: "percent",
      transaction_type: null,
      percent_mode: "net",
      percent_metric: "sum",
      denominator_metric: "sum",
    }));
  });

  it("submits net sum mode without a transaction-type filter", async () => {
    const onSubmit = vi.fn<(input: DashboardWidgetInput) => void>();
    await act(async () => {
      root.render(createElement(AddWidgetModal, {
        open: true,
        onClose: () => undefined,
        onSubmit,
      }));
    });
    const valueButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Value");
    if (!valueButton) throw new Error("Missing Value widget type button");
    await act(async () => valueButton.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => {
      changeValue(container, "#widget-title", "Monthly net");
      changeValue(container, "#widget-metric", "sum");
      changeValue(container, "#widget-value-sum-mode", "net");
    });

    const form = container.querySelector("form");
    if (!form) throw new Error("Missing widget form");
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      type: "value",
      metric: "sum",
      dimension: "total",
      granularity: null,
      transaction_type: null,
      value_sum_mode: "net",
    }));
  });

  it("hydrates the saved net sum mode when editing", async () => {
    const onSubmit = vi.fn<(input: DashboardWidgetInput) => void>();
    const savedWidget: DashboardWidgetConfig = {
      id: "saved-net-sum",
      title: "Monthly net",
      data_source: "transactions",
      data_spec: "analytics",
      query: {
        dimension: "total",
        metric: "sum",
        filters: { transaction_type: null, account_id: 1 },
        granularity: null,
        value_sum_mode: "net",
      },
      visualization: { type: "value", options: {} },
    };
    await act(async () => {
      root.render(createElement(AddWidgetModal, {
        open: true,
        onClose: () => undefined,
        widget: savedWidget,
        onSubmit,
      }));
    });
    expect((container.querySelector("#widget-value-sum-mode") as HTMLSelectElement).value).toBe("net");
    expect(container.querySelector("#widget-transaction-type")).toBeNull();
    const form = container.querySelector("form");
    if (!form) throw new Error("Missing widget form");
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      metric: "sum",
      value_sum_mode: "net",
      transaction_type: null,
      account_id: 1,
    }));
  });

  it("hydrates and resubmits an existing filtered-percent configuration", async () => {
    const onSubmit = vi.fn<(input: DashboardWidgetInput) => void>();
    const savedWidget: DashboardWidgetConfig = {
      id: "saved-value",
      title: "Income share",
      data_source: "transactions",
      data_spec: "analytics",
      query: {
        dimension: "total",
        metric: "percent",
        filters: { transaction_type: "expense", account_id: 1 },
        granularity: null,
        percent_mode: "filtered",
        percent_metric: "count",
        denominator_metric: "count",
        denominator_transaction_type: "income",
      },
      visualization: { type: "value", options: {} },
    };
    await act(async () => {
      root.render(createElement(AddWidgetModal, {
        open: true,
        onClose: () => undefined,
        widget: savedWidget,
        onSubmit,
      }));
    });

    expect((container.querySelector("#widget-metric") as HTMLSelectElement).value).toBe("percent");
    expect((container.querySelector("#widget-percent-mode") as HTMLSelectElement).value).toBe("filtered");
    expect((container.querySelector("#widget-percent-transaction-type") as HTMLSelectElement).value).toBe("expense");
    expect((container.querySelector("#widget-percent-metric") as HTMLSelectElement).value).toBe("count");
    expect((container.querySelector("#widget-denominator-type") as HTMLSelectElement).value).toBe("income");

    const form = container.querySelector("form");
    if (!form) throw new Error("Missing widget form");
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      dimension: "total",
      granularity: null,
      metric: "percent",
      transaction_type: "expense",
      percent_mode: "filtered",
      percent_metric: "count",
      denominator_metric: "count",
      denominator_transaction_type: "income",
      account_id: 1,
    }));
  });
});
