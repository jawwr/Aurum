"""Shared enum types used by the ORM models and API schemas."""
import enum


class AccountType(str, enum.Enum):
    CHECKING = "checking"
    DEBIT_CARD = "debit_card"
    SAVINGS = "savings"
    CREDIT_CARD = "credit_card"
    CASH = "cash"
    INVESTMENT = "investment"
    OTHER = "other"


class CategoryKind(str, enum.Enum):
    INCOME = "income"
    EXPENSE = "expense"


class TransactionType(str, enum.Enum):
    INCOME = "income"
    EXPENSE = "expense"
    TRANSFER = "transfer"


class AssetClass(str, enum.Enum):
    """Net-worth categories tracked manually (Cash is derived from Account
    balances instead — see services/net_worth_service.py)."""

    INVESTMENTS = "investments"
    CRYPTO = "crypto"
    REAL_ESTATE = "real_estate"
    VEHICLES = "vehicles"
    PRECIOUS_METALS = "precious_metals"
    OTHER = "other"


class CapitalRole(str, enum.Enum):
    """How an asset behaves month to month — set by the user, not inferred:
    the same laptop can be a productive work tool (NEUTRAL) or dead weight
    (DRAIN) depending on how it's actually used, which isn't derivable from
    any stored data."""

    INCOME = "income"  # e.g. a rented-out apartment
    NEUTRAL = "neutral"  # e.g. a laptop used for work, furniture
    DRAIN = "drain"  # e.g. a personal car, an idle depreciating gadget


class RecurringFrequency(str, enum.Enum):
    WEEKLY = "weekly"
    MONTHLY = "monthly"
    YEARLY = "yearly"


class CryptoTransactionType(str, enum.Enum):
    BUY = "buy"
    SELL = "sell"


class WidgetType(str, enum.Enum):
    """Shape a dashboard widget renders as — see the Diagram registry."""

    PIE = "pie"
    BAR = "bar"
    LINE = "line"
    LIST = "list"
    VALUE = "value"


class WidgetDimension(str, enum.Enum):
    """What a widget breaks its totals down by. TOTAL means "no breakdown,
    one line" for a time series or one scalar for a Value widget; a
    per-category/account/tag breakdown would mean multiple series, not
    supported yet (see services/data_sources.py's
    TransactionAnalyticsDataSpec). ITEM means "no grouping" — one row per
    source item, whatever the source's items are (transactions for the
    transactions source); only the sum metric is meaningful there, a single
    row has no group to count."""

    CATEGORY = "category"
    SUBCATEGORY = "subcategory"
    ACCOUNT = "account"
    TAG = "tag"
    TYPE = "type"
    ITEM = "item"
    TOTAL = "total"


class WidgetMetric(str, enum.Enum):
    SUM = "sum"
    COUNT = "count"
    PERCENT = "percent"


class WidgetGranularity(str, enum.Enum):
    """Time-bucket size for a WidgetType.LINE widget's x-axis."""

    DAY = "day"
    WEEK = "week"
    MONTH = "month"


class RiskLevel(str, enum.Enum):
    """Risk of loss, not asset class — set by the user, not inferred: real
    estate can be a paid-off primary home (LOW) or a leveraged rental
    (HIGH), the same asset_class doesn't determine which. Cash is always
    LOW (see services/net_worth_service.py) — it's the zero-risk anchor an
    80/20-style allocation rule is measured against."""

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
