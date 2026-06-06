import { create } from 'zustand'
import type { Session, Message, ChartConfig, TableData, ViewMode, PinnedChart } from '../types'

export interface UploadedTable {
  tableName: string   // 實際 SQLite 資料表名稱（例：upload_sales_2024）
  fileName: string    // 用戶上傳的原始檔名（例：sales_2024.csv）
  rowCount: number
  columns: string[]
  uploadedAt: string  // ISO timestamp
}

// 應用視圖：前台問數 vs 後台管理
export type AppView = 'chat' | 'admin'
// 管理後台分頁
export type AdminTab = 'data' | 'samples' | 'semantics' | 'model' | 'graph'

// 生成唯一 ID
const generateId = () => Math.random().toString(36).substring(2, 15)

// 获取当前时间
const now = () => new Date().toISOString()

interface AppState {
  // 会话状态
  sessions: Session[]
  currentSessionId: string | null
  
  // 消息状态
  messages: Message[]
  isStreaming: boolean
  currentSql: string | null
  
  // 图表状态
  chartConfig: ChartConfig | null
  tableData: TableData | null
  viewMode: ViewMode
  
  // 会话操作
  setSessions: (sessions: Session[]) => void
  addSession: (session: Session) => void
  createSession: () => Session
  selectSession: (id: string) => void
  deleteSession: (id: string) => void
  updateSessionTitle: (id: string, title: string) => void
  
  // 消息操作
  setMessages: (messages: Message[]) => void
  addMessage: (message: Omit<Message, 'id' | 'created_at'>) => void
  addMessageFromServer: (message: Message) => void
  updateLastMessage: (content: string) => void
  updateLastMessageSql: (sql: string) => void
  clearMessages: () => void
  setStreaming: (streaming: boolean) => void
  setCurrentSql: (sql: string | null) => void
  
  // 图表操作
  setChartConfig: (config: ChartConfig | null) => void
  setTableData: (data: TableData | null) => void
  setViewMode: (mode: ViewMode) => void
  clearChartData: () => void

  // 已上傳資料表
  uploadedTables: UploadedTable[]
  addUploadedTable: (table: UploadedTable) => void
  removeUploadedTable: (tableName: string) => void

  // Phase 3-B：釘選圖表（localStorage 持久化）
  pinnedCharts: PinnedChart[]
  pinChart: (chart: PinnedChart) => void
  unpinChart: (id: string) => void
  isPinned: (chartTitle: string) => boolean

  // 前台/後台 切換
  appView: AppView
  adminTab: AdminTab
  setAppView: (view: AppView) => void
  setAdminTab: (tab: AdminTab) => void
}

