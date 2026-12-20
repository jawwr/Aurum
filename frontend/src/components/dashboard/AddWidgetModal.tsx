import { useEffect, useState } from "react";
import { BarChart3, List as ListIcon, LineChart as LineChartIcon, PieChart as PieChartIcon, Sigma, type LucideIcon } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Input, Label, Select } from "@/components/ui/Input";
import { useAccounts } from "@/hooks/useAccounts";
import { useWidgetTypes } from "@/hooks/useDashboardWidgets";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { filterAvailability, getWidgetCapabilities, withoutForbiddenMetrics } from "@/api/dashboardWidgets";
import { DEFAULT_LIST_LIMIT, DEFAULT_LIST_SORT, normalizeDashboardWidgetInput, readListOptions } from "@/lib/dashboardConfig";
import type {
  DashboardWidgetConfig,
  DashboardWidgetInput,
  TransactionType,
  PercentMode,
  ValueSumMode,
  WidgetDimension,
  WidgetGranularity,
  WidgetMetric,
  WidgetSort,
  WidgetType,
} from "@/types";

interface AddWidgetModalProps {
  open: boolean;
  onClose: () => void;
  widget?: DashboardWidgetConfig | null;
  onSubmit: (input: DashboardWidgetInput) => void;
}

const CHART_TYPE_ICONS: Record<WidgetType, LucideIcon> = { pie: PieChartIcon, bar: BarChart3, line: LineChartIcon, list: ListIcon, value: Sigma };

const EMPTY_FORM = {
  chartType: null as WidgetType | null,
  title: "",
  dimension: "" as WidgetDimension | "",
  metric: "" as WidgetMetric | "",
  transactionType: "" as TransactionType | "",
  granularity: "" as WidgetGranularity | "",
  accountId: "",
  valueSumMode: "filtered" as ValueSumMode,
  percentMode: "filtered" as PercentMode,
  percentMetric: "sum" as "sum" | "count",
  denominatorMetric: "sum" as "sum" | "count",
  denominatorTransactionType: "income" as TransactionType | "",
  // List-only settings — mirror the backend ListDiagram defaults.
  sort: DEFAULT_LIST_SORT as WidgetSort,
  limit: String(DEFAULT_LIST_LIMIT),
};

/** Progressive disclosure, not a literal multi-step wizard: pick a chart
 * type first, then the field pickers below it appear — driven entirely by
 * the backend DataSpec and compatible Dataset shape, so a dimension the backend wouldn't accept never even
 * shows up as an option. Same form for create and edit — this component
 * never unmounts (DashboardPage renders it unconditionally, Dialog just
 * hides its content), so the fields are (re)populated from `widget` in an
 * effect keyed on `open`, the same pattern TransactionFormModal uses. */
