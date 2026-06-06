"""
FastAPI 應用入口
"""
import asyncio
import os
from contextlib import asynccontextmanager

# 關閉 langchain verbose（避免 langchain_core 讀取舊版屬性時的 deprecation warning）
try:
    from langchain.globals import set_verbose
    set_verbose(False)
except Exception:
    pass

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.api import chat, session, database, settings as api_settings, samples, semantics
from app.db.connection import get_sql_database, migrate_settings_out_of_app_db

settings = get_settings()


async def _build_schema_index_background():
    """
    背景任務：應用啟動後非同步建立 schema 索引。

    Phase 2-C 設計：
    - 不阻塞主應用啟動（asyncio.create_task 非同步執行）
    - 失敗時只 print warning，不影響服務可用性
    - 若 API key 未設定，build_async 內部會提前退出（回傳 0）
    """
    try:
        # 短暫 sleep 讓主應用完全就緒再開始 embed API 呼叫
        await asyncio.sleep(2)
        from app.core.schema_index import schema_index
        db = get_sql_database()
        count = await schema_index.build_async(db)
        if count > 0:
            print(f"[SchemaIndex] Background build complete: {count} tables indexed.")
        else:
            print("[SchemaIndex] Background build skipped (no API key or no tables).")
    except Exception as e:
        print(f"[SchemaIndex] Background build failed: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """應用生命週期管理"""
    # 安全遷移：把 app_settings（含 API key）搬離 Agent 可查詢的 app.db
    # 必須在 get_sql_database() 之前，確保 Agent 建立時 app.db 已無此表
    try:
        migrate_settings_out_of_app_db()
    except Exception as e:
        print(f"[Security Migration] 遷移失敗（不阻斷啟動）：{e}")

    # 啟動時：初始化資料庫
    get_sql_database()
    print("Application started, database initialized.")

    # Phase 2-C：背景建立 schema embedding 索引（不阻塞啟動）
    asyncio.create_task(_build_schema_index_background())

    yield

    # 關閉時：清理資源
    print("Application shutting down.")


# 建立 FastAPI 應用
app = FastAPI(
    title=settings.app_name,
    description="智能數據分析助理 - 基於 LangChain + Qwen3 的自然語言資料庫查詢系統",
    version="1.0.0",
    lifespan=lifespan,
)

# 配置 CORS 中間件
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 註冊 API 路由
app.include_router(session.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(database.router, prefix="/api")
app.include_router(api_settings.router, prefix="/api")
app.include_router(samples.router, prefix="/api")
app.include_router(semantics.router, prefix="/api")


@app.get("/health")
async def health_check():
    """健康檢查介面"""
    return {"status": "ok", "message": "Service is running"}


from fastapi.responses import FileResponse

# 掛載前端靜態檔案 (用於容器化部署)
frontend_path = "/app/frontend/dist" # Docker 容器內的標準路徑
if os.path.exists(frontend_path):
    app.mount("/assets", StaticFiles(directory=os.path.join(frontend_path, "assets")), name="assets")

    @app.get("/{full_path:path}")
    async def serve_frontend(full_path: str):
        # 排除 API 路由
        if full_path.startswith("api/") or full_path == "health":
            raise HTTPException(status_code=404)
        
        file_path = os.path.join(frontend_path, full_path)
        if os.path.isfile(file_path):
            return FileResponse(file_path)
        return FileResponse(os.path.join(frontend_path, "index.html"))
else:
    # 本地開發路徑相容
    local_frontend_path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "frontend", "dist")
    if os.path.exists(local_frontend_path):
        app.mount("/", StaticFiles(directory=local_frontend_path, html=True), name="static")


@app.get("/")
async def root():
    """根路徑 - API 資訊"""
    return {
        "app": settings.app_name,
        "version": "1.0.0",
        "docs": "/docs",
        "api_endpoints": {
            "sessions": "/api/sessions",
            "chat": "/api/chat",
            "database": "/api/database/schema",
            "settings": "/api/settings/llm",
        }
    }