export const useAppStore = create<AppState>((set, get) => ({
  // 初始状态
  sessions: [],
  currentSessionId: null,
  messages: [],
  isStreaming: false,
  currentSql: null,
  chartConfig: null,
  tableData: null,
  viewMode: 'chart',
  uploadedTables: [],
  appView: 'chat',
  adminTab: 'data',
  // Phase 3-B：從 localStorage 還原釘選圖表
  pinnedCharts: (() => {
    try {
      return JSON.parse(localStorage.getItem('pinned_charts') || '[]') as PinnedChart[]
    } catch {
      return []
    }
  })(),
  
  // 会话操作
  setSessions: (sessions: Session[]) => {
    set({ sessions })
  },
  
  addSession: (session: Session) => {
    set((state) => ({
      sessions: [session, ...state.sessions],
    }))
  },
  
  createSession: () => {
    const newSession: Session = {
      id: generateId(),
      title: '新会话',
      created_at: now(),
      updated_at: now(),
      message_count: 0,
    }
    set((state) => ({
      sessions: [newSession, ...state.sessions],
      currentSessionId: newSession.id,
      messages: [],
      chartConfig: null,
      tableData: null,
      currentSql: null,
    }))
    return newSession
  },
  
  selectSession: (id: string) => {
    set({
      currentSessionId: id,
      messages: [],
      chartConfig: null,
      tableData: null,
      currentSql: null,
    })
  },
  
  deleteSession: (id: string) => {
    set((state) => {
      const newSessions = state.sessions.filter((s) => s.id !== id)
      const newCurrentId = state.currentSessionId === id
        ? (newSessions[0]?.id ?? null)
        : state.currentSessionId
      return {
        sessions: newSessions,
        currentSessionId: newCurrentId,
        messages: state.currentSessionId === id ? [] : state.messages,
      }
    })
  },
  
  updateSessionTitle: (id: string, title: string) => {
    set((state) => ({
      sessions: state.sessions.map((s) =>
        s.id === id ? { ...s, title, updated_at: now() } : s
      ),
    }))
  },
  
  // 消息操作
  setMessages: (messages: Message[]) => {
    set({ messages })
  },
  
  addMessage: (message) => {
    const newMessage: Message = {
      ...message,
      id: generateId(),
      created_at: now(),
    }
    set((state) => ({
      messages: [...state.messages, newMessage],
    }))
    
    // 更新会话标题（如果是第一条用户消息）
    const { currentSessionId, messages } = get()
    if (
      message.role === 'user' &&
      messages.length === 0 &&
      currentSessionId
    ) {
      const title = message.content.slice(0, 30) + (message.content.length > 30 ? '...' : '')
      set((state) => ({
        sessions: state.sessions.map((s) =>
          s.id === currentSessionId ? { ...s, title, updated_at: now() } : s
        ),
      }))
    }
  },
  
  addMessageFromServer: (message: Message) => {
    set((state) => ({
      messages: [...state.messages, message],
    }))
  },
  
  updateLastMessage: (content: string) => {
    set((state) => {
      const messages = [...state.messages]
      if (messages.length > 0) {
        messages[messages.length - 1] = {
          ...messages[messages.length - 1],
          content,
        }
      }
      return { messages }
    })
  },
  
  updateLastMessageSql: (sql: string) => {
    set((state) => {
      const messages = [...state.messages]
      if (messages.length > 0) {
        messages[messages.length - 1] = {
          ...messages[messages.length - 1],
          sql_query: sql,
        }
      }
      return { messages, currentSql: sql }
    })
  },
  
  clearMessages: () => {
    set({ messages: [], chartConfig: null, tableData: null, currentSql: null })
  },
  
  setStreaming: (streaming: boolean) => {
    set({ isStreaming: streaming })
  },
  
  setCurrentSql: (sql: string | null) => {
    set({ currentSql: sql })
  },
  
  // 图表操作
  setChartConfig: (config) => {
    set({ chartConfig: config })
  },
  
  setTableData: (data) => {
    set({ tableData: data })
  },
  
  setViewMode: (mode) => {
    set({ viewMode: mode })
  },
  
  clearChartData: () => {
    set({ chartConfig: null, tableData: null })
  },

  // 已上傳資料表操作
  addUploadedTable: (table: UploadedTable) => {
    set((state) => ({
      // 同名覆蓋（重複上傳同檔案）
      uploadedTables: [
        table,
        ...state.uploadedTables.filter((t) => t.tableName !== table.tableName),
      ],
    }))
  },

  removeUploadedTable: (tableName: string) => {
    set((state) => ({
      uploadedTables: state.uploadedTables.filter((t) => t.tableName !== tableName),
    }))
  },

  // Phase 3-B：釘選圖表操作（每次寫入都同步 localStorage）
  pinChart: (chart: PinnedChart) => {
    set((state) => {
      // 同標題已釘選則不重複
      if (state.pinnedCharts.some((c) => c.id === chart.id)) return {}
      const updated = [chart, ...state.pinnedCharts]
      localStorage.setItem('pinned_charts', JSON.stringify(updated))
      return { pinnedCharts: updated }
    })
  },

  unpinChart: (id: string) => {
    set((state) => {
      const updated = state.pinnedCharts.filter((c) => c.id !== id)
      localStorage.setItem('pinned_charts', JSON.stringify(updated))
      return { pinnedCharts: updated }
    })
  },

  isPinned: (chartTitle: string) => {
    // 用 get() 讀目前 state，避免 circular reference
    return get().pinnedCharts.some((c) => c.title === chartTitle)
  },

  // 前台/後台 切換
  setAppView: (view: AppView) => set({ appView: view }),
  setAdminTab: (tab: AdminTab) => set({ adminTab: tab }),
}))
