import { useState, useRef, useEffect } from 'react'
import { Send, Loader2, Paperclip, CheckCircle2, AlertCircle } from 'lucide-react'
import { databaseApi } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

interface ChatInputProps {
  onSend: (message: string) => void
  disabled?: boolean
  isStreaming?: boolean
}

type UploadStatus = 'idle' | 'uploading' | 'success' | 'error'

export function ChatInput({ onSend, disabled, isStreaming }: ChatInputProps) {
  const [input, setInput] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 上傳狀態
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>('idle')
  const [uploadMessage, setUploadMessage] = useState('')

  const addUploadedTable = useAppStore((s) => s.addUploadedTable)

  // 自動調整 textarea 高度
  useEffect(() => {
    const textarea = textareaRef.current
    if (textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`
    }
  }, [input])

  // 上傳成功後 2.5 秒自動恢復 idle
  useEffect(() => {
    if (uploadStatus === 'success' || uploadStatus === 'error') {
      const timer = setTimeout(() => setUploadStatus('idle'), 2500)
      return () => clearTimeout(timer)
    }
  }, [uploadStatus])

  const handleSubmit = () => {
    const trimmed = input.trim()
    if (trimmed && !disabled && !isStreaming) {
      onSend(trimmed)
      setInput('')
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // 重置 input 值，允許重複上傳同一檔案
    e.target.value = ''

    setUploadStatus('uploading')
    setUploadMessage('')

    try {
      const result = await databaseApi.uploadFile(file)

      // 使用 results 陣列（新格式），回退到向下相容欄位
      const sheets = result.results ?? []
      const primary = sheets[0]

      // 每個 sheet 各自記錄到全域 store
      sheets.forEach(s => {
        addUploadedTable({
          tableName: s.table_name,
          fileName: file.name,
          rowCount: s.row_count,
          columns: s.columns,
          uploadedAt: new Date().toISOString(),
        })
      })

      setUploadStatus('success')
      if (sheets.length > 1) {
        setUploadMessage(`✓ ${file.name}（${sheets.length} 個工作表，共 ${sheets.reduce((s, r) => s + r.row_count, 0)} 筆）`)
      } else if (primary) {
        setUploadMessage(`✓ ${file.name}（${primary.row_count} 筆，${primary.columns.length} 欄）`)
      }

      // 自動在輸入框填入提示語（多 sheet 列出所有表名）
      if (primary) {
        const tableList = sheets.length > 1
          ? sheets.map(s => s.table_name).join('、')
          : primary.table_name
        const colHint = sheets.length === 1
          ? `，欄位有 ${primary.columns.join('、')}`
          : ''
        setInput(`我剛上傳了「${file.name}」，資料表名稱是 ${tableList}${colHint}。請先幫我描述這份資料的概況。`)
        textareaRef.current?.focus()
      }
    } catch (err: any) {
      setUploadStatus('error')
      setUploadMessage(err.message || '上傳失敗')
    }
  }

  const isUploadDisabled = uploadStatus === 'uploading' || isStreaming

  return (
    <div className="border-t border-slate-700/50 bg-slate-900/50 backdrop-blur-sm p-4">
      <div className="max-w-3xl mx-auto space-y-2">

        {/* 上傳狀態提示條 */}
        {uploadStatus !== 'idle' && (
          <div
            className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg transition-all ${
              uploadStatus === 'uploading'
                ? 'bg-slate-800 text-slate-400'
                : uploadStatus === 'success'
                ? 'bg-emerald-900/40 text-emerald-400 border border-emerald-700/40'
                : 'bg-red-900/40 text-red-400 border border-red-700/40'
            }`}
          >
            {uploadStatus === 'uploading' && (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            )}
            {uploadStatus === 'success' && (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            )}
            {uploadStatus === 'error' && (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{uploadStatus === 'uploading' ? '正在上傳...' : uploadMessage}</span>
          </div>
        )}

        {/* 輸入框主體 */}
        <div className="relative flex items-end gap-3 bg-slate-800 rounded-xl border border-slate-700/50 focus-within:border-blue-500/50 transition-colors">

          {/* 上傳按鈕（左側） */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploadDisabled}
            title="上傳 CSV / Excel 資料"
            className={`
              m-2 p-2 rounded-lg transition-colors duration-200
              ${isUploadDisabled
                ? 'text-slate-600 cursor-not-allowed'
                : 'text-slate-400 hover:text-blue-400 hover:bg-slate-700'
              }
            `}
          >
            {uploadStatus === 'uploading'
              ? <Loader2 className="w-5 h-5 animate-spin" />
              : <Paperclip className="w-5 h-5" />
            }
          </button>

          {/* 隱藏的 file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={handleFileChange}
          />

          {/* 文字輸入區 */}
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="輸入您的問題，按 Enter 發送..."
            disabled={disabled || isStreaming}
            rows={1}
            className="
              flex-1 bg-transparent text-white placeholder-slate-500
              py-3 pr-2 resize-none outline-none
              disabled:opacity-50 disabled:cursor-not-allowed
            "
          />

          {/* 發送按鈕（右側） */}
          <button
            onClick={handleSubmit}
            disabled={!input.trim() || disabled || isStreaming}
            className="
              m-2 p-2 rounded-lg
              bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700
              text-white disabled:text-slate-500
              transition-colors duration-200
              disabled:cursor-not-allowed
            "
          >
            {isStreaming
              ? <Loader2 className="w-5 h-5 animate-spin" />
              : <Send className="w-5 h-5" />
            }
          </button>
        </div>

        <p className="text-xs text-slate-600 text-center">
          按 Enter 發送，Shift + Enter 換行 ｜ 📎 支援上傳 CSV / Excel
        </p>
      </div>
    </div>
  )
}
