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


@router.get("/user-tables")
async def list_user_tables():
    """
    模組1：列出使用者業務表的詳細資訊（表名、筆數、欄位數、是否為上傳表）。
    供「表管理」UI 顯示。系統/後台表已由 get_usable_table_names 排除。
    """
    from app.db.connection import get_engine, _AGENT_IGNORE_TABLES
    from sqlalchemy import inspect as sa_inspect, text as sa_text

    # 用 inspector 直接列表（不經 SQLDatabase 的 lru_cache，確保即時反映新建/刪除的表）
    engine = get_engine()
    insp = sa_inspect(engine)
    names = [
        t for t in insp.get_table_names()
        if not t.startswith("chat_") and t not in _AGENT_IGNORE_TABLES
    ]
    result = []
    with engine.connect() as conn:
        for name in names:
            try:
                cols = insp.get_columns(name)
                # 表名來自 inspector，非使用者輸入，但仍用 quoted identifier 保險
                row_count = conn.execute(sa_text(f'SELECT COUNT(*) FROM "{name}"')).scalar()
            except Exception:
                cols, row_count = [], None
            result.append({
                "name": name,
                "row_count": row_count,
                "column_count": len(cols),
                "columns": [c["name"] for c in cols],
                "is_upload": name.startswith("upload_"),
            })
    return {"tables": result}


@router.delete("/tables/{table_name}")
async def delete_table(table_name: str):
    """
    模組1：刪除使用者上傳的資料表（破壞性操作，嚴格限制）。

    安全限制：
    - 只允許刪除 upload_ 前綴的表（使用者上傳的）
    - 範例表（sales/employees）、系統/後台表一律拒絕
    - 表名嚴格驗證（只允許英數底線），防 SQL injection
    - 用 quoted identifier 執行 DROP
    """
    from app.db.connection import get_engine, _AGENT_IGNORE_TABLES, refresh_sql_database
    from sqlalchemy import inspect as sa_inspect, text as sa_text

    # 1. 表名格式驗證（防 injection）
    if not re.match(r'^[A-Za-z_][A-Za-z0-9_]*$', table_name):
        raise HTTPException(status_code=400, detail="無效的資料表名稱")

    # 2. 只允許刪 upload_ 前綴
    if not table_name.startswith("upload_"):
        raise HTTPException(status_code=403, detail="僅允許刪除上傳的資料表（upload_ 開頭）")

    # 3. 系統/後台表雙重保險
    if table_name in _AGENT_IGNORE_TABLES or table_name.startswith("chat_"):
        raise HTTPException(status_code=403, detail="系統表不可刪除")

    # 4. 確認存在
    engine = get_engine()
    if table_name not in set(sa_inspect(engine).get_table_names()):
        raise HTTPException(status_code=404, detail=f"找不到資料表「{table_name}」")

    # 5. 執行 DROP（表名已通過嚴格驗證 + quoted）
    try:
        with engine.begin() as conn:
            conn.execute(sa_text(f'DROP TABLE "{table_name}"'))
        refresh_sql_database()
        # 同步清掉該表的語意設定（避免殘留）
        try:
            from app.core import semantic_store as sem
            for s in sem.list_semantics(table_name=table_name):
                sem.delete_semantic(s["id"])
        except Exception:
            pass
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"刪除失敗：{e}")

    return {"deleted": table_name}


