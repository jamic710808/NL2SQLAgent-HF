"""
数据库信息 API 路由
"""
import ast
import io
import os
import re
import time
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, UploadFile, File
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.core.schema_index import schema_index
from app.db.connection import get_database_schema, get_sql_database, upload_file_to_db
from app.schemas.chat import DatabaseSchema

router = APIRouter(prefix="/database", tags=["database"])

# 允許上傳的副檔名與最大檔案大小（10 MB）
_ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".xls"}
_MAX_FILE_BYTES = 10 * 1024 * 1024

# 3-A：SQL 執行請求
class ExecuteSQLRequest(BaseModel):
    sql: str

# Excel 匯出請求（接收前端目前顯示的表格資料）
class ExportExcelRequest(BaseModel):
    columns: list[str]
    rows: list[list[Any]]
    title: Optional[str] = "data"

# SELECT 白名單（禁止任何寫入操作）
_DANGEROUS_PATTERNS = re.compile(
    r'\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|EXEC|EXECUTE|PRAGMA)\b',
    re.IGNORECASE
)


def _parse_execute_result(result_str: str, sql: str) -> dict:
    """
    將 db.run() 回傳的字串解析為結構化 {columns, rows, row_count}。
    使用 ast.literal_eval() 安全解析，避免 eval()。
    """
    columns: list[str] = []
    rows: list[list] = []

    try:
        parsed = ast.literal_eval(result_str.strip())
        if isinstance(parsed, list):
            for item in parsed:
                row = list(item) if isinstance(item, tuple) else [item]
                rows.append(row)
            # 從 SQL SELECT 子句抽欄位名
            if rows:
                num_cols = len(rows[0])
                columns = _extract_select_columns(sql, num_cols)
    except (ValueError, SyntaxError):
        pass

    return {"columns": columns, "rows": rows, "row_count": len(rows)}


def _extract_select_columns(sql: str, num_cols: int) -> list[str]:
    """從 SQL SELECT 子句 regex 解析欄位名稱（best-effort）"""
    try:
        match = re.search(r'SELECT\s+(.+?)\s+FROM', sql, re.IGNORECASE | re.DOTALL)
        if not match:
            return [f"col_{i+1}" for i in range(num_cols)]
        clause = match.group(1).strip()
        if clause == '*':
            return [f"col_{i+1}" for i in range(num_cols)]
        # 拆逗號（跳過括號內）
        cols, depth, cur = [], 0, ""
        for ch in clause:
            if ch == '(':
                depth += 1; cur += ch
            elif ch == ')':
                depth -= 1; cur += ch
            elif ch == ',' and depth == 0:
                cols.append(cur.strip()); cur = ""
            else:
                cur += ch
        if cur.strip():
            cols.append(cur.strip())
        final = []
        for c in cols:
            m = re.search(r'\bAS\s+(\w+)\s*$', c, re.IGNORECASE)
            if m:
                final.append(m.group(1))
            else:
                m2 = re.search(r'(\w+)\s*$', c)
                final.append(m2.group(1) if m2 else c)
        return final if len(final) == num_cols else [f"col_{i+1}" for i in range(num_cols)]
    except Exception:
        return [f"col_{i+1}" for i in range(num_cols)]


@router.get("/schema", response_model=DatabaseSchema)
async def get_schema():
    """獲取資料庫結構資訊"""
    schema = get_database_schema()
    return schema


@router.get("/tables")
async def list_tables():
    """獲取可查詢的資料表清單（過濾內部 chat_ 表）"""
    db = get_sql_database()
    tables = db.get_usable_table_names()
    _INTERNAL = {"app_settings", "alembic_version"}
    public_tables = [t for t in tables if not t.startswith("chat_") and t not in _INTERNAL]
    return {"tables": public_tables}


@router.get("/tables/{table_name}")
async def get_table_info(table_name: str):
    """獲取指定資料表的結構與範例資料"""
    db = get_sql_database()
    table_info = db.get_table_info([table_name])
    sample_data = db.run(f"SELECT * FROM {table_name} LIMIT 5")
    return {
        "name": table_name,
        "schema": table_info,
        "sample_data": sample_data,
    }


