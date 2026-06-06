"""
模組 5：樣本訓練 API — few-shot SQL 範例庫的 CRUD / 檢索 / 匯入匯出。
"""
import io
import re
import time
from typing import Optional, Any

from fastapi import APIRouter, HTTPException, UploadFile, File
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.core import sample_store

router = APIRouter(prefix="/samples", tags=["samples"])

_ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".xls"}
_MAX_FILE_BYTES = 10 * 1024 * 1024


def _neutralize_formula(val: Any) -> Any:
    """
    Excel/CSV formula injection 中和（D）：
    儲存格若以 = + - @ 開頭，試算表軟體會當公式執行（如 =WEBSERVICE(...) 外連）。
    匯出前在前面加一個單引號，讓它被當純文字。
    """
    if isinstance(val, str) and val and val[0] in ('=', '+', '-', '@'):
        return "'" + val
    return val


# 注意（E）：API 不接受 verified —— 避免呼叫者自稱「已驗證」。
# verified 是後台/未來人工審核才會設的旗標，公開 API 一律建立為未驗證。
class SampleCreate(BaseModel):
    question: str
    sql: str
    query_type: Optional[str] = None
    note: Optional[str] = None


class SampleUpdate(BaseModel):
    question: Optional[str] = None
    sql: Optional[str] = None
    query_type: Optional[str] = None
    note: Optional[str] = None


@router.get("")
async def list_samples(limit: int = 100, offset: int = 0, query_type: Optional[str] = None):
    """列出範例（分頁）。"""
    return {
        "total": sample_store.count_samples(),
        "samples": sample_store.list_samples(limit=limit, offset=offset, query_type=query_type),
    }


@router.post("")
async def create_sample(req: SampleCreate):
    """新增一筆範例。"""
    try:
        return sample_store.add_sample(
            question=req.question, sql=req.sql,
            query_type=req.query_type, note=req.note,  # verified 不由 API 提供
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.put("/{sample_id}")
async def edit_sample(sample_id: int, req: SampleUpdate):
    """編輯範例。"""
    updated = sample_store.update_sample(sample_id, **req.model_dump(exclude_none=True))
    if not updated:
        raise HTTPException(status_code=404, detail="找不到此範例")
    return updated


@router.delete("/{sample_id}")
async def remove_sample(sample_id: int):
    """刪除範例。"""
    ok = sample_store.delete_sample(sample_id)
    if not ok:
        raise HTTPException(status_code=404, detail="找不到此範例")
    return {"deleted": sample_id}


@router.get("/search")
async def search_samples(q: str, top_k: int = 3):
    """
    語意/關鍵字檢索相似範例（給前端「搜尋測試」用，讓使用者驗證檢索效果）。
    注意：這裡不累加 hit_count（純測試），實際採用在 agent 注入時才計。
    """
    return {"query": q, "matches": sample_store.search_samples(q, top_k=top_k)}


@router.get("/template")
async def download_template():
    """下載批量匯入範本（.xlsx，兩欄：question, sql）。"""
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill, Alignment
    except ImportError:
        raise HTTPException(status_code=500, detail="伺服器缺少 openpyxl")

    wb = Workbook()
    ws = wb.active
    ws.title = "範例"
    fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    headers = ["question", "sql", "query_type", "note"]
    for i, h in enumerate(headers, 1):
        c = ws.cell(1, i, h)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = fill
        c.alignment = Alignment(horizontal="center")
    # 範例列
    ws.cell(2, 1, "統計各部門的人數")
    ws.cell(2, 2, "SELECT department, COUNT(*) FROM employees GROUP BY department")
    ws.cell(2, 3, "統計")
    ws.cell(2, 4, "標準分組統計")
    for col, w in zip("ABCD", (30, 60, 12, 24)):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="samples_template.xlsx"'},
    )


@router.post("/import")
async def import_samples(file: UploadFile = File(...)):
    """批量匯入範例（CSV/Excel，需含 question, sql 欄）。"""
    try:
        import pandas as pd
    except ImportError:
        raise HTTPException(status_code=500, detail="伺服器缺少 pandas")

    filename = file.filename or "unknown"
    ext = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in _ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"不支援的格式「{ext}」")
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

    cols = {c.lower().strip(): c for c in df.columns}
    if "question" not in cols or "sql" not in cols:
        raise HTTPException(status_code=400, detail="檔案必須包含 question 與 sql 欄位")

    added, skipped = 0, 0
    for _, row in df.iterrows():
        q = str(row[cols["question"]]).strip() if not pd.isna(row[cols["question"]]) else ""
        s = str(row[cols["sql"]]).strip() if not pd.isna(row[cols["sql"]]) else ""
        if not q or not s:
            skipped += 1
            continue
        qt = str(row[cols["query_type"]]).strip() if "query_type" in cols and not pd.isna(row[cols["query_type"]]) else None
        nt = str(row[cols["note"]]).strip() if "note" in cols and not pd.isna(row[cols["note"]]) else None
        try:
            sample_store.add_sample(question=q, sql=s, query_type=qt, note=nt)
            added += 1
        except Exception:
            skipped += 1

    return {"added": added, "skipped": skipped, "message": f"匯入完成：新增 {added} 筆，略過 {skipped} 筆"}


@router.get("/export")
async def export_samples():
    """匯出全部範例（.xlsx）。"""
    try:
        import pandas as pd
    except ImportError:
        raise HTTPException(status_code=500, detail="伺服器缺少 pandas")

    rows = sample_store.list_samples(limit=10000)
    df = pd.DataFrame([
        {"question": _neutralize_formula(r["question"]), "sql": _neutralize_formula(r["sql"]),
         "query_type": _neutralize_formula(r["query_type"]), "note": _neutralize_formula(r["note"]),
         "hit_count": r["hit_count"], "verified": r["verified"]}
        for r in rows
    ])
    if df.empty:
        df = pd.DataFrame(columns=["question", "sql", "query_type", "note", "hit_count", "verified"])

    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as w:
        df.to_excel(w, index=False, sheet_name="範例")
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="sql_samples_{int(time.time())}.xlsx"'},
    )