@router.get("/graph")
async def get_schema_graph():
    """
    模組3：知識圖譜 — 回傳資料表/欄位的節點與關聯邊，供前端 ECharts force graph 繪製。

    節點：
    - 表節點（category=table）
    - 欄位節點（category=column）
    邊：
    - 表→欄位（屬於）
    - 外鍵關聯（FK，明確）
    - 同名欄位推測關聯（heuristic：不同表有同名欄位，且看起來像 id/key）

    只涵蓋使用者業務表（排除系統/後台表）。
    """
    from app.db.connection import get_engine, _AGENT_IGNORE_TABLES
    from sqlalchemy import inspect as sa_inspect

    engine = get_engine()
    insp = sa_inspect(engine)
    tables = [
        t for t in insp.get_table_names()
        if not t.startswith("chat_") and t not in _AGENT_IGNORE_TABLES
    ]

    nodes = []
    links = []
    # 收集 欄位名 → [表] 的對應（用於同名欄位關聯推測）
    col_to_tables: dict[str, list[str]] = {}

    for tbl in tables:
        nodes.append({"id": f"t:{tbl}", "name": tbl, "category": "table"})
        try:
            cols = insp.get_columns(tbl)
        except Exception:
            cols = []
        for c in cols:
            col_id = f"c:{tbl}.{c['name']}"
            nodes.append({"id": col_id, "name": c["name"], "category": "column", "table": tbl})
            links.append({"source": f"t:{tbl}", "target": col_id, "type": "has"})
            col_to_tables.setdefault(c["name"].lower(), []).append(tbl)

        # 明確外鍵
        try:
            for fk in insp.get_foreign_keys(tbl):
                ref_tbl = fk.get("referred_table")
                if ref_tbl and ref_tbl in tables:
                    links.append({"source": f"t:{tbl}", "target": f"t:{ref_tbl}", "type": "fk"})
        except Exception:
            pass

    # 同名欄位推測關聯（只挑像 key 的欄位：id/_id/code/key 結尾，且出現在 ≥2 表）
    def looks_like_key(name: str) -> bool:
        n = name.lower()
        return n == "id" or n.endswith("_id") or n.endswith("id") or n.endswith("code") or n.endswith("key")

    seen_pairs = set()
    for col, tbls in col_to_tables.items():
        if len(tbls) >= 2 and looks_like_key(col):
            for i in range(len(tbls)):
                for j in range(i + 1, len(tbls)):
                    pair = tuple(sorted((tbls[i], tbls[j])))
                    if pair not in seen_pairs:
                        seen_pairs.add(pair)
                        links.append({"source": f"t:{pair[0]}", "target": f"t:{pair[1]}",
                                      "type": "guess", "via": col})

    return {
        "nodes": nodes,
        "links": links,
        "table_count": len(tables),
    }


def _simplify_type(sa_type: str) -> str:
    """SQLAlchemy 型別字串 → 簡短顯示（VARCHAR(255) → VARCHAR，DOUBLE PRECISION → FLOAT）"""
    s = sa_type.upper()
    if "INT" in s:
        return "INTEGER"
    if any(k in s for k in ("REAL", "FLOAT", "DOUBLE", "NUMERIC", "DECIMAL")):
        return "FLOAT"
    if any(k in s for k in ("CHAR", "TEXT", "CLOB", "STRING")):
        return "TEXT"
    if "TIMESTAMP" in s or "DATETIME" in s:
        return "DATETIME"
    if "DATE" in s:
        return "DATE"
    if "BOOL" in s:
        return "BOOL"
    return s.split("(")[0].strip()


