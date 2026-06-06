"""
資料庫連線管理模組
"""
import io
import os
import re
from functools import lru_cache
from typing import Optional
from datetime import datetime

from sqlalchemy import create_engine, MetaData, Table, Column, Integer, String, Float, Date, DateTime, func, ForeignKey, text, inspect
from langchain_community.utilities import SQLDatabase

from app.config import get_settings

# data + chat 相關表 → app.db（Agent 可查詢的資料庫）
metadata = MetaData()

# 機密設定表 → settings.db（獨立資料庫，Agent 完全碰不到）
# 安全設計：app_settings 存著 LLM API key 明文，必須與 Agent 可查詢的資料實體隔離，
# 因為 SQLDatabase 的 ignore_tables 只遮蔽 list_tables，擋不住 db.run() 的直接 SELECT。
settings_metadata = MetaData()

sales_table = Table(
    'sales', metadata,
    Column('id', Integer, primary_key=True, autoincrement=True),
    Column('product_name', String, nullable=False),
    Column('category', String, nullable=False),
    Column('quantity', Integer, nullable=False),
    Column('price', Float, nullable=False),
    Column('sale_date', Date, nullable=False),
    Column('region', String, nullable=False),
)

employees_table = Table(
    'employees', metadata,
    Column('id', Integer, primary_key=True, autoincrement=True),
    Column('name', String, nullable=False),
    Column('department', String, nullable=False),
    Column('position', String, nullable=False),
    Column('salary', Float, nullable=False),
    Column('hire_date', Date, nullable=False),
)

chat_sessions_table = Table(
    'chat_sessions', metadata,
    Column('id', String, primary_key=True),
    Column('title', String, nullable=False),
    Column('created_at', DateTime, server_default=func.now()),
    Column('updated_at', DateTime, server_default=func.now(), onupdate=func.now()),
)

chat_messages_table = Table(
    'chat_messages', metadata,
    Column('id', Integer, primary_key=True, autoincrement=True),
    Column('session_id', String, ForeignKey('chat_sessions.id', ondelete='CASCADE'), nullable=False),
    Column('role', String, nullable=False),
    Column('content', String, nullable=False),
    Column('sql_query', String, nullable=True),
    Column('created_at', DateTime, server_default=func.now()),
)

# 應用設定表（取代本地 JSON 檔案，以支援 Vercel 唯讀檔案系統）
# 注意：掛在 settings_metadata（→ settings.db），不在 metadata（→ app.db），
# 確保 init_sample_database 的 metadata.create_all() 不會把它建進 Agent 可查詢的 app.db。
app_settings_table = Table(
    'app_settings', settings_metadata,
    Column('key', String, primary_key=True),
    Column('value', String, nullable=False),
)

# 模組 5：樣本訓練 — few-shot SQL 範例庫
# 存在主庫（metadata → app.db / Postgres），但必須加進 _AGENT_IGNORE_TABLES，
# 否則 Agent 會把它當業務資料表查詢。它是平台後台資料，非機密，不需隔離到 settings.db。
sql_samples_table = Table(
    'sql_samples', metadata,
    Column('id', Integer, primary_key=True, autoincrement=True),
    Column('question', String, nullable=False),     # 自然語言問題
    Column('sql', String, nullable=False),           # 對應正確 SQL
    Column('query_type', String, nullable=True),     # 統計/趨勢/明細/比較（選填）
    Column('note', String, nullable=True),           # 推薦理由/備註（選填）
    Column('embedding', String, nullable=True),      # 5b 預留：問題向量（JSON 字串）
    Column('hit_count', Integer, server_default='0'),# 被採用次數
    Column('verified', Integer, server_default='0'), # 是否人工驗證（0/1）
    Column('created_at', DateTime, server_default=func.now()),
    Column('updated_at', DateTime, server_default=func.now(), onupdate=func.now()),
)

