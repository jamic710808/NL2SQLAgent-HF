/**
 * UploadPanel — CSV / Excel 上傳面板
 *
 * 支援多 sheet：Excel 檔案的每個非空 sheet 各自建成一張資料表
 * 命名規則：
 *   - 單 sheet / CSV → upload_{file}
 *   - 多 sheet        → upload_{file}_{sheet}
 */

import { useRef, useState, DragEvent, ChangeEvent } from 'react'
import {
  Upload, FileSpreadsheet, CheckCircle2, XCircle,
  Loader2, ChevronDown, ChevronUp, Trash2, Layers, Plus, Download
} from 'lucide-react'
import { databaseApi } from '../../services/api'
import type { UploadResult, UploadSheetResult, TableColumnSpec } from '../../services/api'

// ── localStorage 持久化 ──────────────────────────────────────────────────────

const STORAGE_KEY = 'uploaded_tables'

interface UploadedTable extends UploadSheetResult {
  original_file: string
  uploaded_at: string
}

function loadUploadedTables(): UploadedTable[] {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') }
  catch { return [] }
}

function saveUploadedTables(tables: UploadedTable[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tables))
}

// ── 元件 ────────────────────────────────────────────────────────────────────

type UploadState = 'idle' | 'uploading' | 'success' | 'error'