export function AddWidgetModal({ open, onClose, widget, onSubmit }: AddWidgetModalProps) {
  const { t } = useTranslation();
  const { data: widgetTypes } = useWidgetTypes();
  const { data: accounts } = useAccounts();

  const [chartType, setChartType] = useState(EMPTY_FORM.chartType);
  const [dataSource, setDataSource] = useState("");
  const [title, setTitle] = useState(EMPTY_FORM.title);
  const [dimension, setDimension] = useState(EMPTY_FORM.dimension);
  const [metric, setMetric] = useState(EMPTY_FORM.metric);
  const [transactionType, setTransactionType] = useState<TransactionType | "">(EMPTY_FORM.transactionType);
  const [granularity, setGranularity] = useState(EMPTY_FORM.granularity);
  const [accountId, setAccountId] = useState(EMPTY_FORM.accountId);
  const [valueSumMode, setValueSumMode] = useState(EMPTY_FORM.valueSumMode);
  const [percentMode, setPercentMode] = useState(EMPTY_FORM.percentMode);
  const [percentMetric, setPercentMetric] = useState(EMPTY_FORM.percentMetric);
  const [denominatorMetric, setDenominatorMetric] = useState(EMPTY_FORM.denominatorMetric);
  const [denominatorTransactionType, setDenominatorTransactionType] = useState<TransactionType | "">(EMPTY_FORM.denominatorTransactionType);
  const [sort, setSort] = useState(EMPTY_FORM.sort);
  const [limit, setLimit] = useState(EMPTY_FORM.limit);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (widget) {
      setDataSource(widget.data_source);
       setChartType(widget.visualization.type);
      setTitle(widget.title);
       setDimension(widget.query.dimension);
       setMetric(widget.query.metric);
        const savedPercentMode = widget.query.percent_mode ?? EMPTY_FORM.percentMode;
        const savedValueSumMode = widget.query.value_sum_mode ?? EMPTY_FORM.valueSumMode;
        setTransactionType(savedPercentMode === "net" || savedValueSumMode === "net" ? "" : widget.query.filters.transaction_type ?? "");
        setGranularity(widget.query.granularity ?? "");
        setAccountId(widget.query.filters.account_id ? String(widget.query.filters.account_id) : "");
        setPercentMode(savedPercentMode);
        setValueSumMode(savedValueSumMode);
        setPercentMetric(savedPercentMode === "net" ? "sum" : widget.query.percent_metric ?? EMPTY_FORM.percentMetric);
        setDenominatorMetric(savedPercentMode === "net" ? "sum" : widget.query.denominator_metric ?? EMPTY_FORM.denominatorMetric);
       setDenominatorTransactionType(widget.query.denominator_transaction_type ?? EMPTY_FORM.denominatorTransactionType);
       const listOptions = readListOptions(widget.visualization.options);
       setSort(listOptions.sort);
       setLimit(String(listOptions.limit));
    } else {
      setDataSource("");
      setChartType(EMPTY_FORM.chartType);
      setTitle(EMPTY_FORM.title);
      setDimension(EMPTY_FORM.dimension);
      setMetric(EMPTY_FORM.metric);
      setTransactionType(EMPTY_FORM.transactionType);
      setGranularity(EMPTY_FORM.granularity);
      setAccountId(EMPTY_FORM.accountId);
      setValueSumMode(EMPTY_FORM.valueSumMode);
      setPercentMode(EMPTY_FORM.percentMode);
      setPercentMetric(EMPTY_FORM.percentMetric);
      setDenominatorMetric(EMPTY_FORM.denominatorMetric);
      setDenominatorTransactionType(EMPTY_FORM.denominatorTransactionType);
      setSort(EMPTY_FORM.sort);
      setLimit(EMPTY_FORM.limit);
    }
    setError(null);
  }, [open, widget]);

  const selectedSource = dataSource || widgetTypes?.data_sources[0]?.id || "";
  function getCapabilities(type: WidgetType | null) {
    const source = widgetTypes?.data_sources.find((entry) => entry.id === selectedSource);
    const specs = source?.specifications ?? [];
    const preferredSpec = widget?.data_source === selectedSource ? widget.data_spec : null;
    const orderedSpecs = [...specs].sort((a, b) => Number(b.id === preferredSpec) - Number(a.id === preferredSpec));
    for (const spec of orderedSpecs) {
      const result = getWidgetCapabilities(widgetTypes, type, { data_source: selectedSource, data_spec: spec.id });
      if (result) return result;
    }
    return null;
  }
  const capabilities = getCapabilities(chartType);
  const chartTypes = (widgetTypes?.diagrams ?? [])
    .filter((entry) => getCapabilities(entry.type))
    .map((entry) => entry.type);
  // Filter visibility is derived from the manifest, same as the metric
  // options: "required" (backend rejects the widget without it) renders a
  // mandatory select, "optional" (the dimension accepts it but doesn't
  // require it) renders a mandatory select, "optional" renders a select with
  // an "all" choice sent as null, and "hidden" (forbidden or unsupported)
  // renders nothing.
  const transactionTypeMode = capabilities
    ? filterAvailability(capabilities.spec, "transaction_type", chartType === "value" ? "total" : dimension)
    : "hidden";
  const needsTransactionType = transactionTypeMode === "required";
  const supportsTransactionType = Boolean(dimension) && transactionTypeMode !== "hidden";
  const needsGranularity = capabilities?.diagram.needs_granularity ?? false;
  const supportsAccountFilter = capabilities?.spec.filters.includes("account_id") ?? false;
  const isValue = chartType === "value";
  const isPercent = isValue && metric === "percent";
  const effectiveDimension = isValue ? "total" : dimension;
  const dimensionMetrics = capabilities?.metricsByDimension[effectiveDimension] ?? [];
  const scalarMetrics = dimensionMetrics.filter((value): value is "sum" | "count" => value === "sum" || value === "count");
  // Some dimensions can't use every metric ("item" rows carry their own
  // amount — count would always be 1) — the manifest says which, so the
  // picker never offers a pair the backend would reject. withoutForbiddenMetrics
  // also tolerates a manifest cached from an older backend that predates the
  // field, which would otherwise crash the whole page on chart-type select.
  const metricOptions = withoutForbiddenMetrics(dimensionMetrics, capabilities?.spec, effectiveDimension);

  function handleClose() {
    onClose();
  }

  function handleSelectChartType(type: WidgetType) {
    setChartType(type);
    // A dimension/metric valid for the previous type may not be valid for
    // the new one (Line only ever offers "total") — clear rather than carry
    // over a now-invalid selection. List settings reset to their defaults
    // so switching to a list never inherits a stale sort/limit.
    setDimension(type === "value" ? "total" : "");
    setMetric("");
    setTransactionType("");
    setGranularity("");
    setPercentMode(EMPTY_FORM.percentMode);
    setValueSumMode(EMPTY_FORM.valueSumMode);
    setPercentMetric(EMPTY_FORM.percentMetric);
    setDenominatorMetric(EMPTY_FORM.denominatorMetric);
    setDenominatorTransactionType(EMPTY_FORM.denominatorTransactionType);
    setSort(EMPTY_FORM.sort);
    setLimit(EMPTY_FORM.limit);
    setError(null);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const selectedDimension = chartType === "value" ? "total" : dimension;
    if (!chartType || !selectedDimension || !metric || !capabilities) return;
    if (!capabilities.dimensions.includes(selectedDimension) || !metricOptions.includes(metric)) return;
    if (!title.trim()) {
      setError(t("dashboard.widgets.errorTitle"));
      return;
    }
    if (needsTransactionType && !transactionType) {
      setError(t("dashboard.widgets.errorTransactionType"));
      return;
    }
    if (needsGranularity && !granularity) {
      setError(t("dashboard.widgets.errorGranularity"));
      return;
    }
    const parsedLimit = Number(limit);
    const limitIsValid = Number.isInteger(parsedLimit) && parsedLimit >= 1;
    if (chartType === "list" && !limitIsValid) {
      setError(t("dashboard.widgets.errorLimit"));
      return;
    }

    const payload: DashboardWidgetInput = {
      data_source: capabilities.data_source,
      data_spec: capabilities.data_spec,
      type: chartType,
      title: title.trim(),
      dimension: selectedDimension as WidgetDimension,
      metric: metric as WidgetMetric,
      value_sum_mode: isValue && metric === "sum" ? valueSumMode : null,
      percent_mode: isPercent ? percentMode : null,
      percent_metric: isPercent ? percentMetric : null,
      denominator_metric: isPercent ? denominatorMetric : null,
      denominator_transaction_type: isPercent ? (denominatorTransactionType || null) as TransactionType | null : null,
      transaction_type: isPercent && percentMode === "net"
        ? null
        : isValue && metric === "sum" && valueSumMode === "net"
          ? null
          : isPercent && percentMode === "filtered"
            ? (transactionType || null) as TransactionType | null
            : supportsTransactionType && transactionType
              ? (transactionType as TransactionType)
              : null,
      granularity: needsGranularity ? (granularity as WidgetGranularity) : null,
      account_id: supportsAccountFilter && accountId ? Number(accountId) : null,
      sort: chartType === "list" ? sort : null,
      limit: chartType === "list" && limitIsValid ? parsedLimit : null,
    };
    onSubmit(normalizeDashboardWidgetInput(payload));
    handleClose();
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={widget ? t("dashboard.widgets.editModalTitle") : t("dashboard.widgets.modalTitle")}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="widget-data-source">{t("dashboard.widgets.dataSourceLabel")}</Label>
          <Select
            id="widget-data-source"
            value={selectedSource}
            onChange={(event) => {
              setDataSource(event.target.value);
              setChartType(null);
              setDimension("");
              setMetric("");
              setTransactionType("");
              setPercentMode(EMPTY_FORM.percentMode);
              setValueSumMode(EMPTY_FORM.valueSumMode);
              setPercentMetric(EMPTY_FORM.percentMetric);
              setDenominatorMetric(EMPTY_FORM.denominatorMetric);
              setDenominatorTransactionType(EMPTY_FORM.denominatorTransactionType);
              setGranularity("");
              setAccountId("");
              setSort(EMPTY_FORM.sort);
              setLimit(EMPTY_FORM.limit);
              setError(null);
            }}
            required
          >
            {(widgetTypes?.data_sources ?? []).map((source) => (
              <option key={source.id} value={source.id}>{source.id}</option>
            ))}
          </Select>
        </div>
        <div>
          <Label>{t("dashboard.widgets.chartTypeLabel")}</Label>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {chartTypes.map((type) => {
              const Icon = CHART_TYPE_ICONS[type];
              const selected = chartType === type;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => handleSelectChartType(type)}
                  className={`flex flex-col items-center gap-1.5 rounded-lg border p-3 text-xs transition-colors ${
                    selected
                      ? "border-text-primary bg-surface-2 text-text-primary"
                      : "border-border text-text-muted hover:bg-surface-2"
                  }`}
                >
                  <Icon size={20} />
                  {t(`dashboard.widgets.chartType.${type}` as TranslationKey)}
                </button>
              );
            })}
          </div>
        </div>

        {capabilities && (
          <>
            <div>
              <Label htmlFor="widget-title">{t("dashboard.widgets.titleLabel")}</Label>
              <Input
                id="widget-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={t("dashboard.widgets.titlePlaceholder")}
                required
              />
            </div>

            {chartType !== "value" && (
              <div>
                <Label htmlFor="widget-dimension">{t("dashboard.widgets.dimensionLabel")}</Label>
              <Select
                id="widget-dimension"
                value={dimension}
                onChange={(event) => {
                  const nextDimension = event.target.value as WidgetDimension;
                  setDimension(nextDimension);
                  // A metric valid for the previous dimension can be
                  // forbidden for the new one ("transaction" only supports
                  // sum) — clear rather than submit an invalid pair.
                  if (metric && (
                    !capabilities?.metricsByDimension[nextDimension]?.includes(metric)
                    || withoutForbiddenMetrics([metric], capabilities?.spec, nextDimension).length === 0
                  )) {
                    setMetric("");
                  }
                }}
                required
              >
                <option value="" disabled>
                  {t("dashboard.widgets.dimensionLabel")}
                </option>
                {capabilities.dimensions.map((dim) => (
                  <option key={dim} value={dim}>
                    {t(`dashboard.widgets.dimension.${dim}` as TranslationKey)}
                  </option>
                ))}
              </Select>
              </div>
            )}

            <div>
              <Label htmlFor="widget-metric">{t("dashboard.widgets.metricLabel")}</Label>
              <Select
                id="widget-metric"
                value={metric}
                onChange={(event) => setMetric(event.target.value as WidgetMetric)}
                required
              >
                <option value="" disabled>
                  {t("dashboard.widgets.metricLabel")}
                </option>
                {metricOptions.map((m) => (
                  <option key={m} value={m}>
                    {t(`dashboard.widgets.metric.${m}` as TranslationKey)}
                  </option>
                ))}
              </Select>
            </div>

            {supportsTransactionType && !isPercent && !(isValue && metric === "sum" && valueSumMode === "net") && (
              <div>
                <Label htmlFor="widget-transaction-type">{t("dashboard.widgets.transactionTypeLabel")}</Label>
                <Select
                  id="widget-transaction-type"
                  value={transactionType}
                  onChange={(event) => setTransactionType(event.target.value as TransactionType)}
                  required={needsTransactionType}
                >
                  <option value="" disabled={needsTransactionType}>
                    {t(needsTransactionType ? "dashboard.widgets.transactionTypeLabel" : "dashboard.widgets.allTransactionTypesOption")}
                  </option>
                  {(capabilities.spec.filter_options.transaction_type ?? []).map((type) => (
                    <option key={type} value={type}>{t(`transactions.${type}` as TranslationKey)}</option>
                  ))}
                </Select>
              </div>
            )}

            {isValue && metric === "sum" && (
              <div>
                <Label htmlFor="widget-value-sum-mode">{t("dashboard.widgets.valueSumModeLabel")}</Label>
                <Select
                  id="widget-value-sum-mode"
                  value={valueSumMode}
                  onChange={(event) => {
                    const nextMode = event.target.value as ValueSumMode;
                    setValueSumMode(nextMode);
                    if (nextMode === "net") setTransactionType("");
                  }}
                >
                  <option value="filtered">{t("dashboard.widgets.valueSumMode.filtered")}</option>
                  <option value="net">{t("dashboard.widgets.valueSumMode.net")}</option>
                </Select>
              </div>
            )}

            {isPercent && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <div>
                  <Label htmlFor="widget-percent-mode">{t("dashboard.widgets.percentModeLabel")}</Label>
                  <Select id="widget-percent-mode" value={percentMode} onChange={(event) => {
                    const nextMode = event.target.value as PercentMode;
                    setPercentMode(nextMode);
                    if (nextMode === "net") {
                      setTransactionType("");
                      setPercentMetric("sum");
                      setDenominatorMetric("sum");
                    }
                  }}>
                    <option value="filtered">{t("dashboard.widgets.percentMode.filtered")}</option>
                    <option value="net">{t("dashboard.widgets.percentMode.net")}</option>
                  </Select>
                </div>
                {percentMode === "filtered" && (
                  <div>
                    <Label htmlFor="widget-percent-transaction-type">{t("dashboard.widgets.percentNumeratorTypeLabel")}</Label>
                    <Select id="widget-percent-transaction-type" value={transactionType} onChange={(event) => setTransactionType(event.target.value as TransactionType | "")}>
                      <option value="">{t("dashboard.widgets.allTransactionTypesOption")}</option>
                      {(capabilities.spec.filter_options.transaction_type ?? []).map((type) => (
                        <option key={type} value={type}>{t(`transactions.${type}` as TranslationKey)}</option>
                      ))}
                    </Select>
                  </div>
                )}
                <div>
                  <Label htmlFor="widget-percent-metric">{t("dashboard.widgets.percentNumeratorMetricLabel")}</Label>
                  <Select id="widget-percent-metric" value={percentMode === "net" ? "sum" : percentMetric} onChange={(event) => {
                    const nextMetric = event.target.value as "sum" | "count";
                    setPercentMetric(nextMetric);
                    setDenominatorMetric(nextMetric);
                  }}>
                    {(percentMode === "net" ? scalarMetrics.filter((value) => value === "sum") : scalarMetrics).map((value) => <option key={value} value={value}>{t(`dashboard.widgets.metric.${value}` as TranslationKey)}</option>)}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="widget-denominator-metric">{t("dashboard.widgets.percentDenominatorMetricLabel")}</Label>
                  <Select id="widget-denominator-metric" value={denominatorMetric} onChange={(event) => setDenominatorMetric(event.target.value as "sum" | "count")}>
                    {scalarMetrics.map((value) => (
                      <option key={value} value={value} disabled={value !== percentMetric || (percentMode === "net" && value !== "sum")}>
                        {t(`dashboard.widgets.metric.${value}` as TranslationKey)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="widget-denominator-type">{t("dashboard.widgets.percentDenominatorTypeLabel")}</Label>
                  <Select id="widget-denominator-type" value={denominatorTransactionType} onChange={(event) => setDenominatorTransactionType(event.target.value as TransactionType | "")}>
                    <option value="">{t("dashboard.widgets.allTransactionTypesOption")}</option>
                    {(capabilities.spec.filter_options.transaction_type ?? []).map((type) => (
                      <option key={type} value={type}>{t(`transactions.${type}` as TranslationKey)}</option>
                    ))}
                  </Select>
                </div>
              </div>
            )}

            {needsGranularity && !isValue && (
              <div>
                <Label htmlFor="widget-granularity">{t("dashboard.widgets.granularityLabel")}</Label>
                <Select
                  id="widget-granularity"
                  value={granularity}
                  onChange={(event) => setGranularity(event.target.value as WidgetGranularity)}
                  required
                >
                  <option value="" disabled>
                    {t("dashboard.widgets.granularityLabel")}
                  </option>
                  {(capabilities.spec.filter_options.granularity ?? []).map((value) => (
                    <option key={value} value={value}>{t(`dashboard.widgets.granularity.${value}` as TranslationKey)}</option>
                  ))}
                </Select>
              </div>
            )}

            {supportsAccountFilter && accounts && accounts.length > 0 && (
              <div>
                <Label htmlFor="widget-account">{t("dashboard.widgets.accountFilterLabel")}</Label>
                <Select id="widget-account" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                  <option value="">{t("dashboard.widgets.allAccountsOption")}</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {chartType === "list" && (
              <>
                <div>
                  <Label htmlFor="widget-sort">{t("dashboard.widgets.sortLabel")}</Label>
                  <Select
                    id="widget-sort"
                    value={sort}
                    onChange={(event) => setSort(event.target.value as WidgetSort)}
                  >
                    {(["none", "value_asc", "value_desc"] as const).map((option) => (
                      <option key={option} value={option}>
                        {t(`dashboard.widgets.sort.${option}` as TranslationKey)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="widget-limit">{t("dashboard.widgets.limitLabel")}</Label>
                  <Input
                    id="widget-limit"
                    type="number"
                    min={1}
                    step={1}
                    value={limit}
                    onChange={(event) => setLimit(event.target.value)}
                    required
                  />
                </div>
              </>
            )}
          </>
        )}

        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={handleClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!capabilities || (chartType !== "value" && !dimension) || !metric}>
            {widget ? t("dashboard.widgets.saveEditButton") : t("dashboard.widgets.saveButton")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