# 模組 4：詞語映射 — 口語詞 → 實際欄位值（「完成」→ 'completed'）
# 平台後台資料，同樣加進 ignore，不可被 Agent 當業務表查。
value_mappings_table = Table(
    'value_mappings', metadata,
    Column('id', Integer, primary_key=True, autoincrement=True),
    Column('table_name', String, nullable=True),     # 適用表（空=全域）
    Column('column_name', String, nullable=True),    # 適用欄位（空=不限）
    Column('spoken_term', String, nullable=False),   # 口語詞：「完成」「華東」
    Column('actual_value', String, nullable=False),  # 實際值：completed / EC
    Column('created_at', DateTime, server_default=func.now()),
)

# 模組 2：語意治理 — 表/欄位的業務語意描述（讓 LLM 看懂縮寫欄位）
# column_name 為空 → 整張表的描述；否則為該欄位描述。
schema_semantics_table = Table(
    'schema_semantics', metadata,
    Column('id', Integer, primary_key=True, autoincrement=True),
    Column('table_name', String, nullable=False),    # 哪張表
    Column('column_name', String, nullable=True),    # 哪個欄位（空=整表描述）
    Column('business_desc', String, nullable=False), # 業務描述：「客戶等級，1=一般 2=VIP」
    Column('created_at', DateTime, server_default=func.now()),
    Column('updated_at', DateTime, server_default=func.now(), onupdate=func.now()),
)

def get_engine():
    settings = get_settings()
    db_url = settings.database_url
    
    if db_url.startswith("sqlite:///"):
        # 從 sqlite:///./data/app.db 提取路徑並確保目錄存在
        db_path = db_url.replace("sqlite:///", "")
        
        # 在 Vercel 上遇到 Read-only file system 時，將 SQLite 強制寫入 /tmp
        if os.environ.get("VERCEL") == "1" and not db_path.startswith("/tmp/"):
            db_path = "/tmp/app.db"
            db_url = f"sqlite:///{db_path}"
            
        data_dir = os.path.dirname(db_path)
        if data_dir:
            try:
                os.makedirs(data_dir, exist_ok=True)
            except OSError as e:
                print(f"Warning: Could not create directory {data_dir}: {e}")
                
        kwargs = {"connect_args": {"check_same_thread": False}}
    else:
        kwargs = {}

    return create_engine(db_url, **kwargs)


def _is_sqlite() -> bool:
    """目前的資料庫是否為 SQLite（決定能否做檔案級的物理隔離）"""
    return get_settings().database_url.startswith("sqlite")


@lru_cache
def get_settings_engine():
    """
    機密設定（app_settings，含 API key）專用 engine。

    依資料庫類型分流（關鍵安全設計）：
    - **SQLite**：拆到獨立的 settings.db，與 app.db 實體隔離。Agent 連的是 app.db，
      物理上連不到 settings.db，任何 SQL 都搆不到金鑰。
    - **Postgres 等遠端 DB**：只有一個資料庫，無法檔案級隔離 → 直接重用主 engine
      （省連線數，免費層連線有限）。此時金鑰與資料同庫，防護改由「ignore_tables +
      SQL AST 守衛」負責（守衛是 dialect 無關的，CTE/子查詢都擋）。
    """
    if _is_sqlite():
        db_url = get_settings().database_url
        if os.environ.get("VERCEL") == "1":
            settings_path = "/tmp/settings.db"
        else:
            db_path = db_url.replace("sqlite:///", "")
            data_dir = os.path.dirname(db_path)
            settings_path = os.path.join(data_dir, "settings.db") if data_dir else "settings.db"

        settings_dir = os.path.dirname(settings_path)
        if settings_dir:
            try:
                os.makedirs(settings_dir, exist_ok=True)
            except OSError as e:
                print(f"Warning: Could not create directory {settings_dir}: {e}")

        engine = create_engine(
            f"sqlite:///{settings_path}",
            connect_args={"check_same_thread": False},
        )
        settings_metadata.create_all(engine)
        return engine

    # 非 SQLite：重用主 engine（同一個遠端 DB），確保 app_settings 表存在
    engine = get_engine()
    settings_metadata.create_all(engine)
    return engine