export function UploadPanel() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadState, setUploadState] = useState<UploadState>('idle')
  const [lastResult, setLastResult] = useState<UploadResult | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [uploadedTables, setUploadedTables] = useState<UploadedTable[]>(loadUploadedTables)
  const [isExpanded, setIsExpanded] = useState(true)

  // ── 核心上傳邏輯 ──────────────────────────────────────────────────────────

  const handleFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!['csv', 'xlsx', 'xls'].includes(ext)) {
      setErrorMsg(`不支援 .${ext}，請上傳 .csv / .xlsx / .xls`)
      setUploadState('error')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg(`檔案超過 10 MB（${(file.size / 1024 / 1024).toFixed(1)} MB）`)
      setUploadState('error')
      return
    }

    setUploadState('uploading')
    setErrorMsg('')
    setLastResult(null)

    try {
      const result = await databaseApi.uploadFile(file)
      setLastResult(result)
      setUploadState('success')

      // 合併進已上傳清單（同名表覆蓋）
      const newEntries: UploadedTable[] = result.results.map(r => ({
        ...r,
        original_file: file.name,
        uploaded_at: new Date().toISOString(),
      }))
      const existingNames = new Set(newEntries.map(e => e.table_name))
      const prev = loadUploadedTables().filter(t => !existingNames.has(t.table_name))
      const updated = [...newEntries, ...prev]
      saveUploadedTables(updated)
      setUploadedTables(updated)
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : '上傳失敗，請重試')
      setUploadState('error')
    }
  }

  // ── 拖放 / 點擊 ───────────────────────────────────────────────────────────

  const onDragOver = (e: DragEvent) => { e.preventDefault(); setIsDragging(true) }
  const onDragLeave = () => setIsDragging(false)
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) handleFile(file)
  }
  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFile(file)
    e.target.value = ''
  }

  const removeTable = (tableName: string) => {
    const updated = uploadedTables.filter(t => t.table_name !== tableName)
    saveUploadedTables(updated)
    setUploadedTables(updated)
  }

  // ── 渲染：成功卡片（支援多 sheet）────────────────────────────────────────

  const renderSuccessCards = (result: UploadResult) => {
    const isMulti = result.results.length > 1
    return (
      <div className="space-y-1.5">
        {isMulti && (
          <div className="flex items-center gap-1.5 px-1">
            <Layers className="w-3 h-3 text-green-400" />
            <span className="text-[11px] text-green-400 font-medium">
              {result.results.length} 個工作表全部匯入
            </span>
          </div>
        )}
        {result.results.map((r: UploadSheetResult) => (
          <SheetCard key={r.table_name} sheet={r} isMulti={isMulti} />
        ))}
      </div>
    )
  }

  return (
    <div className="border-t border-slate-700/50 pt-3 px-3 pb-2">
      {/* 標題列 */}
      <button
        onClick={() => setIsExpanded(v => !v)}
        className="w-full flex items-center justify-between mb-2 group"
      >
        <div className="flex items-center gap-1.5">
          <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-300" />
          <span className="text-xs font-medium text-slate-400 group-hover:text-slate-300 transition-colors">
            建立新表（分析用）
          </span>
          {uploadedTables.length > 0 && (
            <span className="text-[10px] bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded-full">
              {uploadedTables.length}
            </span>
          )}
        </div>
        {isExpanded
          ? <ChevronUp className="w-3 h-3 text-slate-500" />
          : <ChevronDown className="w-3 h-3 text-slate-500" />
        }
      </button>

      {isExpanded && (
        <div className="space-y-2">
          {/* 拖放區域 */}
          <div
            onClick={() => uploadState !== 'uploading' && inputRef.current?.click()}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            className={`
              relative cursor-pointer rounded-lg border-2 border-dashed p-3
              flex flex-col items-center gap-1.5 transition-all duration-200
              ${isDragging
                ? 'border-blue-400 bg-blue-500/10'
                : 'border-slate-600 hover:border-slate-500 hover:bg-slate-800/50'}
              ${uploadState === 'uploading' ? 'pointer-events-none opacity-60' : ''}
            `}
          >
            {uploadState === 'uploading' ? (
              <>
                <Loader2 className="w-5 h-5 text-blue-400 animate-spin" />
                <span className="text-[11px] text-slate-400">上傳中…</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4 text-slate-500" />
                <span className="text-[11px] text-slate-400 text-center leading-tight">
                  點擊或拖放 CSV / Excel
                </span>
                <span className="text-[10px] text-slate-600 text-center leading-tight">
                  建立一張新表來分析 · 多工作表 · 最大 10 MB
                </span>
              </>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={onInputChange}
          />

          {/* 成功 */}
          {uploadState === 'success' && lastResult && (
            <div className="p-2 bg-green-500/10 border border-green-500/20 rounded-lg space-y-1.5">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-green-400 shrink-0" />
                <p className="text-[11px] text-green-400 font-medium leading-tight">
                  {lastResult.message}
                </p>
              </div>
              {renderSuccessCards(lastResult)}
            </div>
          )}

          {/* 錯誤 */}
          {uploadState === 'error' && (
            <div className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/20 rounded-lg">
              <XCircle className="w-3.5 h-3.5 text-red-400 mt-0.5 shrink-0" />
              <p className="text-[11px] text-red-400 leading-tight">{errorMsg}</p>
            </div>
          )}

          {/* 已上傳清單 */}
          {uploadedTables.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] text-slate-600 px-0.5">已上傳資料表</p>
              {uploadedTables.map(t => (
                <div
                  key={t.table_name}
                  className="flex items-center gap-1.5 px-2 py-1.5 bg-slate-800/60 rounded-lg group"
                >
                  <FileSpreadsheet className="w-3 h-3 text-slate-500 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] text-slate-300 truncate font-mono leading-tight">
                      {t.table_name}
                    </p>
                    <p className="text-[10px] text-slate-600">
                      {t.row_count.toLocaleString()} 筆
                      {t.sheet_name && t.sheet_name !== t.original_file && (
                        <span className="ml-1 text-slate-700">· {t.sheet_name}</span>
                      )}
                    </p>
                  </div>
                  <button
                    onClick={() => removeTable(t.table_name)}
                    title="從清單移除（不刪除資料庫資料）"
                    className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 hover:text-red-400 text-slate-600"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 第二區塊：追加到現有表（與上面「建新表」是不同功能）*/}
      <AppendSection />
    </div>
  )
}

// ── 子元件：追加到現有資料表 ──────────────────────────────────────────────────

function AppendSection() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [isExpanded, setIsExpanded] = useState(false)
  const [tables, setTables] = useState<string[]>([])
  const [target, setTarget] = useState('')
  const [cols, setCols] = useState<TableColumnSpec[]>([])
  const [state, setState] = useState<UploadState>('idle')
  const [msg, setMsg] = useState('')
  const [loadingTables, setLoadingTables] = useState(false)

  // 展開時載入可選資料表
  const loadTables = () => {
    setLoadingTables(true)
    fetch('/api/database/tables')
      .then(r => r.json())
      .then(d => setTables(d.tables || []))
      .catch(() => {})
      .finally(() => setLoadingTables(false))
  }

  const onToggle = () => {
    const next = !isExpanded
    setIsExpanded(next)
    if (next && tables.length === 0) loadTables()
  }

  // 選表時載入欄位規格
  const onSelectTable = async (t: string) => {
    setTarget(t)
    setCols([])
    setState('idle')
    setMsg('')
    if (!t) return
    try {
      const info = await databaseApi.getTableColumns(t)
      setCols(info.columns)
    } catch {
      /* 靜默 */
    }
  }

  const onDownloadTemplate = async () => {
    if (!target) return
    try {
      await databaseApi.downloadTemplate(target)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '範本下載失敗')
      setState('error')
    }
  }

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !target) return
    setState('uploading')
    setMsg('')
    try {
      const res = await databaseApi.appendToTable(target, file)
      setState('success')
      setMsg(res.message)
      // 重新載入欄位（筆數可能變，但這裡只刷新狀態）
    } catch (err) {
      setState('error')
      setMsg(err instanceof Error ? err.message : '追加失敗')
    }
  }

  const fillable = cols.filter(c => !c.is_auto)

  return (
    <div className="border-t border-slate-700/50 pt-3 mt-3">
      <button onClick={onToggle} className="w-full flex items-center justify-between mb-2 group">
        <div className="flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-300" />
          <span className="text-xs font-medium text-slate-400 group-hover:text-slate-300 transition-colors">
            追加到現有表
          </span>
        </div>
        {isExpanded ? <ChevronUp className="w-3 h-3 text-slate-500" /> : <ChevronDown className="w-3 h-3 text-slate-500" />}
      </button>

      {isExpanded && (
        <div className="space-y-2">
          <p className="text-[10px] text-slate-600 leading-tight">
            把新資料「加進」既有表（不覆蓋）。先選表、下載範本、依格式填好再上傳。
          </p>

          {/* 選擇目標表 */}
          <select
            value={target}
            onChange={(e) => onSelectTable(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] text-slate-300 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="">{loadingTables ? '載入中…' : '選擇要追加的資料表'}</option>
            {tables.map(t => <option key={t} value={t}>{t}</option>)}
          </select>

          {target && (
            <>
              {/* 欄位格式說明 */}
              {fillable.length > 0 && (
                <div className="bg-slate-800/60 rounded-lg p-2 space-y-1">
                  <p className="text-[10px] text-slate-500">需填欄位與格式：</p>
                  {fillable.map(c => (
                    <div key={c.name} className="text-[10px] leading-tight">
                      <span className="font-mono text-slate-300">{c.name}</span>
                      <span className="text-slate-500"> · {c.friendly_type}</span>
                      {c.required
                        ? <span className="text-amber-500"> · 必填</span>
                        : <span className="text-slate-600"> · 選填</span>}
                    </div>
                  ))}
                </div>
              )}

              {/* 下載範本 */}
              <button
                onClick={onDownloadTemplate}
                className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] text-blue-400 hover:text-blue-300 hover:bg-blue-500/10 border border-blue-500/30 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                下載格式範本 (.xlsx)
              </button>

              {/* 上傳追加 */}
              <button
                onClick={() => state !== 'uploading' && fileRef.current?.click()}
                disabled={state === 'uploading'}
                className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
              >
                {state === 'uploading'
                  ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />追加中…</>
                  : <><Upload className="w-3.5 h-3.5" />上傳並追加</>}
              </button>
              <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={onFile} />
            </>
          )}

          {/* 結果 */}
          {state === 'success' && (
            <div className="flex items-start gap-2 p-2 bg-green-500/10 border border-green-500/20 rounded-lg">
              <CheckCircle2 className="w-3.5 h-3.5 text-green-400 mt-0.5 shrink-0" />
              <p className="text-[11px] text-green-400 leading-tight">{msg}</p>
            </div>
          )}
          {state === 'error' && (
            <div className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/20 rounded-lg">
              <XCircle className="w-3.5 h-3.5 text-red-400 mt-0.5 shrink-0" />
              <p className="text-[11px] text-red-400 leading-tight">{msg}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── 子元件：單一 sheet 卡片 ──────────────────────────────────────────────────

function SheetCard({ sheet, isMulti }: { sheet: UploadSheetResult; isMulti: boolean }) {
  return (
    <div className="flex items-start gap-1.5 pl-1">
      <div className="flex-1 min-w-0">
        <p className="text-[11px] text-green-300 font-mono truncate leading-tight">
          {sheet.table_name}
        </p>
        <p className="text-[10px] text-green-600">
          {sheet.row_count.toLocaleString()} 筆 · {sheet.columns.length} 欄
          {isMulti && (
            <span className="ml-1 text-green-700">（{sheet.sheet_name}）</span>
          )}
        </p>
      </div>
    </div>
  )
}
