import { beforeEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardWidgetCard, formatWidgetValue } from "@/components/dashboard/DashboardWidgetCard";
import { setCurrency, setLanguage } from "@/lib/i18n";
import type { DashboardWidget } from "@/types";

function valueWidget(metric: DashboardWidget["metric"], value: string): DashboardWidget {
  return {
    id: "value-widget",
    data_source: "transactions",
    data_spec: "analytics",
    type: "value",
    title: "Monthly value",
    dimension: "total",
    metric,
    transaction_type: null,
    granularity: null,
    account_id: null,
    data: { kind: "scalar", value, points: [] },
  };
}

describe("Value widget rendering", () => {
  beforeEach(() => {
    setLanguage("en");
    setCurrency("USD");
  });

  it("renders a single scalar value without chart points", () => {
    const markup = renderToStaticMarkup(createElement(DashboardWidgetCard, {
      widget: valueWidget("sum", "125.00"),
      onEdit: () => undefined,
      onDelete: () => undefined,
    }));
    expect(markup).toContain("$125");
    expect(markup).toContain("var(--success)");
    expect(markup).not.toContain("No data for this period");
  });

  it.each([
    ["sum", "-30.00", "-$30"],
    ["count", "7", "7"],
    ["percent", "12.5", "12.5%"],
  ] as const)("formats %s scalar values", (metric, value, expected) => {
    expect(formatWidgetValue(value, metric)).toBe(expected);
  });

  it.each([
    ["-1", "var(--danger)"],
    ["1", "var(--success)"],
    ["0", "var(--text-muted)"],
  ])("applies semantic color by the scalar's actual sign", (value, color) => {
    const markup = renderToStaticMarkup(createElement(DashboardWidgetCard, {
      widget: valueWidget("percent", value),
      onEdit: () => undefined,
      onDelete: () => undefined,
    }));
    expect(markup).toContain(color);
  });
});