def migrate_settings_out_of_app_db() -> None:
    """
    一次性安全遷移：把 app_settings 從 app.db 搬到獨立的 settings.db，再從 app.db DROP。

    ⚠️ 僅適用於 SQLite。Postgres 等遠端 DB 直接跳過，原因：
    - 遠端 DB 只有一個庫，get_engine 與 get_settings_engine 指向同一處
    - 若照搬「複製→DROP」，會把唯一一份 app_settings（含金鑰）直接刪除 → 災難
    - 遠端 DB 的防護改由 ignore_tables + SQL 守衛負責，app_settings 留在原處即可

    SQLite 安全順序（先複製、確認、再刪除）：
    1. 確保 settings.db 有 app_settings 表
    2. 複製 app.db.app_settings 所有 row → settings.db（同 key 不覆蓋）
    3. 確認複製成功後，才 DROP app.db 的 app_settings
    """
    # Postgres 等遠端 DB：絕不執行搬遷/DROP
    if not _is_sqlite():
        return

    data_engine = get_engine()
    data_insp = inspect(data_engine)
    if "app_settings" not in data_insp.get_table_names():
        return  # app.db 沒有這張表 → 全新安裝或已遷移過，無需處理

    settings_engine = get_settings_engine()  # 內部已 create_all

    # 讀出 app.db 既有設定
    with data_engine.connect() as dconn:
        legacy_rows = dconn.execute(text("SELECT key, value FROM app_settings")).fetchall()

    # 複製到 settings.db（settings.db 已有的 key 不覆蓋，視為較新）
    if legacy_rows:
        with settings_engine.begin() as sconn:
            for key, value in legacy_rows:
                exists = sconn.execute(
                    text("SELECT 1 FROM app_settings WHERE key = :k"), {"k": key}
                ).fetchone()
                if not exists:
                    sconn.execute(
                        text("INSERT INTO app_settings (key, value) VALUES (:k, :v)"),
                        {"k": key, "v": value},
                    )

    # 確認 settings.db 真的有資料後，才從 app.db 移除（DROP 是這次安全修復的必要動作）
    with settings_engine.connect() as sconn:
        migrated = sconn.execute(text("SELECT COUNT(*) FROM app_settings")).scalar()

    if migrated is not None and (migrated > 0 or not legacy_rows):
        with data_engine.begin() as dconn:
            dconn.execute(text("DROP TABLE app_settings"))
        # app.db 結構變了，清掉 Agent SQLDatabase 快取讓它重建
        refresh_sql_database()
        print(f"[Security Migration] app_settings 已搬到 settings.db 並從 app.db 移除（{len(legacy_rows)} 筆）。")

# ── 安全：絕不暴露給 LLM Agent 的系統內部表 ──────────────────────────────────
# app_settings 內含 LLM API key 明文（JSON），若不過濾，Agent 的 sql_db_query
# 工具可被使用者或 prompt injection 誘導 SELECT 出金鑰 → 金鑰外洩。
# chat_* 是對話紀錄，alembic_version 是 migration 版本表，都與資料分析無關。
# sql_samples/value_mappings/schema_semantics 是平台後台資料（模組5/4/2），不可被 Agent 當業務表查。
_AGENT_IGNORE_TABLES = [
    "app_settings", "chat_sessions", "chat_messages", "alembic_version",
    "sql_samples", "value_mappings", "schema_semantics",
]