@router.get("/schema-index")
async def get_schema_index_status():
    """
    取得 Schema 語意索引的目前狀態。

    Returns:
        {
          "is_built": true,
          "table_count": 3,
          "tables": ["sales", "employees", "upload_budget_2024"]
        }
    """
    return {
        "is_built": schema_index.is_built,
        "table_count": schema_index.table_count,
        "tables": schema_index.indexed_tables,
    }


@router.post("/schema-index/rebuild")
async def rebuild_schema_index():
    """
    手動觸發 Schema 語意索引重建。

    觸發時機：
    - LLM 設定（尤其 embed_model）變更後
    - 上傳新資料後想立刻讓索引生效
    - 發現 Agent 選錯資料表時

    Returns:
        {"success": true, "table_count": 3}
    """
    try:
        db = get_sql_database()
        count = await schema_index.build_async(db)
        return {"success": True, "table_count": count}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"索引重建失敗：{e}")


@router.post("/upload")
async def upload_file(file: UploadFile = File(...)):
    """
    上傳 CSV 或 Excel 檔案，自動建立為可查詢的 SQLite 資料表。

    - 支援格式：.csv / .xlsx / .xls
    - 大小限制：10 MB
    - 同名檔案重複上傳會覆蓋原資料表
    - 上傳後立刻可以在對話中詢問該資料表的資料

    Returns:
        {
          "table_name": "upload_xxx",   // Agent 可查詢的資料表名稱
          "row_count": 150,
          "columns": ["col1", "col2", ...],
          "message": "成功上傳 xxx.csv"
        }
    """
    # ── 驗證副檔名 ────────────────────────────────────────────────────────
    filename = file.filename or "unknown"
    ext = os.path.splitext(filename)[1].lower()
    if ext not in _ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支援的格式「{ext}」，僅接受 {', '.join(_ALLOWED_EXTENSIONS)}"
        )

    # ── 讀取並驗證大小 ───────────────────────────────────────────────────
    content = await file.read()
    if len(content) > _MAX_FILE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"檔案大小超過限制（最大 10 MB，實際 {len(content) / 1024 / 1024:.1f} MB）"
        )

    # ── 寫入資料庫 ───────────────────────────────────────────────────────
    try:
        results = upload_file_to_db(filename, content)
        total_rows = sum(r["row_count"] for r in results)
        table_names = [r["table_name"] for r in results]

        # 單表：維持舊欄位結構（向下相容），多表：回傳 results 陣列
        if len(results) == 1:
            return {
                "message": f"成功上傳「{filename}」",
                "results": results,
                # 向下相容欄位（讓舊版前端也能讀）
                **results[0],
            }
        else:
            return {
                "message": f"成功上傳「{filename}」，共 {len(results)} 個工作表",
                "results": results,
                "total_tables": len(results),
                "total_rows": total_rows,
                "table_names": table_names,
            }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"上傳失敗：{e}")


# ── Phase 3-A：SQL 編輯器重新執行 ──────────────────────────────────────────

@router.post("/execute")
async def execute_sql(request: ExecuteSQLRequest):
    """
    3-A：直接執行使用者修改後的 SELECT SQL。

    安全限制：
    - 僅允許 SELECT 語句開頭
    - 禁止 INSERT / UPDATE / DELETE / DROP 等寫入關鍵字

    Returns:
        {"sql": "...", "columns": [...], "rows": [[...], ...], "row_count": N}
    """
    sql = request.sql.strip()

    # 允許 SELECT 或 WITH（CTE）開頭；WITH 的安全性由下方 AST 守衛驗證
    if not re.match(r'^\s*(SELECT|WITH)\b', sql, re.IGNORECASE):
        raise HTTPException(status_code=400, detail="僅允許 SELECT 查詢")

    if _DANGEROUS_PATTERNS.search(sql):
        raise HTTPException(status_code=400, detail="SQL 包含不允許的操作（禁止寫入指令）")

    # SQL AST 守衛：阻擋對敏感表的任何引用（含 CTE/子查詢繞法）
    from app.core.sql_guard import assert_sql_safe, SQLGuardError
    try:
        assert_sql_safe(sql)
    except SQLGuardError as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        db = get_sql_database()
        result_str = db.run(sql)
        parsed = _parse_execute_result(result_str, sql)
        return {"sql": sql, **parsed}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"SQL 執行失敗：{e}")


