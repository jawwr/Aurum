"""Data sources and data specifications for dashboard widgets.

This module owns transaction queries and the conversion of query results into
the source-neutral :class:`~app.services.dataset.Dataset`.  Visualization
code lives in ``diagrams.py`` and only receives that dataset.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections import defaultdict
from datetime import date as date_
from datetime import datetime
from decimal import Decimal
from typing import Any, Mapping

from sqlalchemy import Numeric, case, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.account import Account
from app.models.category import Category
from app.models.enums import TransactionType
from app.models.tag import Tag, transaction_tags
from app.models.transaction import Transaction
from app.services.category_rollup import raw_category_contributions, rollup_spending_by_top_level_category
from app.services.dataset import Dataset, DatasetItem, DatasetKind


def _value(value: Any) -> Any:
    """Return an enum's wire value while accepting plain strings too."""

    return value.value if hasattr(value, "value") else value


def _decimal(value: Any) -> Decimal:
    return value if isinstance(value, Decimal) else Decimal(value)


def _signed_amount_column():
    """Return the transaction amount with its financial sign in SQL.

    ``Transaction.amount`` is stored as a positive Numeric and ``type`` owns
    the direction.  Keeping this conversion in the SELECT expression means
    raw list rows and aggregate queries expose the same numeric value to the
    renderer; Python must not turn a database value represented as a string
    into a different sort key later.
    """
    return cast(
        case(
            (Transaction.type == TransactionType.EXPENSE, -Transaction.amount),
            else_=Transaction.amount,
        ),
        Numeric(14, 2),
    )


def _metric_column(metric: str, signed: bool = False):
    amount = _signed_amount_column() if signed else Transaction.amount
    return func.sum(amount) if metric == "sum" else func.count(Transaction.id)


def _date_value(value: date_ | datetime) -> date_:
    return value.date() if isinstance(value, datetime) else value


class DataSpec(ABC):
    """A validated, configured query against one :class:`DataSource`."""

    id: str
    dimensions: tuple[str, ...] = ()
    metrics: tuple[str, ...] = ()
    supported_filters: tuple[str, ...] = ()
    configuration_parameters: tuple[str, ...] = ()
    required_parameters: tuple[str, ...] = ()
    dimension_kinds: Mapping[str, DatasetKind] = {}
    metrics_by_dimension: Mapping[str, tuple[str, ...]] = {}
    result_kinds_by_dimension: Mapping[str, tuple[DatasetKind, ...]] = {}
    metric_result_kinds: Mapping[str, tuple[DatasetKind, ...]] = {}
    required_by_dimension: Mapping[str, tuple[str, ...]] = {}
    forbidden_by_dimension: Mapping[str, tuple[str, ...]] = {}
    forbidden_metrics_by_dimension: Mapping[str, tuple[str, ...]] = {}
    filter_options: Mapping[str, tuple[str, ...]] = {}
    source: DataSource

    def __init__(self, *, source: DataSource, config: Mapping[str, Any]) -> None:
        self.source = source
        self.config = dict(config)
        self.validate_config(self.config)

    @classmethod
    def result_kind(cls, dimension: str) -> DatasetKind:
        try:
            return cls.dimension_kinds[_value(dimension)]
        except KeyError as exc:
            raise ValueError(f"Unsupported dimension '{dimension}'") from exc

    @classmethod
    def result_kinds(cls, dimension: str) -> tuple[DatasetKind, ...]:
        dimension = _value(dimension)
        return cls.result_kinds_by_dimension.get(dimension, (cls.result_kind(dimension),))

    @classmethod
    def result_kind_for_config(cls, config: Mapping[str, Any]) -> DatasetKind:
        return cls.result_kinds_for_config(config)[0]

    @classmethod
    def result_kinds_for_config(cls, config: Mapping[str, Any]) -> tuple[DatasetKind, ...]:
        dimension = _value(config["dimension"])
        metric = _value(config.get("metric"))
        if metric in cls.metric_result_kinds:
            return cls.metric_result_kinds[metric]
        if dimension == "total" and metric in ("sum", "count") and config.get("granularity") is None:
            return ("scalar",)
        if dimension == "total" and metric in ("sum", "count") and config.get("granularity") is not None:
            return ("time_series",)
        return cls.result_kinds(dimension)

    async def validate_references(self, session: AsyncSession) -> None:
        await self.source.validate_references(session, self.config)

    @classmethod
    @abstractmethod
    def validate_config(cls, config: Mapping[str, Any]) -> None:
        """Validate a configuration before a query can be executed."""

    @abstractmethod
    async def fetch(self, session: AsyncSession) -> Dataset:
        """Execute this specification and return source-neutral data."""