def _ensure_platform_tables(engine):
    """
    確保平台後台表存在（idempotent）。
    必要性：既有資料庫（sales 已存在）不會跑 init_sample_database，
    這些新表需單獨建立。checkfirst=True 對已存在的表是 no-op。
    """
    for tbl in (sql_samples_table, value_mappings_table, schema_semantics_table):
        try:
            tbl.create(engine, checkfirst=True)
        except Exception as e:
            print(f"[PlatformTables] ensure {tbl.name} failed: {e}")


# 向下相容別名（sample_store.py 仍 import 舊名）
def _ensure_sql_samples_table(engine):
    _ensure_platform_tables(engine)


@lru_cache
def get_sql_database() -> SQLDatabase:
    """獲取 SQLDatabase 實例（用於 LangChain Agent）"""
    engine = get_engine()

    inspector = inspect(engine)
    if "sales" not in inspector.get_table_names():
        init_sample_database(engine)
        # init 後重新取得表清單
        inspector = inspect(engine)

    # 確保平台後台表存在（few-shot 範例、詞語映射、語意治理；既有 DB 也補建）
    _ensure_platform_tables(engine)
    inspector = inspect(engine)

    # 只 ignore 實際存在的表（SQLDatabase 對不存在的 ignore_tables 會拋 ValueError）
    existing_tables = set(inspector.get_table_names())
    ignore_tables = [t for t in _AGENT_IGNORE_TABLES if t in existing_tables]

    # Langchain SQLDatabase wrapper — ignore_tables 讓 Agent 連 list_tables 都看不到這些表
    return SQLDatabase(engine, ignore_tables=ignore_tables)

def get_raw_connection():
    """獲取 SQLAlchemy 連線（用於會話存儲等）"""
    return get_engine().connect()

def init_sample_database(engine):
    """初始化範例資料庫並建立表結構與資料"""
    print(f"Initializing sample database on {engine.url}")
    metadata.create_all(engine)
    
    sales_data = [
        {'product_name': '筆記型電腦', 'category': '電子產品', 'quantity': 15, 'price': 5999.00, 'sale_date': datetime(2024, 1, 15).date(), 'region': '華東'},
        {'product_name': '無線滑鼠', 'category': '電子產品', 'quantity': 80, 'price': 99.00, 'sale_date': datetime(2024, 1, 15).date(), 'region': '華東'},
        {'product_name': '機械鍵盤', 'category': '電子產品', 'quantity': 45, 'price': 299.00, 'sale_date': datetime(2024, 1, 16).date(), 'region': '華北'},
        {'product_name': '顯示器', 'category': '電子產品', 'quantity': 20, 'price': 1299.00, 'sale_date': datetime(2024, 1, 17).date(), 'region': '華南'},
        {'product_name': '辦公椅', 'category': '家具', 'quantity': 30, 'price': 599.00, 'sale_date': datetime(2024, 1, 18).date(), 'region': '華東'},
        {'product_name': '辦公桌', 'category': '家具', 'quantity': 15, 'price': 899.00, 'sale_date': datetime(2024, 1, 18).date(), 'region': '華北'},
        {'product_name': '列印紙', 'category': '辦公用品', 'quantity': 200, 'price': 29.00, 'sale_date': datetime(2024, 1, 19).date(), 'region': '華南'},
        {'product_name': '原子筆', 'category': '辦公用品', 'quantity': 500, 'price': 5.00, 'sale_date': datetime(2024, 1, 19).date(), 'region': '華東'},
        {'product_name': '資料夾', 'category': '辦公用品', 'quantity': 300, 'price': 15.00, 'sale_date': datetime(2024, 1, 20).date(), 'region': '華北'},
        {'product_name': '檯燈', 'category': '家具', 'quantity': 40, 'price': 199.00, 'sale_date': datetime(2024, 1, 20).date(), 'region': '華南'},
        {'product_name': '平板電腦', 'category': '電子產品', 'quantity': 25, 'price': 3299.00, 'sale_date': datetime(2024, 1, 21).date(), 'region': '華東'},
        {'product_name': '耳機', 'category': '電子產品', 'quantity': 60, 'price': 199.00, 'sale_date': datetime(2024, 1, 22).date(), 'region': '華北'},
        {'product_name': '投影機', 'category': '電子產品', 'quantity': 8, 'price': 2999.00, 'sale_date': datetime(2024, 1, 23).date(), 'region': '華南'},
        {'product_name': '書架', 'category': '家具', 'quantity': 12, 'price': 399.00, 'sale_date': datetime(2024, 1, 24).date(), 'region': '華東'},
        {'product_name': '白板', 'category': '辦公用品', 'quantity': 25, 'price': 149.00, 'sale_date': datetime(2024, 1, 25).date(), 'region': '華北'},
    ]
    
    employees_data = [
        {'name': '張偉', 'department': '技術部', 'position': '高級工程師', 'salary': 25000.00, 'hire_date': datetime(2020, 3, 15).date()},
        {'name': '李娜', 'department': '技術部', 'position': '工程師', 'salary': 18000.00, 'hire_date': datetime(2021, 6, 20).date()},
        {'name': '王芳', 'department': '市場部', 'position': '市場經理', 'salary': 22000.00, 'hire_date': datetime(2019, 8, 10).date()},
        {'name': '劉洋', 'department': '市場部', 'position': '市場專員', 'salary': 12000.00, 'hire_date': datetime(2022, 1, 5).date()},
        {'name': '陳明', 'department': '財務部', 'position': '財務主管', 'salary': 20000.00, 'hire_date': datetime(2018, 11, 20).date()},
        {'name': '趙麗', 'department': '財務部', 'position': '會計', 'salary': 15000.00, 'hire_date': datetime(2021, 4, 15).date()},
        {'name': '孫強', 'department': '人事部', 'position': '人事經理', 'salary': 18000.00, 'hire_date': datetime(2020, 7, 1).date()},
        {'name': '周傑', 'department': '技術部', 'position': '技術總監', 'salary': 35000.00, 'hire_date': datetime(2017, 2, 28).date()},
    ]
    
    with engine.begin() as conn:
        conn.execute(sales_table.insert(), sales_data)
        conn.execute(employees_table.insert(), employees_data)
        
    print(f"Sample database initialized with {len(sales_data)} sales records and {len(employees_data)} employees.")

