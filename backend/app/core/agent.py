"""
SQL Agent 模块
"""
import ast
import re
from typing import AsyncGenerator, Optional, Literal

from langchain_community.agent_toolkits import SQLDatabaseToolkit
from langchain_core.messages import HumanMessage, SystemMessage, AIMessage, ToolMessage, BaseMessage
from pydantic import BaseModel

from app.core.llm import get_llm, SQL_AGENT_SYSTEM_PROMPT
from app.core.memory import memory_manager
from app.core.schema_index import schema_index
from app.db.connection import get_sql_database
from app.schemas.chat import SSEEvent, SSEEventType, ChartConfig, ChartType


# ── Phase 1-B：LLM 圖表決策用的結構化輸出模型 ──────────────────────────────
class ChartDecision(BaseModel):
    """LLM 對圖表類型的決策結果"""
    chart_type: Literal["bar", "line", "pie", "scatter", "none"]
    title: str       # 圖表標題（繁體中文，15字以內）
    reason: str      # 決策原因（供 debug 用，不顯示給用戶）


class SQLAgent:
    """
    SQL Agent - 处理自然语言到 SQL 的转换和执行
    """

    def __init__(self, session_id: str, max_iterations: int = 6):
        self.session_id = session_id
        self.max_iterations = max_iterations
        self.db = get_sql_database()
        # LLM 相關屬性延遲到 _setup_llm() 初始化，避免 __init__ 就炸
        self.llm = None
        self.tools = []
        self.tool_dict = {}
        self.system_prompt = ""

    def _setup_llm(self):
        """
        延遲初始化 LLM 及工具鏈。
        必須在 run() 確認 API key 存在後才呼叫。
        這樣 __init__ 不會因為 key 未設定就拋出例外。
        """
        self.llm = get_llm(streaming=True)
        toolkit = SQLDatabaseToolkit(db=self.db, llm=self.llm)
        self.tools = toolkit.get_tools()
        self.tool_dict = {tool.name: tool for tool in self.tools}
        self.system_prompt = SQL_AGENT_SYSTEM_PROMPT.format(
            dialect=self.db.dialect,
            top_k=10
        )

    @staticmethod
    def _get_api_key() -> str:
        """取得目前設定的 API key（快速查，不建立 LLM 實例）"""
        from app.models.settings import get_llm_settings
        return (get_llm_settings().api_key or "").strip()

    @staticmethod
    def _strip_think_tags(text: str) -> str:
        """移除 LLM 回應中的 <think>...</think> 思考鏈標籤（Qwen3/MiniMax 等模型）"""
        cleaned = re.sub(r'<think>.*?</think>', '', text, flags=re.DOTALL)
        return cleaned.strip()

    async def run(self, user_input: str) -> AsyncGenerator[SSEEvent, None]:
        """运行 Agent 处理用户输入，Yields SSE 事件"""

        # ── 防護層 1：沒有 API Key → 立刻回錯誤，不初始化 LLM ──────────────
        if not self._get_api_key():
            yield SSEEvent(
                event=SSEEventType.ERROR,
                data="尚未設定 API Key，請先點擊左下角「設定模型供應商及金鑰」完成設定後再提問。"
            )
            yield SSEEvent(event=SSEEventType.DONE, data={})
            return

        # ── 防護層 2：API Key 存在，才初始化 LLM 和工具鏈 ──────────────────
        try:
            self._setup_llm()
        except Exception as e:
            yield SSEEvent(event=SSEEventType.ERROR, data=f"LLM 初始化失敗：{e}")
            yield SSEEvent(event=SSEEventType.DONE, data={})
            return

        history = memory_manager.get_messages(self.session_id)
        is_first_message = len(history) == 0  # Phase 3-D：判斷是否為第一輪對話

        # ── Phase 2-C：Schema 語意索引 hint ─────────────────────────────
        # 若索引已建立，用問題語意選出最相關的 top-3 表，注入 system prompt。
        # 失敗時靜默回傳 []，不影響主流程（Agent 仍可查詢完整 schema）。
        system_content = self.system_prompt
        relevant_tables: list[str] = []
        if schema_index.is_built:
            relevant_tables = await schema_index.query_async(user_input, top_k=3)
            if relevant_tables:
                hint = (
                    f"\n\n【Schema 預選提示（語意索引）】"
                    f"根據問題語義，最可能需要查詢的資料表為：{', '.join(relevant_tables)}。"
                    f"請優先從這些表開始分析，必要時再查其他表。"
                )
                system_content = self.system_prompt + hint

        # ── 模組 5：few-shot 範例注入 ─────────────────────────────────────
        # 檢索與問題相似的「問題→SQL」範例，注入 system prompt 提升 SQL 正確率。
        # 安全：範例內容是平台後台資料（非使用者可隨意竄改），且只當「參考」注入，
        #       Agent 仍會自行查 schema 驗證；無相似範例時回傳空字串，不影響原流程。
        try:
            from app.core.sample_store import build_fewshot_block
            fewshot = build_fewshot_block(user_input, top_k=3)
            if fewshot:
                system_content = system_content + "\n\n" + fewshot
        except Exception as e:
            print(f"[FewShot] 注入失敗（不影響主流程）：{e}")

        # ── 模組 4：詞語映射 + 模組 2：語意治理注入 ───────────────────────
        # 詞語映射：依問題命中口語詞，提示對應的實際欄位值（「完成」→ completed）
        # 語意治理：注入相關表的業務描述（讓 LLM 看懂縮寫欄位）
        # 兩者皆為後台資料，失敗靜默；無資料回空字串不影響原流程。
        try:
            from app.core.semantic_store import build_mapping_hint, build_semantics_hint
            mapping_hint = build_mapping_hint(user_input)
            if mapping_hint:
                system_content = system_content + "\n\n" + mapping_hint

            # 語意描述：優先用語意索引選出的相關表；沒有就用全部使用者表
            # （build_semantics_hint 只回傳「有設描述」的表，傳全部也不會灌爆）
            target_tables = relevant_tables or self.db.get_usable_table_names()
            semantics_hint = build_semantics_hint(target_tables)
            if semantics_hint:
                system_content = system_content + "\n\n" + semantics_hint
        except Exception as e:
            print(f"[Semantics] 注入失敗（不影響主流程）：{e}")

        messages: list[BaseMessage] = [
            SystemMessage(content=system_content),
            *history,
            HumanMessage(content=user_input)
        ]

        memory_manager.add_user_message(self.session_id, user_input)

        full_response = ""
        executed_sql = None
        query_result = None

        try:
            for iteration in range(self.max_iterations):
                response = await self._call_llm(messages)

                if response.content:
                    # 移除 <think>...</think> 思考鏈（Qwen3/MiniMax 推理模式會帶這個標籤）
                    visible_content = self._strip_think_tags(response.content)
                    if visible_content:
                        full_response += visible_content
                        yield SSEEvent(event=SSEEventType.TEXT, data=visible_content)

                messages.append(response)

                if not response.tool_calls:
                    break

                for tool_call in response.tool_calls:
                    tool_name = tool_call["name"]
                    tool_args = tool_call["args"]
                    tool_id = tool_call["id"]

                    yield SSEEvent(
                        event=SSEEventType.THINKING,
                        data=f"正在執行: {tool_name}"
                    )

                    tool_result = await self._execute_tool(tool_name, tool_args)

                    if tool_name == "sql_db_query":
                        query = tool_args.get("query", "")
                        executed_sql = query
                        query_result = tool_result

                        yield SSEEvent(event=SSEEventType.SQL, data=query)

                        # 解析原始資料
                        parsed_data = self._parse_query_result(tool_result, query)
                        if parsed_data:
                            yield SSEEvent(event=SSEEventType.DATA, data=parsed_data)

                            # ── Phase 1-B：讓 LLM 決定圖表類型 ──────────────
                            yield SSEEvent(
                                event=SSEEventType.THINKING,
                                data="正在分析最佳視覺化方式..."
                            )
                            chart_config = await self._llm_decide_chart(query, parsed_data)
                            if chart_config:
                                yield SSEEvent(event=SSEEventType.CHART, data=chart_config)

                    messages.append(ToolMessage(
                        content=str(tool_result),
                        tool_call_id=tool_id
                    ))

            memory_manager.add_assistant_message(
                self.session_id,
                full_response,
                executed_sql
            )

            # ── Phase 3-D：第一輪對話後自動生成標題 ───────────────────
            # is_first_message 在 run() 開頭計算，只有 history 為空才觸發。
            # 生成後 yield TITLE 事件，讓前端用 sessionApi.update() 寫回。
            if is_first_message and full_response:
                title = await self._generate_title(user_input, full_response)
                yield SSEEvent(event=SSEEventType.TITLE, data={"title": title})

        except Exception as e:
            yield SSEEvent(event=SSEEventType.ERROR, data=str(e))

        finally:
            yield SSEEvent(event=SSEEventType.DONE, data={})

    async def _call_llm(self, messages: list[BaseMessage]) -> AIMessage:
        """調用 LLM（非串流，取得完整回應含 tool_calls）"""
        llm_non_streaming = get_llm(streaming=False)
        llm_with_tools = llm_non_streaming.bind_tools(self.tools)
        response = await llm_with_tools.ainvoke(messages)
        return response

    async def _execute_tool(self, tool_name: str, tool_args: dict) -> str:
        """執行工具呼叫"""
        if tool_name not in self.tool_dict:
            return f"Error: Unknown tool {tool_name}"

        tool = self.tool_dict[tool_name]

        try:
            if tool_name == "sql_db_list_tables":
                tool_input = ""
            elif tool_name == "sql_db_schema":
                tool_input = tool_args.get("table_names", "")
            elif tool_name == "sql_db_query":
                tool_input = tool_args.get("query", "")
                # SQL AST 守衛：擋掉 Agent 對敏感表的任何查詢（防 prompt injection）
                from app.core.sql_guard import assert_sql_safe, SQLGuardError
                try:
                    assert_sql_safe(tool_input)
                except SQLGuardError as e:
                    # 回傳錯誤字串給 LLM（而非 raise），讓 Agent 知道被擋並改寫
                    return f"Error: 查詢被安全守衛阻擋 - {e}"
            elif tool_name == "sql_db_query_checker":
                tool_input = tool_args.get("query", "")
            else:
                tool_input = str(tool_args)

            result = tool.invoke(tool_input)
            return str(result)

        except Exception as e:
            return f"Error executing {tool_name}: {e}"

    def _parse_query_result(self, result: str, sql: str = "") -> Optional[dict]:
        """
        解析查詢結果字串 → 結構化資料

        ── Phase 1-A：改用 ast.literal_eval() 取代 eval() ──
        原因：eval() 會執行任意 Python 程式碼；
              ast.literal_eval() 只接受字面值（tuple/list/str/int/float/bool/None），
              即使 LLM 被 prompt injection，也不會執行惡意程式碼。
        """
        try:
            if result.startswith("[") and result.endswith("]"):
                data = ast.literal_eval(result)  # ← 安全替換

                if isinstance(data, list) and len(data) > 0:
                    if isinstance(data[0], tuple):
                        columns = self._extract_columns_from_sql(sql, len(data[0]))

                        rows = []
                        for item in data:
                            if len(item) >= 2:
                                rows.append({
                                    "name": str(item[0]),
                                    "value": item[1] if len(item) == 2 else list(item[1:])
                                })

                        return {
                            "columns": columns,
                            "rows": rows,
                            "raw": data
                        }
            return None

        except (ValueError, SyntaxError):
            # ast.literal_eval 解析失敗時安靜回傳 None
            return None

    def _extract_columns_from_sql(self, sql: str, num_columns: int) -> list:
        """從 SQL SELECT 子句 regex 解析欄位名稱"""
        try:
            match = re.search(r'SELECT\s+(.+?)\s+FROM', sql, re.IGNORECASE | re.DOTALL)
            if match:
                select_clause = match.group(1).strip()
                if select_clause == '*':
                    return [f"column_{i+1}" for i in range(num_columns)]

                columns = []
                depth = 0
                current = ""
                for char in select_clause:
                    if char == '(':
                        depth += 1
                        current += char
                    elif char == ')':
                        depth -= 1
                        current += char
                    elif char == ',' and depth == 0:
                        columns.append(current.strip())
                        current = ""
                    else:
                        current += char
                if current.strip():
                    columns.append(current.strip())

                final_columns = []
                for col in columns:
                    as_match = re.search(r'\s+AS\s+(\w+)\s*$', col, re.IGNORECASE)
                    if as_match:
                        final_columns.append(as_match.group(1))
                    else:
                        simple_match = re.search(r'(\w+)\s*$', col)
                        if simple_match:
                            final_columns.append(simple_match.group(1))
                        else:
                            final_columns.append(col)

                return final_columns if len(final_columns) == num_columns else [f"column_{i+1}" for i in range(num_columns)]

            return [f"column_{i+1}" for i in range(num_columns)]

        except Exception:
            return [f"column_{i+1}" for i in range(num_columns)]

    # ── Phase 1-B：LLM 圖表決策 ────────────────────────────────────────────
    async def _llm_decide_chart(self, sql: str, data: dict) -> Optional[dict]:
        """
        讓 LLM 用結構化輸出決定圖表類型與標題。

        設計原則：
        - 使用 with_structured_output(ChartDecision) 確保回傳合法的 JSON
        - temperature=0 讓決策穩定
        - 失敗時 fallback 到 _generate_chart_config()（rule-based）

        為什麼不讓主 Agent 做？
        → 主 Agent loop 有 tool_calls，混入 structured output 會增加 prompt 複雜度。
        → 獨立呼叫一次快速 LLM，保持關注點分離。
        """
        # 沒有 API key → 直接 fallback，不讓 LLM 呼叫掛著
        if not self._get_api_key():
            return self._generate_chart_config(sql, data)

        try:
            rows = data.get("rows", [])
            columns = data.get("columns", [])
            if not rows:
                return None

            sample = rows[:5]  # 只送前 5 筆做決策，省 token

            prompt = f"""根據以下 SQL 查詢和資料，選擇最合適的圖表類型。

SQL：
{sql}

欄位名稱：{columns}
資料筆數：{len(rows)}
資料預覽（前 5 筆）：
{sample}

圖表選擇規則（依優先順序）：
1. 若欄位名稱或內容含日期/時間語義（date, year, month, 日期, 月份, 年度, 季度, period, week）→ line（折線圖）
2. 若是佔比/分布分析（GROUP BY 類別欄位）且組數 ≤ 8 → pie（圓餅圖）
3. 若是類別排名、比較、TOP N → bar（柱狀圖）
4. 若兩個欄位均為連續數值，無明確分類 → scatter（散點圖）
5. 若結果為純文字、單一數值，無法視覺化 → none

title 請用繁體中文，15 字以內，描述這張圖的核心資訊。
reason 簡述決策邏輯（供 debug，不顯示給使用者）。"""

            # 用低溫度、非串流模式做一次快速結構化決策
            llm = get_llm(streaming=False, temperature=0)
            structured_llm = llm.with_structured_output(ChartDecision)

            decision: ChartDecision = await structured_llm.ainvoke([
                SystemMessage(content="你是資料視覺化專家，只能按格式回傳 JSON，不要說其他話。"),
                HumanMessage(content=prompt)
            ])

            print(f"[ChartDecision] type={decision.chart_type}, title={decision.title}, reason={decision.reason}")

            if decision.chart_type == "none":
                return None

            # 用 LLM 決策的 type 和 title 組出 chart_config
            chart_data = [
                {"name": str(row.get("name", "")), "value": row.get("value", 0)}
                for row in rows
            ]

            return {
                "type": decision.chart_type,
                "title": decision.title,
                "data": chart_data,
                "xField": "name",
                "yField": "value",
            }

        except Exception as e:
            # LLM 決策失敗（網路、格式問題等）→ 靜默 fallback 到 rule-based
            print(f"[ChartDecision] LLM fallback due to: {e}")
            return self._generate_chart_config(sql, data)

    def _generate_chart_config(self, sql: str, data: dict) -> Optional[dict]:
        """
        Rule-based 圖表配置（作為 LLM 決策的 fallback）
        保留原邏輯，不做修改。
        """
        try:
            rows = data.get("rows", [])
            if not rows:
                return None

            sql_lower = sql.lower()

            if "group by" in sql_lower:
                chart_type = "pie" if len(rows) <= 6 else "bar"
            elif "order by" in sql_lower and "limit" in sql_lower:
                chart_type = "bar"
            else:
                chart_type = "bar"

            chart_data = [
                {"name": row.get("name", ""), "value": row.get("value", 0)}
                for row in rows
            ]

            title = self._extract_chart_title(sql)

            return {
                "type": chart_type,
                "title": title,
                "data": chart_data,
                "xField": "name",
                "yField": "value",
            }

        except Exception:
            return None

    def _extract_chart_title(self, sql: str) -> str:
        """從 SQL 提取圖表標題（rule-based fallback 用）"""
        sql_lower = sql.lower()
        if "sum(" in sql_lower:
            return "彙總統計"
        elif "count(" in sql_lower:
            return "數量統計"
        elif "avg(" in sql_lower:
            return "平均值統計"
        elif "max(" in sql_lower:
            return "最大值統計"
        elif "min(" in sql_lower:
            return "最小值統計"
        return "查詢結果"

    # ── Phase 3-D：對話標題自動命名 ────────────────────────────────────────
    async def _generate_title(self, question: str, answer: str) -> str:
        """
        根據第一輪對話的問題和回答，用 LLM 生成簡短的對話標題。

        設計：
        - temperature=0 確保穩定輸出
        - 只取前 100/200 字，省 token
        - 任何失敗都 fallback 到問題前 15 字，絕不拋出例外
        """
        # 沒有 API key → 直接用問題前 15 字當標題，不呼叫 LLM
        if not self._get_api_key():
            return question[:15]

        try:
            llm = get_llm(streaming=False, temperature=0)
            # 先 strip 思考鏈，避免把 <think> 內容也送進 prompt 浪費 token
            answer_clean = self._strip_think_tags(answer)
            prompt = (
                f"使用者的問題：{question[:120]}\n"
                f"AI 回答摘要：{answer_clean[:300]}\n\n"
                "請用 12 字以內的繁體中文為這段對話命名，"
                "只輸出標題文字，不要加引號或其他任何說明。"
            )
            response = await llm.ainvoke([
                SystemMessage(content="你是對話命名助手，只輸出標題，絕對不輸出其他任何文字。"),
                HumanMessage(content=prompt)
            ])
            # 同樣要 strip 思考鏈（模型可能在 title 前也輸出 <think>）
            raw_title = self._strip_think_tags(response.content)
            title = raw_title.strip().strip('"').strip("'").strip("「」")
            # 截斷超長標題
            return title[:20] if title else question[:15]
        except Exception as e:
            print(f"[TitleGen] fallback due to: {e}")
            # Fallback：取問題的前 15 個字元
            return question[:15]


async def run_sql_agent(session_id: str, user_input: str) -> AsyncGenerator[SSEEvent, None]:
    """運行 SQL Agent 的便捷函數"""
    agent = SQLAgent(session_id)
    async for event in agent.run(user_input):
        yield event