@router.get("/er-model")
async def get_er_model():
    """
    數據建模（模組3 ER 卡片圖）：回傳每張使用者表的完整結構 + 表間關聯，
    供前端繪製 ER 卡片圖（表卡片 + 欄位 + 主鍵 + 關聯線）。

    結構：
    {
      "tables": [{"name", "columns": [{"name","type","primary_key","nullable"}]}],
      "relations": [{"from","to","via","type":"fk"|"guess"}]
    }
    """
    from app.db.connection import get_engine, _AGENT_IGNORE_TABLES
    from sqlalchemy import inspect as sa_inspect

    engine = get_engine()
    insp = sa_inspect(engine)
    table_names = [
        t for t in insp.get_table_names()
        if not t.startswith("chat_") and t not in _AGENT_IGNORE_TABLES
    ]

    tables = []
    col_to_tables: dict[str, list[str]] = {}
    relations = []

    for tbl in table_names:
        try:
            cols = insp.get_columns(tbl)
            pk_cols = set(insp.get_pk_constraint(tbl).get("constrained_columns") or [])
        except Exception:
            cols, pk_cols = [], set()

        col_list = []
        for c in cols:
            name = c["name"]
            col_list.append({
                "name": name,
                "type": _simplify_type(str(c["type"])),
                "primary_key": name in pk_cols,
                "nullable": bool(c.get("nullable", True)),
            })
            col_to_tables.setdefault(name.lower(), []).append(tbl)
        tables.append({"name": tbl, "columns": col_list})

        # 明確外鍵
        try:
            for fk in insp.get_foreign_keys(tbl):
                ref = fk.get("referred_table")
                cols_fk = fk.get("constrained_columns") or []
                if ref and ref in table_names:
                    relations.append({
                        "from": tbl, "to": ref,
                        "via": cols_fk[0] if cols_fk else "", "type": "fk",
                    })
        except Exception:
            pass

    # 同名 key 欄位推測關聯
    def looks_like_key(n: str) -> bool:
        n = n.lower()
        return n == "id" or n.endswith("_id") or n.endswith("id") or n.endswith("code") or n.endswith("key")

    seen = set()
    for col, tbls in col_to_tables.items():
        if len(tbls) >= 2 and looks_like_key(col):
            for i in range(len(tbls)):
                for j in range(i + 1, len(tbls)):
                    pair = tuple(sorted((tbls[i], tbls[j])))
                    if pair not in seen:
                        seen.add(pair)
                        relations.append({"from": pair[0], "to": pair[1], "via": col, "type": "guess"})

    return {"tables": tables, "relations": relations}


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


# ── 追加資料到「現有資料表」（與「建立新表分析」是不同功能）─────────────────────
#
# 設計區分：
# - /upload          → 建立新表 upload_xxx（整張覆蓋）。用途：帶新資料進來分析。
# - /tables/{n}/append → 追加列到既有表（不覆蓋、不建新表）。用途：每月新增一批資料。
#
# 安全：系統表（app_settings / chat_ / alembic_version）一律拒絕寫入。

# 不允許被追加/匯出範本的系統表
_NON_EDITABLE_TABLES = {"app_settings", "alembic_version"}


def _assert_editable_table(table_name: str):
    """確認資料表可被編輯（存在、非系統表）。失敗則 raise HTTPException。"""
    if table_name in _NON_EDITABLE_TABLES or table_name.startswith("chat_"):
        raise HTTPException(status_code=403, detail=f"系統表「{table_name}」不允許編輯")
    from app.db.connection import get_engine
    from sqlalchemy import inspect as sa_inspect
    insp = sa_inspect(get_engine())
    if table_name not in insp.get_table_names():
        raise HTTPException(status_code=404, detail=f"找不到資料表「{table_name}」")
    return insp


def _friendly_type(sa_type) -> tuple[str, str]:
    """SQLAlchemy 型別 → (友善型別名, 格式/範例說明)"""
    s = str(sa_type).upper()
    if any(k in s for k in ("TIMESTAMP", "DATETIME")):
        return "日期時間", "格式 YYYY-MM-DD HH:MM:SS，例：2026-01-31 14:30:00"
    if "DATE" in s:
        return "日期", "格式 YYYY-MM-DD，例：2026-01-31"
    if "BOOL" in s:
        return "布林", "填 true 或 false"
    if any(k in s for k in ("INT",)):
        return "整數", "不含小數點，例：100"
    if any(k in s for k in ("NUMERIC", "DECIMAL", "REAL", "FLOAT", "DOUBLE")):
        return "數字", "可含小數，例：1234.56（勿加千分位逗號）"
    return "文字", "一般文字，例：台北"


def _column_specs(insp, table_name: str) -> list[dict]:
    """
    回傳每個欄位的規格：
    name, friendly_type, format_hint, required, is_auto
    is_auto=True 代表由資料庫自動產生（如自增 id），上傳時不需填、會被忽略。
    """
    cols = insp.get_columns(table_name)
    try:
        pk_cols = set(insp.get_pk_constraint(table_name).get("constrained_columns") or [])
    except Exception:
        pk_cols = set()

    specs = []
    for c in cols:
        name = c["name"]
        type_str = str(c["type"]).upper()
        is_integer_pk = (name in pk_cols) and ("INT" in type_str)
        # 自增/有預設值的主鍵 → 視為自動產生
        is_auto = is_integer_pk and (bool(c.get("autoincrement")) or c.get("default") is not None)
        # 對 pandas to_sql 建的 upload_ 表，通常沒有 PK；這裡 id 名稱也保守視為自動
        if name.lower() == "id" and is_integer_pk:
            is_auto = True

        friendly, hint = _friendly_type(c["type"])
        required = (not c.get("nullable", True)) and (not is_auto) and (c.get("default") is None)
        specs.append({
            "name": name,
            "friendly_type": friendly,
            "format_hint": hint,
            "required": required,
            "is_auto": is_auto,
        })
    return specs