# ── Excel 匯出 ──────────────────────────────────────────────────────────────

def _looks_like_year_column(col_name: str, values: list) -> bool:
    """
    判斷一欄是否「年份/ID」類，這類數字不該套千分位。
    - 欄名含 year/年/id/編號/代碼/date/日期 → True
    - 全部是 1900~2999 的整數 → 視為年份 → True
    """
    name = col_name.lower()
    if re.search(r'(year|年|date|日期|月份)', name) or name == 'id' or name.endswith('_id') or name.endswith('id'):
        return True
    nums = [v for v in values if isinstance(v, (int, float)) and not isinstance(v, bool)]
    if nums and all(float(v).is_integer() and 1900 <= v <= 2999 for v in nums):
        return True
    return False


@router.post("/export-excel")
async def export_excel(req: ExportExcelRequest):
    """
    將前端目前顯示的表格資料匯出成帶格式的 .xlsx。

    格式處理：
    - 標題列粗體 + 置中
    - 凍結首列（freeze_panes）
    - 數值欄自動套千分位（#,##0.##），但跳過年份/ID 欄
    - 欄寬依內容自動調整（上限 40）
    """
    try:
        import pandas as pd
        from openpyxl.styles import Font, Alignment
    except ImportError:
        raise HTTPException(status_code=500, detail="伺服器缺少 pandas / openpyxl 套件")

    if not req.columns or not req.rows:
        raise HTTPException(status_code=400, detail="沒有可匯出的資料")

    title = (req.title or "data").strip() or "data"

    try:
        df = pd.DataFrame(req.rows, columns=req.columns)

        buf = io.BytesIO()
        sheet_name = re.sub(r'[\\/?*\[\]:]', '_', title)[:31]  # Excel sheet 名稱限制
        with pd.ExcelWriter(buf, engine='openpyxl') as writer:
            df.to_excel(writer, index=False, sheet_name=sheet_name)
            ws = writer.sheets[sheet_name]

            # 標題列：粗體 + 置中
            for cell in ws[1]:
                cell.font = Font(bold=True)
                cell.alignment = Alignment(horizontal='center')

            # 凍結首列
            ws.freeze_panes = 'A2'

            # 逐欄處理：數值格式化 + 欄寬
            for col_idx, col in enumerate(df.columns, start=1):
                letter = ws.cell(row=1, column=col_idx).column_letter
                col_values = df[col].tolist()

                is_numeric = pd.api.types.is_numeric_dtype(df[col])
                skip_fmt = _looks_like_year_column(str(col), col_values)

                if is_numeric and not skip_fmt:
                    for row_idx in range(2, len(df) + 2):
                        ws.cell(row=row_idx, column=col_idx).number_format = '#,##0.##'

                # 欄寬（取前 50 列估算）
                sample = [str(col)] + [str(v) for v in col_values[:50] if v is not None]
                max_len = max(len(s) for s in sample) if sample else 10
                ws.column_dimensions[letter].width = min(max_len + 2, 40)

        buf.seek(0)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Excel 產生失敗：{e}")

    # Content-Disposition 用 ASCII 安全檔名（中文等非 ASCII 字元全替換為 _）
    # 注意：\w 在 Python 預設匹配 Unicode，必須限定 a-zA-Z0-9
    safe_name = re.sub(r'[^a-zA-Z0-9_\-]', '_', title).strip('_') or "data"
    filename = f"{safe_name}_{int(time.time())}.xlsx"
    return StreamingResponse(
        buf,
        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers={'Content-Disposition': f'attachment; filename="{filename}"'},
    )


# ── Phase 3-E：動態查詢建議 ────────────────────────────────────────────────

