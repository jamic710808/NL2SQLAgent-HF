/**
 * API 服務層 - 封裝所有後端介面調用
 */

const API_BASE = '/api'

// 通用请求封装
async function request<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
    ...options,
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error(error.detail || 'Request failed')
  }

  // 如果是 204 No Content 不解析 JSON
  if (response.status === 204) {
    return null as any
  }

  return response.json()
}

// Session 相关类型
export interface Session {
  id: string
  title: string
  created_at: string
  updated_at: string
  message_count: number
}

export interface Message {
  id: number | string
  session_id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  sql_query?: string
  created_at: string
}

export interface SessionWithMessages extends Session {
  messages: Message[]
}

// Database 相关类型
export interface TableInfo {
  name: string
  columns: string[]
  sample_data?: string
}

export interface DatabaseSchema {
  tables: TableInfo[]
}

export interface LLMSettings {
  provider: string
  base_url: string
  api_key: string
  model_name: string
  embed_model: string   // Phase 2-C：embedding 模型名稱
}

/**
 * Session API
 */
export const sessionApi = {
  // 获取所有会话列表
  list: (): Promise<Session[]> => {
    return request<Session[]>('/sessions')
  },

  // 创建新会话
  create: (title?: string): Promise<Session> => {
    return request<Session>('/sessions', {
      method: 'POST',
      body: JSON.stringify({ title: title || '新對話' }),
    })
  },

  // 获取单个会话（包含消息）
  get: (id: string): Promise<SessionWithMessages> => {
    return request<SessionWithMessages>(`/sessions/${id}`)
  },

  // 更新会话
  update: (id: string, data: { title?: string }): Promise<Session> => {
    return request<Session>(`/sessions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    })
  },

  // 删除会话
  delete: (id: string): Promise<void> => {
    return request<void>(`/sessions/${id}`, {
      method: 'DELETE',
    })
  },

  // 获取会话消息列表
  getMessages: (id: string): Promise<Message[]> => {
    return request<Message[]>(`/sessions/${id}/messages`)
  },
}

/**
 * Database API
 */

// 單一 sheet / CSV 的結果
export interface UploadSheetResult {
  table_name: string
  sheet_name: string   // CSV 時為原始檔名；Excel 為 sheet label
  row_count: number
  columns: string[]
}

// 完整上傳回應（單表或多表皆相容）
export interface UploadResult {
  message: string
  results: UploadSheetResult[]
  // 向下相容欄位（單表時後端同時帶這些）
  table_name?: string
  row_count?: number
  columns?: string[]
  // 多表時的匯總
  total_tables?: number
  total_rows?: number
  table_names?: string[]
}

// Phase 2-C：Schema 語意索引狀態
export interface SchemaIndexStatus {
  is_built: boolean
  table_count: number
  tables: string[]
}

export const databaseApi = {
  // 获取数据库 Schema
  getSchema: (): Promise<DatabaseSchema> => {
    return request<DatabaseSchema>('/database/schema')
  },

  // 获取表列表
  getTables: (): Promise<string[]> => {
    return request<string[]>('/database/tables')
  },

  // Phase 2-C：取得 schema 索引狀態
  getSchemaIndexStatus: (): Promise<SchemaIndexStatus> => {
    return request<SchemaIndexStatus>('/database/schema-index')
  },

  // Phase 2-C：手動觸發 schema 索引重建
  rebuildSchemaIndex: (): Promise<{ success: boolean; table_count: number }> => {
    return request('/database/schema-index/rebuild', { method: 'POST' })
  },

  // Phase 3-A：直接執行 SELECT SQL（編輯器重新執行用）
  executeSQL: (sql: string): Promise<ExecuteResult> => {
    return request<ExecuteResult>('/database/execute', {
      method: 'POST',
      body: JSON.stringify({ sql }),
    })
  },

  // Phase 3-E：取得動態查詢建議
  getSuggestions: (): Promise<{ suggestions: string[] }> => {
    return request<{ suggestions: string[] }>('/database/suggestions')
  },

  // 匯出 Excel（帶格式的 .xlsx）— 回傳 Blob 供前端下載
  exportExcel: async (columns: string[], rows: Array<Array<string | number>>, title: string): Promise<Blob> => {
    const response = await fetch(`${API_BASE}/database/export-excel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ columns, rows, title }),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: response.statusText }))
      throw new Error(error.detail || 'Excel 匯出失敗')
    }
    return response.blob()
  },

  // 上傳 CSV / Excel 並建立可查詢資料表
  uploadFile: async (file: File): Promise<UploadResult> => {
    const formData = new FormData()
    formData.append('file', file)

    // 不設 Content-Type，讓瀏覽器自動帶 multipart boundary
    const response = await fetch(`${API_BASE}/database/upload`, {
      method: 'POST',
      body: formData,
    })

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: response.statusText }))
      throw new Error(error.detail || '上傳失敗')
    }

    return response.json()
  },

  // 取得指定表的欄位規格（給「追加」UI 顯示格式說明）
  getTableColumns: (table: string): Promise<TableColumnsInfo> => {
    return request<TableColumnsInfo>(`/database/tables/${encodeURIComponent(table)}/columns`)
  },

  // 下載該表的上傳範本（.xlsx）→ 觸發瀏覽器下載
  downloadTemplate: async (table: string): Promise<void> => {
    const response = await fetch(`${API_BASE}/database/tables/${encodeURIComponent(table)}/template`)
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: response.statusText }))
      throw new Error(error.detail || '範本下載失敗')
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${table}_template.xlsx`
    a.click()
    URL.revokeObjectURL(url)
  },

  // 追加列到現有資料表（不覆蓋）
  appendToTable: async (table: string, file: File): Promise<AppendResult> => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await fetch(`${API_BASE}/database/tables/${encodeURIComponent(table)}/append`, {
      method: 'POST',
      body: formData,
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: response.statusText }))
      throw new Error(error.detail || '追加失敗')
    }
    return response.json()
  },
}

// 欄位規格（追加功能用）
export interface TableColumnSpec {
  name: string
  friendly_type: string
  format_hint: string
  required: boolean
  is_auto: boolean
}
export interface TableColumnsInfo {
  table: string
  columns: TableColumnSpec[]
  fillable_columns: string[]
}
export interface AppendResult {
  table: string
  appended_rows: number
  message: string
}

// 模組 5：樣本訓練
export interface SqlSample {
  id: number
  question: string
  sql: string
  query_type?: string | null
  note?: string | null
  hit_count: number
  verified: boolean
  created_at?: string | null
}
export interface SampleMatch {
  id: number
  question: string
  sql: string
  score: number
}

export const sampleApi = {
  list: (limit = 100, offset = 0): Promise<{ total: number; samples: SqlSample[] }> =>
    request(`/samples?limit=${limit}&offset=${offset}`),

  create: (question: string, sql: string, query_type?: string, note?: string): Promise<SqlSample> =>
    request('/samples', {
      method: 'POST',
      body: JSON.stringify({ question, sql, query_type, note }),
    }),

  remove: (id: number): Promise<{ deleted: number }> =>
    request(`/samples/${id}`, { method: 'DELETE' }),

  search: (q: string, topK = 3): Promise<{ query: string; matches: SampleMatch[] }> =>
    request(`/samples/search?q=${encodeURIComponent(q)}&top_k=${topK}`),

  downloadTemplate: async (): Promise<void> => {
    const r = await fetch(`${API_BASE}/samples/template`)
    if (!r.ok) throw new Error('範本下載失敗')
    const blob = await r.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'samples_template.xlsx'; a.click()
    URL.revokeObjectURL(url)
  },

  importFile: async (file: File): Promise<{ added: number; skipped: number; message: string }> => {
    const fd = new FormData()
    fd.append('file', file)
    const r = await fetch(`${API_BASE}/samples/import`, { method: 'POST', body: fd })
    if (!r.ok) {
      const e = await r.json().catch(() => ({ detail: r.statusText }))
      throw new Error(e.detail || '匯入失敗')
    }
    return r.json()
  },

  exportFile: async (): Promise<void> => {
    const r = await fetch(`${API_BASE}/samples/export`)
    if (!r.ok) throw new Error('匯出失敗')
    const blob = await r.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `sql_samples_${Date.now()}.xlsx`; a.click()
    URL.revokeObjectURL(url)
  },
}

// 模組 4 詞語映射 + 模組 2 語意治理
export interface ValueMapping {
  id: number
  spoken_term: string
  actual_value: string
  table_name?: string | null
  column_name?: string | null
}
export interface SchemaDesc {
  id: number
  table_name: string
  column_name?: string | null
  business_desc: string
}

export const semanticApi = {
  // 詞語映射
  listMappings: (): Promise<{ mappings: ValueMapping[] }> => request('/semantics/mappings'),
  addMapping: (spoken_term: string, actual_value: string, table_name?: string, column_name?: string): Promise<ValueMapping> =>
    request('/semantics/mappings', { method: 'POST', body: JSON.stringify({ spoken_term, actual_value, table_name, column_name }) }),
  removeMapping: (id: number): Promise<{ deleted: number }> =>
    request(`/semantics/mappings/${id}`, { method: 'DELETE' }),

  // 語意治理
  listDescriptions: (table_name?: string): Promise<{ descriptions: SchemaDesc[] }> =>
    request(`/semantics/descriptions${table_name ? `?table_name=${encodeURIComponent(table_name)}` : ''}`),
  upsertDescription: (table_name: string, business_desc: string, column_name?: string): Promise<SchemaDesc> =>
    request('/semantics/descriptions', { method: 'POST', body: JSON.stringify({ table_name, business_desc, column_name }) }),
  removeDescription: (id: number): Promise<{ deleted: number }> =>
    request(`/semantics/descriptions/${id}`, { method: 'DELETE' }),

  // 取某表欄位（下拉用）
  tableColumns: (table: string): Promise<{ table: string; columns: string[] }> =>
    request(`/semantics/table-columns/${encodeURIComponent(table)}`),
}

// 數據建模 ER model
export interface ErColumn { name: string; type: string; primary_key: boolean; nullable: boolean }
export interface ErTable { name: string; columns: ErColumn[] }
export interface ErRelation { from: string; to: string; via: string; type: 'fk' | 'guess' }
export interface ErModel { tables: ErTable[]; relations: ErRelation[] }

export const erModelApi = {
  get: (): Promise<ErModel> => request('/database/er-model'),
}

/**
 * Settings API
 */
export const settingsApi = {
  getLlm: (): Promise<LLMSettings> => {
    return request<LLMSettings>('/settings/llm')
  },
  updateLlm: (data: LLMSettings): Promise<LLMSettings> => {
    return request<LLMSettings>('/settings/llm', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  }
}

/**
 * Chat API - SSE 流式聊天
 */
export interface ChatRequest {
  session_id: string
  message: string
}

export interface SSEEventData {
  event: 'thinking' | 'text' | 'sql' | 'data' | 'chart' | 'error' | 'done' | 'title'
  data: string | object
}

export interface SSEDataPayload {
  columns: string[]
  rows: Array<{ name: string; value: number | string }>
  raw: Array<Array<string | number>>
}

export interface SSEChartPayload {
  type: 'bar' | 'line' | 'pie' | 'scatter' | 'table'
  title: string
  data: Array<{ name: string; value: number | string }>
  xField?: string
  yField?: string
  seriesField?: string
}

// Phase 3-A：SQL 直接執行
export interface ExecuteResult {
  sql: string
  columns: string[]
  rows: Array<Array<string | number>>
  row_count: number
}

/**
 * 创建 SSE 聊天连接
 *
 * @param request 聊天请求
 * @returns SSE 处理器
 */
export function createChatSSE(request: ChatRequest) {
  const controller = new AbortController()

  return {
    /**
     * 开始 SSE 流式请求
     */
    start: async (handlers: {
      onThinking?: (text: string) => void
      onText?: (text: string) => void
      onSql?: (sql: string) => void
      onData?: (data: SSEDataPayload) => void
      onChart?: (config: SSEChartPayload) => void
      onError?: (error: string) => void
      onDone?: () => void
      onTitle?: (title: string) => void  // Phase 3-D：對話標題自動命名
    }) => {
      try {
        const response = await fetch(`${API_BASE}/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream',
          },
          body: JSON.stringify(request),
          signal: controller.signal,
        })

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`)
        }

        const reader = response.body?.getReader()
        if (!reader) {
          throw new Error('No response body')
        }

        const decoder = new TextDecoder()
        let buffer = ''

        while (true) {
          const { done, value } = await reader.read()

          if (done) {
            handlers.onDone?.()
            break
          }

          buffer += decoder.decode(value, { stream: true })

          // 按行解析 SSE 事件
          const lines = buffer.split('\n')
          buffer = lines.pop() || '' // 保留不完整的行

          let currentEvent = ''
          const dataLines: string[] = []

          for (const line of lines) {
            if (line.startsWith('event: ')) {
              // 如果有待处理的事件，先处理它
              if (currentEvent && dataLines.length > 0) {
                processEvent(currentEvent, dataLines.join('\n'), handlers)
              }
              currentEvent = line.slice(7).trim()
              dataLines.length = 0
            } else if (line.startsWith('data: ')) {
              // 累积多行数据
              dataLines.push(line.slice(6))
            } else if (line === '' && currentEvent && dataLines.length > 0) {
              // 空行表示事件结束
              processEvent(currentEvent, dataLines.join('\n'), handlers)
              currentEvent = ''
              dataLines.length = 0
            }
          }
        }
      } catch (error) {
        if ((error as Error).name !== 'AbortError') {
          handlers.onError?.((error as Error).message)
        }
      }
    },

    /**
     * 中止 SSE 请求
     */
    abort: () => {
      controller.abort()
    },
  }
}

/**
 * 处理单个 SSE 事件
 */
function processEvent(
  event: string,
  data: string,
  handlers: {
    onThinking?: (text: string) => void
    onText?: (text: string) => void
    onSql?: (sql: string) => void
    onData?: (data: SSEDataPayload) => void
    onChart?: (config: SSEChartPayload) => void
    onError?: (error: string) => void
    onDone?: () => void
    onTitle?: (title: string) => void
  }
) {
  try {
    switch (event) {
      case 'thinking':
        handlers.onThinking?.(data)
        break

      case 'text':
        handlers.onText?.(data)
        break

      case 'sql':
        handlers.onSql?.(data)
        break

      case 'data':
        const dataPayload = JSON.parse(data) as SSEDataPayload
        handlers.onData?.(dataPayload)
        break

      case 'chart':
        const chartPayload = JSON.parse(data) as SSEChartPayload
        handlers.onChart?.(chartPayload)
        break

      case 'error':
        handlers.onError?.(data)
        break

      case 'done':
        handlers.onDone?.()
        break

      case 'title': {
        // Phase 3-D：解析 {"title": "..."} payload
        const titlePayload = JSON.parse(data) as { title: string }
        handlers.onTitle?.(titlePayload.title)
        break
      }

      default:
        console.warn('Unknown SSE event:', event)
    }
  } catch (e) {
    console.error('Error processing SSE event:', e, { event, data })
  }
}

// 导出统一的 API 对象
export const api = {
  session: sessionApi,
  database: databaseApi,
  settings: settingsApi,
  chat: createChatSSE,
}

export default api