@router.get("/tables/{table_name}/columns")
async def get_table_columns(table_name: str):
    """
    回傳指定表的欄位規格（給前端顯示「上傳格式說明」用）。
    """
    insp = _assert_editable_table(table_name)
    specs = _column_specs(insp, table_name)
    fillable = [s for s in specs if not s["is_auto"]]
    return {
        "table": table_name,
        "columns": specs,
        "fillable_columns": [s["name"] for s in fillable],
    }


@router.get("/tables/{table_name}/template")
async def download_table_template(table_name: str):
    """
    下載該表的上傳範本（.xlsx）：
    - 「資料」工作表：第一列是欄位標題（只含需填欄位）、第二列是範例值
    - 「欄位說明」工作表：每欄的型別、是否必填、格式範例
    依此範本填好後，用 /tables/{name}/append 追加。
    """
    try:
        import pandas as pd  # noqa: F401（確保環境有 pandas）
        from openpyxl import Workbook
        from openpyxl.styles import Font, Alignment, PatternFill
    except ImportError:
        raise HTTPException(status_code=500, detail="伺服器缺少 openpyxl / pandas")

    insp = _assert_editable_table(table_name)
    specs = _column_specs(insp, table_name)
    fillable = [s for s in specs if not s["is_auto"]]
    if not fillable:
        raise HTTPException(status_code=400, detail="此表沒有可填寫的欄位")

    # 範例值（依型別給合理示範）
    def example_for(friendly: str) -> str:
        return {
            "日期時間": "2026-01-31 14:30:00",
            "日期": "2026-01-31",
            "布林": "true",
            "整數": "100",
            "數字": "1234.56",
            "文字": "範例文字",
        }.get(friendly, "範例")

    wb = Workbook()
    # Sheet 1：資料（標題 + 一列範例）
    ws = wb.active
    ws.title = "資料"
    header_fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    for idx, s in enumerate(fillable, start=1):
        c = ws.cell(row=1, column=idx, value=s["name"])
        c.font = Font(bold=True, color="FFFFFF")
        c.alignment = Alignment(horizontal="center")
        c.fill = header_fill
        ws.cell(row=2, column=idx, value=example_for(s["friendly_type"]))
        ws.column_dimensions[c.column_letter].width = max(len(s["name"]) + 4, 16)
    ws.freeze_panes = "A2"

    # Sheet 2：欄位說明
    ws2 = wb.create_sheet("欄位說明")
    headers = ["欄位名稱", "型別", "必填", "格式 / 範例"]
    for idx, h in enumerate(headers, start=1):
        c = ws2.cell(row=1, column=idx, value=h)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = header_fill
        c.alignment = Alignment(horizontal="center")
    for r, s in enumerate(fillable, start=2):
        ws2.cell(row=r, column=1, value=s["name"])
        ws2.cell(row=r, column=2, value=s["friendly_type"])
        ws2.cell(row=r, column=3, value="必填" if s["required"] else "選填")
        ws2.cell(row=r, column=4, value=s["format_hint"])
    for col, w in zip("ABCD", (18, 12, 8, 44)):
        ws2.column_dimensions[col].width = w
    # 註記：自動欄位提示
    auto_cols = [s["name"] for s in specs if s["is_auto"]]
    if auto_cols:
        note_row = len(fillable) + 3
        ws2.cell(row=note_row, column=1,
                 value=f"註：{', '.join(auto_cols)} 由系統自動產生，請勿填寫。")

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    safe = re.sub(r'[^a-zA-Z0-9_\-]', '_', table_name) or "table"
    return StreamingResponse(
        buf,
        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers={'Content-Disposition': f'attachment; filename="{safe}_template.xlsx"'},
    )


