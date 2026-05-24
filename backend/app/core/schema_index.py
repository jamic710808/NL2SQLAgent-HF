"""
Schema 語意索引（Phase 2-C）

問題背景：
  當資料庫有多張表（尤其是上傳多個 CSV 後），LangChain 的 sql_db_schema
  會把所有表的欄位全塞進 prompt，造成：
  1. Token 浪費（與問題無關的表佔滿 context window）
  2. LLM 選錯表（干擾過多時準確度下降）

解決方案：
  為每張資料表建立 embedding，query 時用 cosine similarity 選出最相關的 top-K
  張表，以 hint 方式注入 system prompt，引導 LLM 優先查這幾張表。

設計決策：
  - 使用 OpenAI-compatible embedding API（同一組 base_url + api_key）
  - 純 numpy cosine similarity，不需額外向量資料庫依賴
  - 全程 async，不阻塞 FastAPI event loop
  - Graceful fallback：任一步驟失敗都回傳 []，Agent 繼續用完整 schema
  - asyncio.Lock 防止並發重建
"""
import asyncio
import logging
from typing import Optional

import numpy as np

logger = logging.getLogger(__name__)

# 系統內部表，不參與語意索引
_INTERNAL_TABLES = frozenset({
    "chat_sessions", "chat_messages", "app_settings"
})


class SchemaIndex:
    """Schema 語意索引單例"""

    def __init__(self):
        self._table_names: list[str] = []
        self._embeddings: Optional[np.ndarray] = None   # shape: (n_tables, dim)
        self._is_built: bool = False
        self._build_lock = asyncio.Lock()

    # ── 狀態屬性 ─────────────────────────────────────────────────────────
    @property
    def is_built(self) -> bool:
        return self._is_built

    @property
    def table_count(self) -> int:
        return len(self._table_names)

    @property
    def indexed_tables(self) -> list[str]:
        return list(self._table_names)

    # ── 建立索引 ─────────────────────────────────────────────────────────
    async def build_async(self, db) -> int:
        """
        異步建立 schema 索引。

        Args:
            db: LangChain SQLDatabase 實例
        Returns:
            成功索引的資料表數量；0 代表失敗（已 log warning）
        """
        async with self._build_lock:
            try:
                return await self._do_build(db)
            except Exception as e:
                logger.warning(f"[SchemaIndex] Build failed: {e}")
                return 0

    async def _do_build(self, db) -> int:
        from langchain_openai import OpenAIEmbeddings
        from app.models.settings import get_llm_settings

        settings = get_llm_settings()
        if not settings.api_key:
            logger.warning("[SchemaIndex] No API key configured, skipping build.")
            return 0

        # 取得需要索引的表（排除系統表）
        user_tables = [
            t for t in db.get_usable_table_names()
            if t not in _INTERNAL_TABLES
        ]
        if not user_tables:
            logger.info("[SchemaIndex] No user tables to index.")
            return 0

        # 為每張表產生語意描述文件
        docs = [self._describe_table(db, t) for t in user_tables]

        # 建立 embedding client（用與 LLM 相同的 base_url + api_key）
        embed_fn = OpenAIEmbeddings(
            model=settings.embed_model,
            api_key=settings.api_key,
            base_url=settings.base_url,
        )

        # 非同步批次 embed（一次 API 呼叫）
        raw = await embed_fn.aembed_documents(docs)

        self._table_names = user_tables
        self._embeddings = np.array(raw, dtype=np.float32)
        self._is_built = True

        logger.info(
            f"[SchemaIndex] Built index: {len(user_tables)} tables → "
            f"{self._embeddings.shape[1]}-dim embeddings"
        )
        return len(user_tables)

    # ── 語意查詢 ─────────────────────────────────────────────────────────
    async def query_async(self, question: str, top_k: int = 3) -> list[str]:
        """
        用問題語意搜尋最相關的 top_k 資料表。

        Returns:
            資料表名稱列表（按相似度降序）；若索引未建立或查詢失敗，回傳 []
        """
        if not self._is_built or self._embeddings is None or not self._table_names:
            return []

        try:
            from langchain_openai import OpenAIEmbeddings
            from app.models.settings import get_llm_settings

            settings = get_llm_settings()
            embed_fn = OpenAIEmbeddings(
                model=settings.embed_model,
                api_key=settings.api_key,
                base_url=settings.base_url,
            )

            # embed 用戶問題
            q_vec = np.array(
                await embed_fn.aembed_query(question), dtype=np.float32
            )

            # cosine similarity：dot / (||A|| * ||B||)
            dot = self._embeddings @ q_vec                          # (n,)
            norms = (
                np.linalg.norm(self._embeddings, axis=1)           # (n,)
                * np.linalg.norm(q_vec)                            # scalar
            )
            sims = dot / (norms + 1e-10)                           # (n,)

            k = min(top_k, len(self._table_names))
            top_idx = np.argsort(sims)[::-1][:k]

            result = [self._table_names[i] for i in top_idx]
            logger.debug(f"[SchemaIndex] query → {result} (sims: {sims[top_idx].tolist()})")
            return result

        except Exception as e:
            logger.warning(f"[SchemaIndex] Query failed: {e}")
            return []

    # ── 失效 ─────────────────────────────────────────────────────────────
    def invalidate(self) -> None:
        """
        清除索引，標記需要重建。
        在 CSV 上傳或 LLM 設定變更後呼叫。
        """
        self._is_built = False
        self._embeddings = None
        self._table_names = []
        logger.info("[SchemaIndex] Index invalidated, will rebuild on next query.")

    # ── 輔助 ─────────────────────────────────────────────────────────────
    def _describe_table(self, db, table_name: str) -> str:
        """
        產生資料表的語意描述文件，用於 embedding。

        包含三個層次的資訊：
        1. 表名（關鍵詞匹配）
        2. 欄位名稱與型別（結構語意）
        3. 範例資料（值域語意，例如 category 欄有「電子產品」「家具」等）
        """
        table_info = db.get_table_info([table_name])
        try:
            sample = db.run(f"SELECT * FROM {table_name} LIMIT 3")
        except Exception:
            sample = "(無法取得範例資料)"

        return (
            f"資料表名稱：{table_name}\n"
            f"結構定義：\n{table_info}\n"
            f"範例資料：\n{sample}"
        )


# ── 全域單例 ──────────────────────────────────────────────────────────────
schema_index = SchemaIndex()