# 欄位分類用的輔助判斷
_ID_LIKE_NAMES = {"id", "index", "編號", "代碼", "code", "key", "序號", "uuid", "guid"}


def _is_id_column(name: str) -> bool:
    """是否為 id / 主鍵 / 代碼類欄位（這類做分布或聚合沒意義）"""
    n = name.lower()
    return n in _ID_LIKE_NAMES or n == "id" or n.endswith("_id") or n.endswith("id")


def _is_numeric_type(sa_type) -> bool:
    s = str(sa_type).upper()
    return any(k in s for k in ("INT", "REAL", "FLOAT", "NUMERIC", "DECIMAL", "DOUBLE"))


def _is_text_type(sa_type) -> bool:
    s = str(sa_type).upper()
    return any(k in s for k in ("CHAR", "TEXT", "CLOB", "STRING"))


# 類別型欄位關鍵字（適合做分布）vs 高基數欄位（name/title，分布無意義）
_CATEGORY_HINTS = ("category", "類別", "department", "部門", "region", "地區",
                   "type", "類型", "status", "狀態", "position", "職位", "group", "組", "類")
_HIGH_CARDINALITY_HINTS = ("name", "姓名", "title", "標題", "description", "描述",
                           "備註", "note", "email", "phone", "address", "地址")


def _pick_distribution_column(text_cols: list) -> str:
    """從文字欄位中挑最適合做分布的：優先類別型，其次非高基數欄，最後才退回任意文字欄"""
    if not text_cols:
        return None
    # 1. 類別關鍵字
    for c in text_cols:
        if any(h in c.lower() for h in _CATEGORY_HINTS):
            return c
    # 2. 避開 name/title 等高基數欄
    for c in text_cols:
        if not any(h in c.lower() for h in _HIGH_CARDINALITY_HINTS):
            return c
    # 3. 都沒有就用第一個
    return text_cols[0]


@router.get("/suggestions")
async def get_suggestions():
    """
    根據目前資料庫中的「使用者資料表」生成**合理的**動態查詢建議。

    設計（修正舊版「分析 id 的分布」這類無意義句子）：
    - 用 SQLAlchemy inspector 取欄位型別，不再用 regex 猜
    - 跳過 id / 主鍵 / 代碼類欄位
    - 數值欄 → 聚合建議（總和與平均）
    - 文字欄 → 分布建議
    - 沒有合適欄位才退回「查詢前 10 筆」
    - 只回動態題；通用公版題由前端負責，確保無論有無資料都有引導

    Returns:
        {"suggestions": [...]}  # 無使用者資料表時回傳空陣列
    """
    try:
        from app.db.connection import get_engine
        from sqlalchemy import inspect as sa_inspect

        db = get_sql_database()
        all_tables = db.get_usable_table_names()
        _INTERNAL_TABLES = {"app_settings", "alembic_version"}
        user_tables = [
            t for t in all_tables
            if not t.startswith("chat_") and t not in _INTERNAL_TABLES
        ]

        if not user_tables:
            return {"suggestions": []}  # 公版由前端提供

        insp = sa_inspect(get_engine())
        suggestions: list[str] = []

        # 最多針對前 2 張表生成，避免 chips 過多
        for table in user_tables[:2]:
            try:
                cols = insp.get_columns(table)
            except Exception:
                cols = []

            num_col = next(
                (c["name"] for c in cols
                 if _is_numeric_type(c["type"]) and not _is_id_column(c["name"])),
                None,
            )
            text_cols = [
                c["name"] for c in cols
                if _is_text_type(c["type"]) and not _is_id_column(c["name"])
            ]
            txt_col = _pick_distribution_column(text_cols)

            if num_col:
                suggestions.append(f"統計 {table} 的「{num_col}」總和與平均")
            if txt_col:
                suggestions.append(f"分析 {table} 各「{txt_col}」的分布")
            if not num_col and not txt_col:
                suggestions.append(f"查詢 {table} 前 10 筆資料")

        return {"suggestions": suggestions[:4]}

    except Exception:
        return {"suggestions": []}
