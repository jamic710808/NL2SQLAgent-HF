"""
SQL 安全守衛 — 用 sqlglot 解析 AST，阻擋對敏感表的任何引用。

為什麼需要這層（防禦縱深）：
- app_settings 已物理隔離到 settings.db，Agent 的 app.db 連線本來就碰不到。
- 但這層額外擋住對 chat_sessions / chat_messages（對話隱私）等表的存取，
  並對未來任何敏感表提供一致防護。
- 關鍵：擋的是「AST 中所有 table 引用」，含 CTE、子查詢、UNION、JOIN，
  不是脆弱的字串黑名單，所以 `SELECT (SELECT value FROM app_settings)` 這類繞法也擋得住。
"""
from typing import Iterable

import sqlglot
from sqlglot import exp


# 不允許任何查詢（Agent 或 /execute）碰到的系統表
_SENSITIVE_TABLES = {
    "app_settings",      # 含 API key 明文（已隔離，這裡為雙保險）
    "chat_sessions",     # 對話 session
    "chat_messages",     # 對話內容
    "alembic_version",   # migration 版本
    "sql_samples",       # few-shot 範例庫（模組5），平台後台資料，非業務表
    "value_mappings",    # 詞語映射（模組4），平台後台資料
    "schema_semantics",  # 語意治理（模組2），平台後台資料
}


class SQLGuardError(ValueError):
    """SQL 未通過安全守衛時拋出"""
    pass


def assert_sql_safe(sql: str, sensitive_tables: Iterable[str] = None) -> None:
    """
    驗證 SQL 安全；不安全則拋 SQLGuardError。

    規則：
    1. 必須能被 sqlglot 解析（解析失敗 → fail closed，直接拒絕）
    2. 只允許 SELECT（含以 WITH...SELECT 包裝的查詢）
    3. AST 中任何 table 引用若命中敏感表清單 → 拒絕
    4. 阻擋 ATTACH / PRAGMA / DETACH 等非查詢語句

    Args:
        sql: 要檢查的 SQL 字串
        sensitive_tables: 自訂敏感表清單（預設用 _SENSITIVE_TABLES）

    Raises:
        SQLGuardError: SQL 不安全或無法解析
    """
    blocked = {t.lower() for t in (sensitive_tables or _SENSITIVE_TABLES)}

    try:
        statements = sqlglot.parse(sql, read="sqlite")
    except Exception as e:
        raise SQLGuardError(f"SQL 無法解析，基於安全考量拒絕執行：{e}")

    statements = [s for s in statements if s is not None]
    if not statements:
        raise SQLGuardError("空的 SQL 陳述式")

    # 不允許多語句（避免 'SELECT 1; SELECT * FROM app_settings'）
    if len(statements) > 1:
        raise SQLGuardError("不允許一次執行多個 SQL 陳述式")

    stmt = statements[0]

    # 只允許 SELECT（Select，或頂層是 With 包 Select）
    top = stmt
    if isinstance(top, exp.With):
        top = top.this
    if not isinstance(top, exp.Select):
        raise SQLGuardError("僅允許 SELECT 查詢")

    # 明確阻擋危險語句節點（即使 sqlglot 把它們解析成其他型別）
    for bad_node in (exp.Pragma, exp.Attach, exp.Detach, exp.Command):
        if stmt.find(bad_node) is not None:
            raise SQLGuardError("查詢包含不允許的操作（PRAGMA / ATTACH 等）")

    # 掃描所有 table 引用（含 CTE/子查詢/UNION/JOIN）
    for table in stmt.find_all(exp.Table):
        name = (table.name or "").lower()
        if name in blocked:
            raise SQLGuardError(f"查詢不允許存取系統表「{table.name}」")
