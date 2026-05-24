import { Database } from 'lucide-react'
import { MessageList } from './MessageList'
import { ChatInput } from './ChatInput'
import { useAppStore } from '../../store/useAppStore'
import { useChat } from '../../hooks/useChat'

export function ChatArea() {
  const { messages, currentSessionId, uploadedTables, removeUploadedTable } = useAppStore()
  const { sendMessage, isStreaming, abort } = useChat()

  const handleSend = async (content: string) => {
    await sendMessage(content)
  }

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 bg-slate-850 min-w-0 overflow-hidden">

      {/* ── 頂部欄 ─────────────────────────────────────────────────── */}
      <div className="h-14 border-b border-slate-700/50 flex items-center justify-between px-6 gap-3 flex-shrink-0">
        <h2 className="text-sm font-medium text-slate-300 shrink-0">
          {currentSessionId ? '對話' : '選擇或建立對話開始'}
        </h2>

        {/* 已上傳資料表 badges */}
        {uploadedTables.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto flex-1 min-w-0">
            <Database className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            {uploadedTables.map((t) => (
              <span
                key={t.tableName}
                title={`${t.rowCount} 筆 ｜ 欄位：${t.columns.join(', ')}\n資料表名稱：${t.tableName}`}
                className="
                  inline-flex items-center gap-1 px-2 py-0.5
                  bg-blue-900/40 text-blue-300 border border-blue-700/40
                  rounded-full text-xs whitespace-nowrap shrink-0
                  cursor-default
                "
              >
                {t.fileName}
                <span className="text-blue-500">({t.rowCount}筆)</span>
                {/* 移除按鈕 */}
                <button
                  onClick={() => removeUploadedTable(t.tableName)}
                  className="ml-0.5 text-blue-500 hover:text-red-400 transition-colors"
                  title="移除標記（不刪除資料表）"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {isStreaming && (
          <button
            onClick={abort}
            className="px-3 py-1 text-xs bg-red-500/20 text-red-400 rounded-lg hover:bg-red-500/30 transition-colors shrink-0"
          >
            停止生成
          </button>
        )}
      </div>

      {/* ── 消息列表 ───────────────────────────────────────────────── */}
      {/* Phase 3-E：onSuggestionClick 讓建議 chips 可直接送出問題 */}
      <MessageList
        messages={messages}
        isStreaming={isStreaming}
        onSuggestionClick={handleSend}
      />

      {/* ── 輸入框 ─────────────────────────────────────────────────── */}
      <ChatInput
        onSend={handleSend}
        disabled={!currentSessionId && useAppStore.getState().sessions.length === 0}
        isStreaming={isStreaming}
      />
    </div>
  )
}