def refresh_sql_database() -> None:
    """
    清除 SQLDatabase 的 lru_cache，強制下次呼叫重建實例。
    用於 CSV/Excel 上傳後，讓 Agent 能看見新資料表。

    設計說明：
    - get_sql_database() 用 @lru_cache 快取 SQLDatabase wrapper
    - 新資料表寫入 SQLite 後，現有實例的 get_usable_table_names() 不會自動更新
    - cache_clear() 後下一次呼叫會重新建立包含新表的 SQLDatabase
    """
    get_sql_database.cache_clear()


def _sanitize_table_name(base: str) -> str:
    """
    將任意字串轉成合法的 SQLite 資料表名稱片段。
    保留 ASCII 字母、數字、底線；中文及特殊字元轉 _；
    若開頭為數字補 tbl_ 前綴。
    """
    s = re.sub(r'[^\w]', '_', base, flags=re.ASCII)
    s = re.sub(r'_+', '_', s).strip('_').lower()
    if not s or s[0].isdigit():
        s = 'tbl_' + s
    return s


def upload_file_to_db(filename: str, file_bytes: bytes) -> list[dict]:
    """
    將 CSV 或 Excel 檔案寫入 SQLite，並刷新 SQLDatabase 快取。

    ── Excel 多 Sheet 支援 ──
    使用 sheet_name=None 一次讀取所有 sheet：
    - 1 個 sheet  → 資料表命名 upload_{file}（向下相容）
    - 多個 sheet  → 每個 sheet 各建一張表，命名 upload_{file}_{sheet}
    - 空 sheet 靜默跳過
    - 同名表重複上傳會覆蓋（if_exists='replace'）

    Returns:
        list of {"table_name": str, "sheet_name": str, "row_count": int, "columns": list[str]}
        CSV 固定回傳長度為 1 的 list。
    """
    try:
        import pandas as pd
    except ImportError:
        raise RuntimeError("請先安裝 pandas：pip install pandas openpyxl")

    ext = os.path.splitext(filename)[1].lower()
    file_base = _sanitize_table_name(os.path.splitext(filename)[0])

    # ── 讀取成 {sheet_name: DataFrame} 的統一格式 ─────────────────────────
    if ext == '.csv':
        df = pd.read_csv(io.BytesIO(file_bytes))
        sheets: dict[str, object] = {'': df}          # sheet_name 留空 → 不加後綴
    elif ext in ('.xlsx', '.xls'):
        # sheet_name=None → 回傳 OrderedDict{sheet_name: DataFrame}
        sheets = pd.read_excel(io.BytesIO(file_bytes), sheet_name=None)
    else:
        raise ValueError(f"不支援的格式「{ext}」，僅接受 .csv / .xlsx / .xls")

    if not sheets:
        raise ValueError("檔案沒有可讀取的資料")

    # ── 決定資料表命名策略 ────────────────────────────────────────────────
    # 只有一個 sheet（含 CSV）→ 不加 sheet 後綴，維持現有命名
    use_suffix = len(sheets) > 1

    engine = get_engine()
    results = []

    seen_names: set[str] = set()   # 避免同名表覆蓋彼此

    for idx, (sheet_label, df) in enumerate(sheets.items()):
        # 跳過空 sheet
        if df is None or df.empty:
            continue

        # 構造資料表名稱
        if use_suffix and sheet_label:
            sheet_part = _sanitize_table_name(str(sheet_label))
            # 純中文 sheet 名稱 sanitize 後可能只剩 tbl_ 或完全為空
            # → fallback 用 sheetN（1-based index）
            if not sheet_part or sheet_part == 'tbl_':
                sheet_part = f"sheet{idx + 1}"
            table_name = f"upload_{file_base}_{sheet_part}"
        else:
            table_name = f"upload_{file_base}"

        # 若衝突（理論上不應發生，但防禦）→ 加數字後綴
        if table_name in seen_names:
            table_name = f"{table_name}_{idx + 1}"
        seen_names.add(table_name)

        # 寫入 SQLite（同名覆蓋）
        df.to_sql(table_name, engine, if_exists='replace', index=False)

        results.append({
            "table_name": table_name,
            "sheet_name": str(sheet_label) if sheet_label else filename,
            "row_count": len(df),
            "columns": list(df.columns),
        })

    if not results:
        raise ValueError("所有 Sheet 均為空，沒有資料可寫入")

    # ── 刷新 SQLDatabase 快取（讓 Agent 看到新表）────────────────────────
    refresh_sql_database()

    # ── 讓 schema 索引在下次 query 時重建 ────────────────────────────────
    try:
        from app.core.schema_index import schema_index
        schema_index.invalidate()
    except Exception:
        pass

    return results


def get_database_schema() -> dict:
    """获取数据库结构信息"""
    db = get_sql_database()
    tables = db.get_usable_table_names()
    
    schema = {
        "dialect": db.dialect,
        "tables": []
    }
    
    engine = get_engine()
    inspector = inspect(engine)
    
    for table in tables:
        if table.startswith("chat_"):
            continue
            
        columns = inspector.get_columns(table)
        
        with engine.connect() as conn:
            row_count = conn.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar()
            
        table_info = {
            "name": table,
            "columns": [
                {
                    "name": col["name"],
                    "type": str(col["type"]),
                    "nullable": col["nullable"],
                    "primary_key": col.get("primary_key", 0) > 0
                }
                for col in columns
            ],
            "row_count": row_count
        }
        schema["tables"].append(table_info)
    
    return schema
