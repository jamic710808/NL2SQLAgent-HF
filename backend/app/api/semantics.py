"""
模組 4（詞語映射）+ 模組 2（語意治理）API。
"""
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core import semantic_store as sem

router = APIRouter(prefix="/semantics", tags=["semantics"])


# ── 詞語映射 ──────────────────────────────────────────────────────────────────
class MappingCreate(BaseModel):
    spoken_term: str
    actual_value: str
    table_name: Optional[str] = None
    column_name: Optional[str] = None


@router.get("/mappings")
async def list_mappings():
    return {"mappings": sem.list_mappings()}


@router.post("/mappings")
async def create_mapping(req: MappingCreate):
    try:
        return sem.add_mapping(
            spoken_term=req.spoken_term, actual_value=req.actual_value,
            table_name=req.table_name, column_name=req.column_name,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/mappings/{mapping_id}")
async def remove_mapping(mapping_id: int):
    if not sem.delete_mapping(mapping_id):
        raise HTTPException(status_code=404, detail="找不到此映射")
    return {"deleted": mapping_id}


# ── 語意治理 ──────────────────────────────────────────────────────────────────
class SemanticUpsert(BaseModel):
    table_name: str
    business_desc: str
    column_name: Optional[str] = None


@router.get("/descriptions")
async def list_descriptions(table_name: Optional[str] = None):
    return {"descriptions": sem.list_semantics(table_name=table_name)}


@router.post("/descriptions")
async def upsert_description(req: SemanticUpsert):
    try:
        return sem.upsert_semantic(
            table_name=req.table_name, business_desc=req.business_desc,
            column_name=req.column_name,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/descriptions/{semantic_id}")
async def remove_description(semantic_id: int):
    if not sem.delete_semantic(semantic_id):
        raise HTTPException(status_code=404, detail="找不到此描述")
    return {"deleted": semantic_id}


# ── 輔助：取某表的欄位清單（給前端下拉選欄位）──────────────────────────────────
@router.get("/table-columns/{table_name}")
async def table_columns(table_name: str):
    """回傳某使用者資料表的欄位名稱清單（排除系統表）。"""
    from app.db.connection import get_engine, _AGENT_IGNORE_TABLES
    from sqlalchemy import inspect as sa_inspect

    if table_name in _AGENT_IGNORE_TABLES or table_name.startswith("chat_"):
        raise HTTPException(status_code=403, detail="系統表不可設定語意")
    insp = sa_inspect(get_engine())
    if table_name not in insp.get_table_names():
        raise HTTPException(status_code=404, detail=f"找不到資料表「{table_name}」")
    return {"table": table_name, "columns": [c["name"] for c in insp.get_columns(table_name)]}
