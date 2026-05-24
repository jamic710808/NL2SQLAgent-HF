import { useEffect, useRef, useState } from 'react'
import { MessageItem } from './MessageItem'
import { databaseApi } from '../../services/api'
import type { Message } from '../../types'

// 統一公版引導題：無論有無資料、什麼模式都適用，永遠顯示在最前面
const PUBLIC_SUGGESTIONS = [
  '這個資料庫有哪些資料表？',
  '查詢金額最高的前 10 筆',
  '按月份統計數量趨勢',
  '分析各類別的分布',
]

interface MessageListProps {
  messages: Message[]
  isStreaming: boolean
  onSuggestionClick?: (text: string) => void  // 點擊建議直接送出
}

export function MessageList({ messages, isStreaming, onSuggestionClick }: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null)

  // 後端依目前資料表生成的「合理」動態建議（公版以外的補充）
  const [dynamicSuggestions, setDynamicSuggestions] = useState<string[]>([])

  useEffect(() => {
    // 只在空對話頁面才需要建議
    if (messages.length > 0) return
    databaseApi.getSuggestions()
      .then((res) => {
        if (res.suggestions && res.suggestions.length > 0) {
          setDynamicSuggestions(res.suggestions)
        }
      })
      .catch(() => {
        // 靜默失敗，公版仍會顯示
      })
  }, [messages.length])

  // 公版在前 + 動態在後，去重，最多 7 個
  const suggestions = [...PUBLIC_SUGGESTIONS, ...dynamicSuggestions]
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .slice(0, 7)

  // 自動滾動到底部
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-6">
        {/* 固定最大寬度並水平置中，無論中間欄多寬都維持在比例中心 */}
        <div className="w-full max-w-md flex flex-col items-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-slate-800 flex items-center justify-center mb-4">
            <svg
              className="w-8 h-8 text-slate-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
              />
            </svg>
          </div>
          <h3 className="text-lg font-medium text-slate-300 mb-2">
            開始對話
          </h3>
          <p className="text-sm text-slate-500 max-w-xs mb-6">
            輸入您的問題，我會幫您分析數據並生成視覺化圖表
          </p>

          {/* 引導問答 chips：公版 + 動態，整齊置中換行 */}
          <div className="w-full space-y-2.5">
            <p className="text-xs text-slate-600">試試這些問題</p>
            <div className="flex flex-wrap gap-2 justify-center">
              {suggestions.map((q) => (
                <button
                  key={q}
                  onClick={() => onSuggestionClick?.(q)}
                  className={`
                    px-3 py-1.5 bg-slate-800 text-slate-400 text-xs rounded-full
                    border border-slate-700/50
                    transition-colors duration-150
                    ${onSuggestionClick
                      ? 'hover:bg-slate-700 hover:text-white hover:border-slate-600 cursor-pointer'
                      : 'cursor-default'
                    }
                  `}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
      <div className="max-w-3xl mx-auto space-y-6">
        {messages.map((message) => (
          <MessageItem key={message.id} message={message} />
        ))}

        {/* 流式載入指示器 */}
        {isStreaming && (
          <div className="flex gap-4">
            <div className="w-8 h-8 rounded-lg bg-purple-500/20 flex items-center justify-center">
              <div className="w-4 h-4 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
            </div>
            <div className="bg-slate-800 rounded-2xl px-4 py-3">
              <div className="flex gap-1">
                <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
              </div>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  )
}