class DataSource(ABC):
    """Registry-backed provider of one or more data specifications."""

    id: str
    spec_classes: dict[str, type[DataSpec]] = {}

    def __init__(self) -> None:
        self.spec_classes = dict(self.spec_classes)

    def list_specs(self) -> list[type[DataSpec]]:
        return list(self.spec_classes.values())

    def create_spec(self, spec_id: str, config: Mapping[str, Any]) -> DataSpec:
        spec_cls = self.spec_classes.get(spec_id)
        if spec_cls is None:
            raise ValueError(f"Unknown data spec '{self.id}:{spec_id}'")
        return spec_cls(source=self, config=config)

    async def validate_references(self, session: AsyncSession, config: Mapping[str, Any]) -> None:
        """Optional source-level validation of referenced entities."""


class TransactionAnalyticsDataSpec(DataSpec):
    """Aggregated transaction data used by the current dashboard widgets."""

    id = "analytics"
    dimensions = ("category", "subcategory", "account", "tag", "type", "item", "total")
    metrics = ("sum", "count", "percent")
    metrics_by_dimension = {
        "category": ("sum", "count"),
        "subcategory": ("sum", "count"),
        "account": ("sum", "count"),
        "tag": ("sum", "count"),
        "type": ("sum", "count"),
        "item": ("sum",),
        "total": ("sum", "count", "percent"),
    }
    supported_filters = ("transaction_type", "account_id", "start_date", "end_date", "granularity")
    configuration_parameters = (
        "value_sum_mode", "percent_mode", "percent_metric", "denominator_metric", "denominator_transaction_type",
    )
    required_parameters = ("dimension", "metric")
    dimension_kinds: Mapping[str, DatasetKind] = {
        "category": "categorical",
        "subcategory": "categorical",
        "account": "categorical",
        "tag": "categorical",
        "type": "categorical",
        "item": "categorical",
        "total": "time_series",
    }
    result_kinds_by_dimension: Mapping[str, tuple[DatasetKind, ...]] = {"total": ("time_series", "scalar")}
    metric_result_kinds: Mapping[str, tuple[DatasetKind, ...]] = {"percent": ("scalar",)}
    # Granularity is required by the Line visualization, not by the total
    # dimension itself: sum/count without it produce scalar Value data, while
    # percent is always scalar. Line requirements are exposed by its manifest.
    required_by_dimension = {}
    forbidden_by_dimension = {
        "category": ("granularity",),
        "subcategory": ("granularity",),
        "account": ("granularity",),
        "tag": ("granularity",),
        "type": ("transaction_type", "granularity"),
        "item": ("granularity",),
    }
    # A raw item row is not a group: it carries its own amount, so "count"
    # has no meaning (it would always be 1). Sum is the only metric.
    forbidden_metrics_by_dimension = {
        "item": ("count",),
    }
    filter_options = {
        "transaction_type": ("expense", "income", "transfer"),
        "granularity": ("day", "week", "month"),
    }
    source: TransactionDataSource

    @classmethod
    def validate_config(cls, config: Mapping[str, Any]) -> None:
        allowed = set(cls.required_parameters) | set(cls.supported_filters) | set(cls.configuration_parameters) | {"signed_amounts"}
        unknown = sorted(set(config) - allowed)
        if unknown:
            raise ValueError(f"Unsupported filter or parameter '{unknown[0]}'")

        missing = [name for name in cls.required_parameters if config.get(name) is None]
        if missing:
            raise ValueError(f"'{missing[0]}' is required for the transactions analytics spec")

        dimension = _value(config["dimension"])
        metric = _value(config["metric"])
        if dimension not in cls.dimensions:
            raise ValueError(f"'{dimension}' is not a supported transaction dimension")
        if metric not in cls.metrics:
            raise ValueError(f"'{metric}' is not a supported transaction metric")
        if metric not in cls.metrics_by_dimension.get(dimension, ()):
            raise ValueError(f"metric '{metric}' is not supported for dimension '{dimension}'")

        for name in cls.required_by_dimension.get(dimension, ()):
            if config.get(name) is None:
                raise ValueError(f"{name} is required for dimension '{dimension}'")
        for name in cls.forbidden_by_dimension.get(dimension, ()):
            if config.get(name) is not None:
                raise ValueError(f"{name} must be omitted for dimension '{dimension}'")
        if dimension == "total":
            if metric == "percent" and config.get("granularity") is not None:
                raise ValueError("percent does not support granularity")
            if metric in ("sum", "count") and config.get("granularity") is not None and _value(config["granularity"]) not in cls.filter_options["granularity"]:
                raise ValueError("granularity is not supported")
        for name in cls.forbidden_metrics_by_dimension.get(dimension, ()):
            if metric == name:
                raise ValueError(f"metric '{metric}' is not supported for dimension '{dimension}'")
        percent_mode = config.get("percent_mode")
        value_sum_mode = config.get("value_sum_mode")
        percent_metric = _value(config.get("percent_metric"))
        denominator_metric = _value(config.get("denominator_metric"))
        denominator_type = _value(config.get("denominator_transaction_type"))
        if metric == "percent":
            if value_sum_mode is not None:
                raise ValueError("value_sum_mode is only supported for the sum metric")
            if dimension != "total" or config.get("granularity") is not None:
                raise ValueError("percent requires dimension 'total' without granularity")
            if percent_mode not in ("filtered", "net"):
                raise ValueError("percent_mode must be 'filtered' or 'net'")
            if percent_metric not in ("sum", "count") or denominator_metric not in ("sum", "count"):
                raise ValueError("percent requires supported percent_metric and denominator_metric")
            if percent_metric != denominator_metric:
                raise ValueError("percent metrics must use the same unit")
            if percent_mode == "net" and (percent_metric != "sum" or config.get("transaction_type") is not None):
                raise ValueError("net percent requires sum and does not support a numerator transaction_type filter")
            if denominator_type not in (None, "income", "expense", "transfer"):
                raise ValueError("denominator_transaction_type is not supported")
        else:
            if value_sum_mode is not None:
                if metric != "sum" or dimension != "total" or config.get("granularity") is not None:
                    raise ValueError("value_sum_mode is only supported for scalar total sums")
                if value_sum_mode not in ("filtered", "net"):
                    raise ValueError("value_sum_mode must be 'filtered' or 'net'")
                if value_sum_mode == "net" and config.get("transaction_type") is not None:
                    raise ValueError("net sum does not support a transaction_type filter")
            if any(config.get(name) is not None for name in cls.configuration_parameters[1:]):
                raise ValueError("percent parameters are only supported for the percent metric")
        for name, options in cls.filter_options.items():
            if config.get(name) is not None and _value(config[name]) not in options:
                raise ValueError(f"{name} is not supported")

        account_id = config.get("account_id")
        if account_id is not None and (isinstance(account_id, bool) or not isinstance(account_id, int)):
            raise ValueError("account_id must be an integer")

        for name in ("start_date", "end_date"):
            value = config.get(name)
            if value is not None and type(value) is not date_:
                raise ValueError(f"{name} must be a date")
        if config.get("start_date") is not None and config.get("end_date") is not None:
            if config["start_date"] > config["end_date"]:
                raise ValueError("start_date must not be after end_date")

    @property
    def dimension(self) -> str:
        return _value(self.config["dimension"])

    @property
    def metric(self) -> str:
        return _value(self.config["metric"])

    @property
    def transaction_type(self) -> TransactionType | None:
        value = self.config.get("transaction_type")
        return TransactionType(_value(value)) if value is not None else None

    def _where(self, statement):
        return self.source.filter_query(statement, self.config)

    async def _category_items(self, session: AsyncSession) -> list[DatasetItem]:
        rows = await rollup_spending_by_top_level_category(
            session,
            transaction_type=self.transaction_type,
            start_date=self.config.get("start_date"),
            end_date=self.config.get("end_date"),
            account_id=self.config.get("account_id"),
            signed=self.config.get("signed_amounts", False),
        )
        return [
            DatasetItem(
                element_id=row.category_id,
                key=f"category:{row.category_id}",
                name=row.name,
                value=row.amount if self.metric == "sum" else Decimal(row.transaction_count),
                icon=row.icon,
                color=row.color,
            )
            for row in rows
        ]

    async def _subcategory_items(self, session: AsyncSession) -> list[DatasetItem]:
        contributions = await raw_category_contributions(
            session,
            transaction_type=self.transaction_type,
            start_date=self.config.get("start_date"),
            end_date=self.config.get("end_date"),
            account_id=self.config.get("account_id"),
            signed=self.config.get("signed_amounts", False),
        )
        if not contributions:
            return []

        categories_by_id = {c.id: c for c in (await session.execute(select(Category))).scalars().all()}
        amount_by_category: dict[int, Decimal] = defaultdict(Decimal)
        transaction_ids_by_category: dict[int, set[int]] = defaultdict(set)
        for transaction_id, category_id, amount in contributions:
            amount_by_category[category_id] += amount
            transaction_ids_by_category[category_id].add(transaction_id)

        items: list[DatasetItem] = []
        for category_id, amount in amount_by_category.items():
            category = categories_by_id.get(category_id)
            items.append(
                DatasetItem(
                    element_id=category_id,
                    key=f"category:{category_id}",
                    name=category.name if category else "?",
                    value=amount if self.metric == "sum" else Decimal(len(transaction_ids_by_category[category_id])),
                    icon=category.icon if category else None,
                    color=category.color if category else "#898781",
                )
            )
        return items

    async def _account_items(self, session: AsyncSession) -> list[DatasetItem]:
        statement = (
            select(Account.id, Account.name, Account.color, _metric_column(self.metric, self.config.get("signed_amounts", False)))
            .select_from(Transaction)
            .join(Account, Account.id == Transaction.account_id)
            .group_by(Account.id, Account.name, Account.color)
        )
        statement = self._where(statement)
        rows = (await session.execute(statement)).all()
        return [
            DatasetItem(element_id=account_id, key=f"account:{account_id}", name=name, value=_decimal(value), color=color)
            for account_id, name, color, value in rows
        ]

    async def _tag_items(self, session: AsyncSession) -> list[DatasetItem]:
        statement = (
            select(Tag.id, Tag.name, _metric_column(self.metric, self.config.get("signed_amounts", False)))
            .select_from(Transaction)
            .join(transaction_tags, transaction_tags.c.transaction_id == Transaction.id)
            .join(Tag, Tag.id == transaction_tags.c.tag_id)
            .group_by(Tag.id, Tag.name)
        )
        statement = self._where(statement)
        rows = (await session.execute(statement)).all()
        return [
            DatasetItem(element_id=tag_id, key=f"tag:{tag_id}", name=name, value=_decimal(value))
            for tag_id, name, value in rows
        ]

    async def _type_items(self, session: AsyncSession) -> list[DatasetItem]:
        statement = select(Transaction.type, _metric_column(self.metric, self.config.get("signed_amounts", False))).group_by(Transaction.type)
        statement = self._where(statement)
        rows = (await session.execute(statement)).all()
        colors = {"income": "#3aa76d", "expense": "#d6564a", "transfer": "#898781"}
        return [
            DatasetItem(
                element_id=transaction_type.value,
                key=f"transaction_type:{transaction_type.value}",
                name=transaction_type.value,
                value=_decimal(value),
                color=colors.get(transaction_type.value),
            )
            for transaction_type, value in rows
        ]

    async def _transaction_items(self, session: AsyncSession) -> list[DatasetItem]:
        """The "item" dimension for the transactions source: one row per raw
        transaction — no grouping, no aggregation.

        Value is the transaction's own amount, ``transaction_type`` stays an
        optional filter (a raw listing may mix income, expense, and transfer
        the way the recent-transactions card does), and the source order is
        newest-first so a list widget with ``sort: none`` reads like a
        transaction feed. Splits keep their transaction-level category
        (null), so icon/color fall back on the frontend rather than being
        invented here. Key prefixes describe the entity ("transaction:{id}"),
        not the dimension — another source's items would carry their own.
        """
        amount = _signed_amount_column() if self.config.get("signed_amounts", False) else Transaction.amount
        statement = (
            select(Transaction.id, Transaction.description, amount, Category.icon, Category.color)
            .select_from(Transaction)
            .join(Category, Category.id == Transaction.category_id, isouter=True)
            .order_by(Transaction.date.desc(), Transaction.id.desc())
        )
        statement = self._where(statement)
        rows = (await session.execute(statement)).all()
        return [
            DatasetItem(
                element_id=transaction_id,
                key=f"transaction:{transaction_id}",
                name=description,
                value=_decimal(amount),
                icon=icon,
                color=color,
            )
            for transaction_id, description, amount, icon, color in rows
        ]

    async def _aggregate(
        self,
        session: AsyncSession,
        metric: str,
        *,
        transaction_type: str | None,
        signed: bool = False,
    ) -> Decimal:
        statement = select(_metric_column(metric, signed=signed)).select_from(Transaction)
        config = {
            **self.config,
            "transaction_type": transaction_type,
            "account_id": self.config.get("account_id"),
            "start_date": self.config.get("start_date"),
            "end_date": self.config.get("end_date"),
        }
        statement = self.source.filter_query(statement, config)
        value = (await session.execute(statement)).scalar_one()
        return _decimal(value or 0)

    async def _scalar_total(self, session: AsyncSession) -> Dataset:
        if self.metric == "sum" and self.config.get("value_sum_mode") == "net":
            income = await self._aggregate(session, "sum", transaction_type="income")
            expenses = await self._aggregate(session, "sum", transaction_type="expense")
            value = income - expenses
        elif self.metric in ("sum", "count"):
            value = await self._aggregate(
                session,
                self.metric,
                transaction_type=_value(self.config.get("transaction_type")),
                signed=self.metric == "sum",
            )
        elif self.config["percent_mode"] == "net":
            income = await self._aggregate(session, "sum", transaction_type="income")
            expenses = await self._aggregate(session, "sum", transaction_type="expense")
            numerator = income - expenses
            denominator = await self._aggregate(
                session, self.config["denominator_metric"],
                transaction_type=_value(self.config.get("denominator_transaction_type")),
                signed=self.config["denominator_metric"] == "sum",
            )
            value = numerator / denominator * 100 if denominator else Decimal("0")
        else:
            numerator = await self._aggregate(
                session, self.config["percent_metric"],
                transaction_type=_value(self.config.get("transaction_type")),
                signed=self.config["percent_metric"] == "sum",
            )
            denominator = await self._aggregate(
                session, self.config["denominator_metric"],
                transaction_type=_value(self.config.get("denominator_transaction_type")),
                signed=self.config["denominator_metric"] == "sum",
            )
            value = numerator / denominator * 100 if denominator else Decimal("0")
        return Dataset(
            kind="scalar",
            items=[DatasetItem(element_id=None, key="value:total", name="Value", value=value)],
        )

    async def _total_items(self, session: AsyncSession) -> list[DatasetItem]:
        granularity = _value(self.config["granularity"])
        bucket = func.date_trunc(granularity, Transaction.date)
        statement = (
            select(bucket.label("bucket"), _metric_column(self.metric, self.config.get("signed_amounts", False)))
            .group_by("bucket")
            .order_by("bucket")
        )
        statement = self._where(statement)
        rows = (await session.execute(statement)).all()
        return [
            DatasetItem(
                element_id=None,
                key=f"total:{_date_value(bucket_value).isoformat()}",
                name="Total",
                value=_decimal(value),
                time_bucket=_date_value(bucket_value),
                series_key="total",
            )
            for bucket_value, value in rows
        ]

    async def fetch(self, session: AsyncSession) -> Dataset:
        if self.dimension == "total" and self.config["metric"] in ("sum", "count", "percent") and self.config.get("granularity") is None:
            return await self._scalar_total(session)
        if self.dimension == "category":
            items = await self._category_items(session)
        elif self.dimension == "subcategory":
            items = await self._subcategory_items(session)
        elif self.dimension == "account":
            items = await self._account_items(session)
        elif self.dimension == "tag":
            items = await self._tag_items(session)
        elif self.dimension == "type":
            items = await self._type_items(session)
        elif self.dimension == "item":
            items = await self._transaction_items(session)
        else:
            items = await self._total_items(session)
        return Dataset(items=items, kind=self.result_kind(self.dimension))


