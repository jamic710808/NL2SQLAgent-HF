/**
 * 數據管理頁（模組1）：列出使用者資料表、上傳新表、刪除上傳表。
 */
import { useState, useEffect, useRef, ChangeEvent } from 'react'
import {
  Database, Trash2, Upload, RefreshCw, Loader2, FileSpreadsheet,
  CheckCircle2, XCircle, AlertTriangle, Plus, Download,
} from 'lucide-react'
import { databaseApi } from '../../services/api'

interface UserTable {
  name: string
  row_count: number | null
  column_count: number
  columns: string[]
  is_upload: boolean
}

export function DataManagePage() {
  const [tables, setTables] = useState<UserTable[]>([])
  const [loading, setLoading] = useState(true)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [msgType, setMsgType] = useState<'ok' | 'err'>('ok')
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  // 追加到現有表
  const [appendTarget, setAppendTarget] = useState<string | null>(null)
  const appendFileRef = useRef<HTMLInputElement>(null)

  const flash = (m: string, t: 'ok' | 'err') => { setMsg(m); setMsgType(t); setTimeout(() => setMsg(''), 4000) }

  const load = () => {
    setLoading(true)
    fetch('/api/database/user-tables').then(r => r.json())
      .then(d => setTables(d.tables || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const onDelete = async (name: string) => {
    try {
      const r = await fetch(`/api/database/tables/${encodeURIComponent(name)}`, { method: 'DELETE' })
      if (!r.ok) { const e = await r.json(); throw new Error(e.detail) }
      flash(`已刪除 ${name}`, 'ok')
      setConfirmDel(null)
      load()
    } catch (e) { flash(e instanceof Error ? e.message : '刪除失敗', 'err') }
  }

  const onUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      const r = await databaseApi.uploadFile(file)
      flash(r.message, 'ok')
      load()
    } catch (err) {
      flash(err instanceof Error ? err.message : '上傳失敗', 'err')
    } finally { setUploading(false) }
  }

  // 追加：選表後觸發檔案選擇，呼叫 append API
  const startAppend = (name: string) => {
    setAppendTarget(name)
    setTimeout(() => appendFileRef.current?.click(), 0)
  }
  const onAppendFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    const target = appendTarget
    setAppendTarget(null)
    if (!file || !target) return
    try {
      const r = await databaseApi.appendToTable(target, file)
      flash(r.message, 'ok')
      load()
    } catch (err) {
      flash(err instanceof Error ? err.message : '追加失敗', 'err')
    }
  }

  return (
    <div className="max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Database className="w-5 h-5 text-blue-400" />數據管理
          </h1>
          <p className="text-sm text-slate-500 mt-1">管理資料庫中的資料表，上傳新資料或刪除上傳的表。</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => fileRef.current?.click()} disabled={uploading}
            className="flex items-center gap-1.5 px-3 py-2 text-sm bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors">
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            上傳資料
          </button>
          <button onClick={load}
            className="flex items-center gap-1.5 px-3 py-2 text-sm text-slate-400 hover:text-white border border-slate-700 rounded-lg transition-colors">
            <RefreshCw className="w-4 h-4" />重新整理
          </button>
        </div>
      </div>
      <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={onUpload} />
      <input ref={appendFileRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={onAppendFile} />

      {msg && (
        <div className={`flex items-center gap-2 p-3 mb-4 rounded-lg ${msgType === 'ok' ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
          {msgType === 'ok' ? <CheckCircle2 className="w-4 h-4 text-green-400" /> : <XCircle className="w-4 h-4 text-red-400" />}
          <p className={`text-sm ${msgType === 'ok' ? 'text-green-400' : 'text-red-400'}`}>{msg}</p>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-slate-500 animate-spin" /></div>
      ) : (
        <div className="bg-slate-800/50 rounded-xl overflow-hidden border border-slate-700/50">
          <table className="w-full">
            <thead className="bg-slate-800">
              <tr className="text-left text-xs text-slate-400 uppercase">
                <th className="px-4 py-3">資料表</th>
                <th className="px-4 py-3 text-right">筆數</th>
                <th className="px-4 py-3 text-right">欄位數</th>
                <th className="px-4 py-3">來源</th>
                <th className="px-4 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/40">
              {tables.map(t => (
                <tr key={t.name} className="hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-slate-500" />
                      <span className="text-sm font-mono text-slate-200">{t.name}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 ml-6 truncate max-w-md">{t.columns.join(', ')}</p>
                  </td>
                  <td className="px-4 py-3 text-right text-sm text-slate-300 tabular-nums">{t.row_count?.toLocaleString() ?? '-'}</td>
                  <td className="px-4 py-3 text-right text-sm text-slate-300 tabular-nums">{t.column_count}</td>
                  <td className="px-4 py-3">
                    {t.is_upload
                      ? <span className="text-[11px] bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-full">上傳</span>
                      : <span className="text-[11px] bg-slate-700 text-slate-400 px-2 py-0.5 rounded-full">範例</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {confirmDel === t.name ? (
                      <div className="flex items-center justify-end gap-1">
                        <span className="text-[11px] text-amber-400 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />確定刪除?</span>
                        <button onClick={() => onDelete(t.name)} className="px-2 py-1 text-[11px] bg-red-600 hover:bg-red-500 text-white rounded">刪除</button>
                        <button onClick={() => setConfirmDel(null)} className="px-2 py-1 text-[11px] text-slate-400 hover:text-white rounded">取消</button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => databaseApi.downloadTemplate(t.name)} title="下載追加範本"
                          className="p-1.5 text-slate-500 hover:text-blue-400 hover:bg-blue-500/10 rounded transition-colors">
                          <Download className="w-4 h-4" />
                        </button>
                        <button onClick={() => startAppend(t.name)} title="追加資料到此表"
                          className="p-1.5 text-slate-500 hover:text-emerald-400 hover:bg-emerald-500/10 rounded transition-colors">
                          <Plus className="w-4 h-4" />
                        </button>
                        {t.is_upload ? (
                          <button onClick={() => setConfirmDel(t.name)} title="刪除此表"
                            className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded transition-colors">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-600 ml-1">範例不可刪</span>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {tables.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500 text-sm">尚無資料表</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
