from datetime import date as date_
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.enums import TransactionType, WidgetDimension, WidgetGranularity, WidgetMetric, WidgetType
from app.services.dataset import DatasetKind


class DiagramPointRead(BaseModel):
    label: str
    value: Decimal
    color: str | None = None
    element_id: str | int | None = None
    key: str
    icon: str | None = None
    time_bucket: date_ | None = None
    series_key: str | None = None


class DiagramDataRead(BaseModel):
    kind: Literal["categorical", "time_series", "scalar"] = "categorical"
    points: list[DiagramPointRead] = Field(default_factory=list)
    value: Decimal | None = None


class DataSpecManifestEntry(BaseModel):
    id: str
    dimensions: list[str]
    metrics: list[str]
    filters: list[str]
    configuration_parameters: list[str] = Field(default_factory=list)
    required_parameters: list[str]
    dimension_kinds: dict[str, DatasetKind]
    metrics_by_dimension: dict[str, list[str]] = Field(default_factory=dict)
    result_kinds_by_dimension: dict[str, list[DatasetKind]] = Field(default_factory=dict)
    metric_result_kinds: dict[str, list[DatasetKind]] = Field(default_factory=dict)
    required_by_dimension: dict[str, list[str]]
    forbidden_by_dimension: dict[str, list[str]]
    forbidden_metrics_by_dimension: dict[str, list[str]]
    filter_options: dict[str, list[str]]
    compatible_diagrams: list[WidgetType]


class DataSourceManifestEntry(BaseModel):
    id: str
    specifications: list[DataSpecManifestEntry]


class WidgetTypeManifestEntry(BaseModel):
    type: WidgetType
    dataset_kind: DatasetKind
    dataset_kinds: list[DatasetKind] = Field(default_factory=list)
    allowed_dimensions: list[str]
    allowed_metrics: list[str]
    allowed_metrics_by_dimension: dict[str, list[str]] = Field(default_factory=dict)
    needs_granularity: bool
    compatible_data_specs: list[str]


class DashboardWidgetManifest(BaseModel):
    data_sources: list[DataSourceManifestEntry]
    diagrams: list[WidgetTypeManifestEntry]


class WidgetQueryFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    transaction_type: TransactionType | None = None
    account_id: int | None = None


class WidgetQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dimension: WidgetDimension
    metric: WidgetMetric
    filters: WidgetQueryFilters = Field(default_factory=WidgetQueryFilters)
    granularity: WidgetGranularity | None = None
    value_sum_mode: Literal["filtered", "net"] | None = None
    percent_mode: Literal["filtered", "net"] | None = None
    percent_metric: Literal["sum", "count"] | None = None
    denominator_metric: Literal["sum", "count"] | None = None
    denominator_transaction_type: TransactionType | None = None

    @field_validator("dimension", mode="before")
    @classmethod
    def legacy_transaction_dimension(cls, value):
        # "transaction" was the pre-release name of the item dimension.
        # Dashboards saved during that iteration still load through this
        # alias; the next save persists the canonical "item" instead.
        if value == "transaction":
            return "item"
        return value

    @model_validator(mode="after")
    def validate_percent_parameters(self):
        percent_fields = (
            self.value_sum_mode,
            self.percent_mode,
            self.percent_metric,
            self.denominator_metric,
            self.denominator_transaction_type,
        )
        if self.metric == WidgetMetric.PERCENT:
            if self.value_sum_mode is not None:
                raise ValueError("value_sum_mode is only supported for the sum metric")
            if self.dimension != WidgetDimension.TOTAL or self.granularity is not None:
                raise ValueError("percent requires dimension 'total' without granularity")
            if self.percent_mode is None or self.percent_metric is None or self.denominator_metric is None:
                raise ValueError("percent requires percent_mode, percent_metric, and denominator_metric")
            if self.percent_metric != self.denominator_metric:
                raise ValueError("percent metrics must use the same unit")
            if self.percent_mode == "net" and (self.percent_metric != "sum" or self.filters.transaction_type is not None):
                raise ValueError("net percent requires sum and does not support a numerator transaction_type filter")
            if self.denominator_transaction_type not in (None, TransactionType.INCOME, TransactionType.EXPENSE, TransactionType.TRANSFER):
                raise ValueError("denominator_transaction_type is not supported")
        elif self.metric == WidgetMetric.SUM:
            if self.value_sum_mode is not None and self.dimension != WidgetDimension.TOTAL:
                raise ValueError("value_sum_mode is only supported for the total dimension")
            if self.value_sum_mode is not None and self.granularity is not None:
                raise ValueError("value_sum_mode is only supported for scalar sums")
            if self.value_sum_mode == "net" and self.filters.transaction_type is not None:
                raise ValueError("net sum does not support a transaction_type filter")
            if any(value is not None for value in percent_fields[1:]):
                raise ValueError("percent parameters are only supported for the percent metric")
        else:
            if self.value_sum_mode is not None:
                raise ValueError("value_sum_mode is only supported for the sum metric")
            if any(value is not None for value in percent_fields[1:]):
                raise ValueError("percent parameters are only supported for the percent metric")
        return self


class WidgetVisualization(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: WidgetType
    options: dict[str, str | int | float | bool | None] = Field(default_factory=dict, max_length=20)


class DashboardWidgetConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=100)
    title: str = Field(min_length=1, max_length=100)
    data_source: str = Field(min_length=1, max_length=50)
    data_spec: str = Field(min_length=1, max_length=80)
    query: WidgetQuery
    visualization: WidgetVisualization

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("title must not be blank")
        return value.strip()


class DashboardConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Annotated[int, Field(ge=1)]
    widgets: list[DashboardWidgetConfig] = Field(max_length=100)

    @field_validator("schema_version")
    @classmethod
    def supported_schema_version(cls, value: int) -> int:
        if value != 1:
            raise ValueError("unsupported dashboard schema_version")
        return value

    @model_validator(mode="after")
    def ids_must_be_unique(self):
        ids = [widget.id for widget in self.widgets]
        if len(ids) != len(set(ids)):
            raise ValueError("widget ids must be unique")
        return self


class DashboardWidgetDataRead(BaseModel):
    id: str
    data: DiagramDataRead


class DashboardWidgetsResponse(BaseModel):
    config: DashboardConfig
    widgets: list[DashboardWidgetDataRead]