class TransactionDataSource(DataSource):
    id = "transactions"
    spec_classes: dict[str, type[DataSpec]] = {TransactionAnalyticsDataSpec.id: TransactionAnalyticsDataSpec}

    @staticmethod
    def filter_query(statement, config: Mapping[str, Any]):
        """Shared transaction constraints, always applied before aggregation."""
        if config.get("transaction_type") is not None:
            statement = statement.where(Transaction.type == TransactionType(_value(config["transaction_type"])))
        if config.get("start_date") is not None:
            statement = statement.where(Transaction.date >= config["start_date"])
        if config.get("end_date") is not None:
            statement = statement.where(Transaction.date <= config["end_date"])
        if config.get("account_id") is not None:
            statement = statement.where(Transaction.account_id == config["account_id"])
        return statement

    async def validate_references(self, session: AsyncSession, config: Mapping[str, Any]) -> None:
        account_id = config.get("account_id")
        if account_id is not None and await session.get(Account, account_id) is None:
            raise ValueError("Account not found")


DATA_SOURCE_REGISTRY: dict[str, DataSource] = {}
DATA_SPEC_REGISTRY: dict[tuple[str, str], type[DataSpec]] = {}


def register_data_source(source: DataSource) -> None:
    if not source.id:
        raise ValueError("A data source requires a non-empty id")
    if source.id in DATA_SOURCE_REGISTRY:
        raise ValueError(f"Data source '{source.id}' is already registered")
    for spec in source.list_specs():
        if not spec.id:
            raise ValueError(f"Data source '{source.id}' contains a spec without an id")
        if source.spec_classes.get(spec.id) is not spec:
            raise ValueError(f"Data spec registry key must match '{spec.id}'")
        if (source.id, spec.id) in DATA_SPEC_REGISTRY:
            raise ValueError(f"Data spec '{source.id}:{spec.id}' is already registered")
    DATA_SOURCE_REGISTRY[source.id] = source
    for spec in source.list_specs():
        DATA_SPEC_REGISTRY[(source.id, spec.id)] = spec


def register_data_spec(source_id: str, spec_cls: type[DataSpec]) -> None:
    source = get_data_source(source_id)
    if not spec_cls.id:
        raise ValueError("A data spec requires a non-empty id")
    if spec_cls.id in source.spec_classes:
        raise ValueError(f"Data spec '{source_id}:{spec_cls.id}' is already registered")
    source.spec_classes[spec_cls.id] = spec_cls
    DATA_SPEC_REGISTRY[(source_id, spec_cls.id)] = spec_cls


def get_data_source(source_id: str) -> DataSource:
    try:
        return DATA_SOURCE_REGISTRY[source_id]
    except KeyError as exc:
        raise ValueError(f"Unknown data source '{source_id}'") from exc


register_data_source(TransactionDataSource())
