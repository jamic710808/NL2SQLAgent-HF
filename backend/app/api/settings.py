from fastapi import APIRouter, HTTPException
from app.models.settings import LLMSettings, get_llm_settings, save_llm_settings

router = APIRouter(
    prefix="/settings",
    tags=["settings"]
)


@router.get("/llm", response_model=LLMSettings)
async def get_settings():
    """獲取目前的 LLM 設定"""
    try:
        return get_llm_settings()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/llm", response_model=LLMSettings)
async def update_settings(settings: LLMSettings):
    """
    更新 LLM 設定。

    Phase 2-C：設定變更後（尤其是 embed_model 或 api_key 變了），
    schema index 必須 invalidate，下次對話才會用新的 embedding 重建。
    """
    try:
        save_llm_settings(settings)

        # 設定變更 → 舊的 embedding 失效
        try:
            from app.core.schema_index import schema_index
            schema_index.invalidate()
        except Exception:
            pass  # 非關鍵操作

        return settings
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
