"""
配置管理模块
"""
import os
from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """应用配置"""
    
    # 应用基础配置
    app_name: str = "Data Analysis Assistant"
    debug: bool = False
    
    # API 配置
    api_prefix: str = "/api"
    
    # CORS 配置
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ]
    
    # 阿里云百炼 API 配置
    dashscope_api_key: str = ""
    
    # 数据库配置
    database_url: str = "sqlite:///./data/app.db"
    
    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


@lru_cache
def get_settings() -> Settings:
    """獲取配置單例並自動適配雲端資料庫環境"""
    settings = Settings()
    # 支援多個雲端平台的資料庫環境變數 (Vercel, Zeabur, Railway, etc.)
    db_url = os.getenv("POSTGRES_URL") or os.getenv("DATABASE_URL")
    
    if db_url:
        # postgres:// 開頭轉換為 SQLAlchemy 的 postgresql://
        if db_url.startswith("postgres://"):
            db_url = db_url.replace("postgres://", "postgresql://", 1)
        settings.database_url = db_url
    return settings
