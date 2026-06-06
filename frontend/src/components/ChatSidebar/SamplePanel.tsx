/**
 * SamplePanel — 模組 5：樣本訓練（few-shot SQL 範例庫）
 *
 * 功能：列表 / 新增 / 刪除 / 搜尋測試 / 匯入匯出。
 * 風格與 UploadPanel 一致（側邊欄可展開區塊）。
 */
import { useState, useRef, useEffect, ChangeEvent } from 'react'
import {
  GraduationCap, ChevronDown, ChevronUp, Plus, Trash2, Search,
  Download, Upload, Loader2, CheckCircle2, XCircle,
} from 'lucide-react'
import { sampleApi } from '../../services/api'
import type { SqlSample, SampleMatch } from '../../services/api'

export function SamplePanel({ forceOpen = false }: { forceOpen?: boolean }) {
  const [expanded, setExpanded] = useState(forceOpen)
  const [samples, setSamples] = useState<SqlSample[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)

  // 新增表單
  const [showAdd, setShowAdd] = useState(false)
  const [q, setQ] = useState('')
  const [sql, setSql] = useState('')
  const [saving, setSaving] = useState(false)

  // 搜尋測試
  const [testQ, setTestQ] = useState('')
  const [matches, setMatches] = useState<SampleMatch[] | null>(null)
  const [testing, setTesting] = useState(false)

  const [msg, setMsg] = useState('')
  const [msgType, setMsgType] = useState<'ok' | 'err' | ''>('')
  const fileRef = useRef<HTMLInputElement>(null)

  const load = () => {
    setLoading(true)
    sampleApi.list().then(d => { setSamples(d.samples); setTotal(d.total) })
      .catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { if (expanded || forceOpen) load() }, [expanded, forceOpen])

  const flash = (m: string, t: 'ok' | 'err') => { setMsg(m); setMsgType(t); setTimeout(() => setMsg(''), 4000) }

  const onAdd = async () => {
    if (!q.trim() || !sql.trim()) return
    setSaving(true)
    try {
      await sampleApi.create(q.trim(), sql.trim())
      setQ(''); setSql(''); setShowAdd(false)
      flash('已新增範例', 'ok')
      load()
    } catch (e) {
      flash(e instanceof Error ? e.message : '新增失敗', 'err')
    } finally { setSaving(false) }
  }

  const onDelete = async (id: number) => {
    try { await sampleApi.remove(id); load() } catch { /* ignore */ }
  }

  const onTest = async () => {
    if (!testQ.trim()) return
    setTesting(true)
    try {
      const r = await sampleApi.search(testQ.trim(), 3)
      setMatches(r.matches)
    } catch { setMatches([]) } finally { setTesting(false) }
  }

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const r = await sampleApi.importFile(file)
      flash(r.message, 'ok')
      load()
    } catch (err) {
      flash(err instanceof Error ? err.message : '匯入失敗', 'err')
    }
  }

  return (
    <div className={forceOpen ? 'p-4' : 'border-t border-slate-700/50 pt-3 px-3 pb-2'}>
      {!forceOpen && (
        <button onClick={() => setExpanded(v => !v)} className="w-full flex items-center justify-between mb-2 group">
          <div className="flex items-center gap-1.5">
            <GraduationCap className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-300" />
            <span className="text-xs font-medium text-slate-400 group-hover:text-slate-300 transition-colors">
              樣本訓練
            </span>
            {total > 0 && (
              <span className="text-[10px] bg-purple-500/20 text-purple-400 px-1.5 py-0.5 rounded-full">{total}</span>
            )}
          </div>
          {expanded ? <ChevronUp className="w-3 h-3 text-slate-500" /> : <ChevronDown className="w-3 h-3 text-slate-500" />}
        </button>
      )}

      {(expanded || forceOpen) && (
        <div className="space-y-2">
          <p className="text-[10px] text-slate-600 leading-tight">
            教 AI 寫對 SQL：存「問題→正確 SQL」範例，提問時自動參考相似範例。
          </p>

          {/* 動作列 */}
          <div className="flex gap-1">
            <button
              onClick={() => setShowAdd(v => !v)}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-white bg-purple-600 hover:bg-purple-500 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />新增
            </button>
            <button onClick={() => sampleApi.downloadTemplate()} title="下載匯入範本"
              className="px-2 py-1.5 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors">
              <Download className="w-3.5 h-3.5" />
            </button>
            <button onClick={() => fileRef.current?.click()} title="批量匯入"
              className="px-2 py-1.5 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors">
              <Upload className="w-3.5 h-3.5" />
            </button>
            <button onClick={() => sampleApi.exportFile()} title="匯出全部"
              className="px-2 py-1.5 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors">
              <Download className="w-3.5 h-3.5 rotate-180" />
            </button>
          </div>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={onImport} />

          {/* 新增表單 */}
          {showAdd && (
            <div className="space-y-1.5 p-2 bg-slate-800/60 rounded-lg">
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="問題：例 統計各部門人數"
                className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-500" />
              <textarea value={sql} onChange={e => setSql(e.target.value)} placeholder="正確 SQL：SELECT ..." rows={2}
                className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-green-400 font-mono resize-none focus:outline-none focus:ring-1 focus:ring-purple-500" />
              <button onClick={onAdd} disabled={saving}
                className="w-full flex items-center justify-center gap-1 px-2 py-1 text-[11px] text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50 rounded">
                {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : '儲存範例'}
              </button>
            </div>
          )}

          {/* 搜尋測試 */}
          <div className="space-y-1.5">
            <div className="flex gap-1">
              <input value={testQ} onChange={e => setTestQ(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && onTest()}
                placeholder="搜尋測試：輸入問題看會匹配到哪些範例"
                className="flex-1 bg-slate-800 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:ring-1 focus:ring-blue-500" />
              <button onClick={onTest} disabled={testing}
                className="px-2 py-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded">
                {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              </button>
            </div>
            {matches !== null && (
              <div className="p-2 bg-slate-800/60 rounded-lg space-y-1">
                {matches.length === 0
                  ? <p className="text-[10px] text-slate-500">無相似範例（提問時不會注入）</p>
                  : matches.map(m => (
                    <div key={m.id} className="text-[10px] leading-tight">
                      <span className="text-blue-400">相似度 {(m.score * 100).toFixed(0)}%</span>
                      <span className="text-slate-400"> · {m.question}</span>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* 訊息 */}
          {msg && (
            <div className={`flex items-start gap-1.5 p-1.5 rounded-lg ${msgType === 'ok' ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
              {msgType === 'ok' ? <CheckCircle2 className="w-3 h-3 text-green-400 mt-0.5 shrink-0" /> : <XCircle className="w-3 h-3 text-red-400 mt-0.5 shrink-0" />}
              <p className={`text-[10px] leading-tight ${msgType === 'ok' ? 'text-green-400' : 'text-red-400'}`}>{msg}</p>
            </div>
          )}

          {/* 範例清單 */}
          {loading ? (
            <div className="flex justify-center py-2"><Loader2 className="w-4 h-4 text-slate-500 animate-spin" /></div>
          ) : samples.length > 0 && (
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {samples.map(s => (
                <div key={s.id} className="px-2 py-1.5 bg-slate-800/60 rounded-lg group">
                  <div className="flex items-start gap-1">
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] text-slate-300 leading-tight truncate">{s.question}</p>
                      <p className="text-[10px] text-green-600/80 font-mono truncate">{s.sql}</p>
                      {s.hit_count > 0 && <span className="text-[9px] text-slate-600">採用 {s.hit_count} 次</span>}
                    </div>
                    <button onClick={() => onDelete(s.id)} title="刪除"
                      className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 text-slate-600 hover:text-red-400">
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
