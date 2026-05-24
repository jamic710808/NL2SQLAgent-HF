// 会话类型 - 匹配后端 snake_case
export interface Session {
  id: string
  title: string
  created_at: string
  updated_at: string
  message_count: number
}

// 消息类型 - 匹配后端
export interface Message {
  id: number | string
  session_id?: string
  role: 'user' | 'assistant' | 'system'
  content: string
  sql_query?: string
  created_at?: string
}

// 图表配置类型
export interface ChartConfig {
  type: 'bar' | 'line' | 'pie' | 'scatter' | 'table'
  title: string
  data: Array<{ name: string; value: number | string }>
  xField?: string
  yField?: string
  seriesField?: string
}

// 表格数据类型
export interface TableData {
  columns: string[]
  rows: Array<{ name: string; value: number | string }>
  raw?: Array<Array<string | number>>
}

// SSE 事件类型
export type SSEEventType = 'thinking' | 'text' | 'sql' | 'data' | 'chart' | 'error' | 'done' | 'title'

// SSE 数据响应
export interface SSEDataResponse {
  columns: string[]
  rows: Array<{ name: string; value: number | string }>
  raw: Array<Array<string | number>>
}

// 聊天请求
export interface ChatRequest {
  session_id: string
  message: string
}

// 视图模式
export type ViewMode = 'chart' | 'table' | 'dashboard'

// Phase 3-B：釘選圖表（Dashboard 用）
export interface PinnedChart extends ChartConfig {
  id: string          // 唯一 ID（pin_timestamp）
  pinnedAt: string    // ISO timestamp
  sql: string         // 釘選時的 SQL（方便重現）
}

// Phase 3-A：SQL 直接執行結果
export interface ExecuteResult {
  sql: string
  columns: string[]
  rows: Array<Array<string | number>>
  row_count: number
}

// 單一 sheet / CSV 的結果
export interface UploadSheetResult {
  table_name: string
  sheet_name: string
  row_count: number
  columns: string[]
}

// CSV / Excel 上傳結果（支援多 sheet）
export interface UploadResult {
  message: string
  results: UploadSheetResult[]
  total_tables?: number
  total_rows?: number
  table_names?: string[]
}