@router.post("/tables/{table_name}/append")
async def append_rows_to_table(table_name: str, file: UploadFile = File(...)):
    """
    把上傳檔案的列「追加」到現有資料表（不覆蓋、不建新表）。

    驗證：
    - 系統表拒絕
    - 檔案欄位必須是該表欄位的子集（不允許未知欄位）
    - 所有「必填」欄位都要有
    - 自動欄位（如自增 id）若出現在檔案中會被忽略
    - 日期 / 數字欄位會嘗試轉型，轉不動的列會回報
    """
    try:
        import pandas as pd
    except ImportError:
        raise HTTPException(status_code=500, detail="伺服器缺少 pandas")

    insp = _assert_editable_table(table_name)
    specs = _column_specs(insp, table_name)
    spec_by_name = {s["name"]: s for s in specs}
    fillable_names = {s["name"] for s in specs if not s["is_auto"]}
    required_names = {s["name"] for s in specs if s["required"]}

    # 讀檔
    filename = file.filename or "unknown"
    ext = os.path.splitext(filename)[1].lower()
    if ext not in _ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"不支援的格式「{ext}」，僅接受 .csv / .xlsx / .xls")
    content = await file.read()
    if len(content) > _MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="檔案超過 10 MB")

    try:
        if ext == ".csv":
            df = pd.read_csv(io.BytesIO(content))
        else:
            df = pd.read_excel(io.BytesIO(content))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"檔案無法解析：{e}")

    if df.empty:
        raise HTTPException(status_code=400, detail="檔案沒有資料列")

    # 丟掉自動欄位（如 id），避免跟資料庫自增衝突
    auto_names = {s["name"] for s in specs if s["is_auto"]}
    df = df[[c for c in df.columns if c not in auto_names]]

    file_cols = set(df.columns)
    # 未知欄位 → 拒絕（避免使用者用錯範本）
    unknown = file_cols - fillable_names
    if unknown:
        raise HTTPException(
            status_code=400,
            detail=f"檔案含有此表沒有的欄位：{', '.join(sorted(unknown))}。請用「下載範本」對照欄位名稱。"
        )
    # 缺少必填欄位
    missing_required = required_names - file_cols
    if missing_required:
        raise HTTPException(
            status_code=400,
            detail=f"缺少必填欄位：{', '.join(sorted(missing_required))}"
        )

    # 型別轉換（日期 / 數字），記錄轉不動的欄位
    coercion_errors = []
    for col in df.columns:
        ft = spec_by_name[col]["friendly_type"]
        if ft in ("日期", "日期時間"):
            converted = pd.to_datetime(df[col], errors="coerce")
            bad = converted.isna() & df[col].notna()
            if bad.any():
                coercion_errors.append(f"「{col}」有 {int(bad.sum())} 列不是有效日期")
            # 純日期欄位只保留日期部分（避免存進多餘的 00:00:00）
            df[col] = converted.dt.date if ft == "日期" else converted
        elif ft in ("整數", "數字"):
            converted = pd.to_numeric(df[col], errors="coerce")
            bad = converted.isna() & df[col].notna()
            if bad.any():
                coercion_errors.append(f"「{col}」有 {int(bad.sum())} 列不是有效數字")
            df[col] = converted

    if coercion_errors:
        raise HTTPException(
            status_code=400,
            detail="格式錯誤，未寫入任何資料：" + "；".join(coercion_errors)
        )

    # 追加寫入（append，不覆蓋）
    try:
        from app.db.connection import get_engine, refresh_sql_database
        engine = get_engine()
        df.to_sql(table_name, engine, if_exists="append", index=False)
        refresh_sql_database()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"寫入失敗：{e}")

    return {
        "table": table_name,
        "appended_rows": len(df),
        "message": f"成功追加 {len(df)} 列到「{table_name}」",
    }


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
