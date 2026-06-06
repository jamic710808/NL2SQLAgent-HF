/**
 * SemanticPanel — 模組 4（詞語映射）+ 模組 2（語意治理）
 *
 * 兩個子區塊：
 *  - 詞語映射：口語詞 → 實際欄位值（「完成」→ completed）
 *  - 語意治理：表/欄位的業務描述（讓 AI 看懂縮寫欄位）
 * 風格同 SamplePanel。
 */
import { useState, useEffect } from 'react'
import {
  BookText, ChevronDown, ChevronUp, Plus, Trash2, Loader2,
  CheckCircle2, XCircle,
} from 'lucide-react'
import { semanticApi } from '../../services/api'
import type { ValueMapping, SchemaDesc } from '../../services/api'

export function SemanticPanel({ forceOpen = false }: { forceOpen?: boolean }) {
  const [expanded, setExpanded] = useState(forceOpen)
  const [tab, setTab] = useState<'mapping' | 'desc'>('mapping')
  const [tables, setTables] = useState<string[]>([])

  const [msg, setMsg] = useState('')
  const [msgType, setMsgType] = useState<'ok' | 'err'>('ok')
  const flash = (m: string, t: 'ok' | 'err') => { setMsg(m); setMsgType(t); setTimeout(() => setMsg(''), 3500) }

  useEffect(() => {
    if (!expanded && !forceOpen) return
    fetch('/api/database/tables').then(r => r.json()).then(d => setTables(d.tables || [])).catch(() => {})
  }, [expanded, forceOpen])

  return (
    <div className={forceOpen ? 'p-4' : 'border-t border-slate-700/50 pt-3 px-3 pb-2'}>
      {!forceOpen && (
        <button onClick={() => setExpanded(v => !v)} className="w-full flex items-center justify-between mb-2 group">
          <div className="flex items-center gap-1.5">
            <BookText className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-300" />
            <span className="text-xs font-medium text-slate-400 group-hover:text-slate-300 transition-colors">語意治理</span>
          </div>
          {expanded ? <ChevronUp className="w-3 h-3 text-slate-500" /> : <ChevronDown className="w-3 h-3 text-slate-500" />}
        </button>
      )}

      {(expanded || forceOpen) && (
        <div className="space-y-2">
          {/* 子分頁 */}
          <div className="flex gap-1 bg-slate-800 rounded-lg p-0.5">
            <button onClick={() => setTab('mapping')}
              className={`flex-1 px-2 py-1 text-[11px] rounded transition-colors ${tab === 'mapping' ? 'bg-teal-600 text-white' : 'text-slate-400 hover:text-white'}`}>
              詞語映射
            </button>
            <button onClick={() => setTab('desc')}
              className={`flex-1 px-2 py-1 text-[11px] rounded transition-colors ${tab === 'desc' ? 'bg-teal-600 text-white' : 'text-slate-400 hover:text-white'}`}>
              欄位描述
            </button>
          </div>

          {tab === 'mapping'
            ? <MappingTab tables={tables} flash={flash} />
            : <DescTab tables={tables} flash={flash} />}

          {msg && (
            <div className={`flex items-start gap-1.5 p-1.5 rounded-lg ${msgType === 'ok' ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
              {msgType === 'ok' ? <CheckCircle2 className="w-3 h-3 text-green-400 mt-0.5 shrink-0" /> : <XCircle className="w-3 h-3 text-red-400 mt-0.5 shrink-0" />}
              <p className={`text-[10px] leading-tight ${msgType === 'ok' ? 'text-green-400' : 'text-red-400'}`}>{msg}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── 詞語映射子分頁 ────────────────────────────────────────────────────────────
function MappingTab({ tables, flash }: { tables: string[]; flash: (m: string, t: 'ok' | 'err') => void }) {
  const [list, setList] = useState<ValueMapping[]>([])
  const [spoken, setSpoken] = useState('')
  const [actual, setActual] = useState('')
  const [table, setTable] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => semanticApi.listMappings().then(d => setList(d.mappings)).catch(() => {})
  useEffect(() => { load() }, [])

  const onAdd = async () => {
    if (!spoken.trim() || !actual.trim()) return
    setSaving(true)
    try {
      await semanticApi.addMapping(spoken.trim(), actual.trim(), table || undefined)
      setSpoken(''); setActual('')
      flash('已新增映射', 'ok'); load()
    } catch (e) { flash(e instanceof Error ? e.message : '失敗', 'err') } finally { setSaving(false) }
  }

  return (
    <div className="space-y-2">
      <p className="text-[10px] text-slate-600 leading-tight">口語詞 → 實際值（例：「完成」→ completed），AI 會在 WHERE 用實際值。</p>
      <div className="space-y-1.5 p-2 bg-slate-800/60 rounded-lg">
        <div className="flex gap-1">
          <input value={spoken} onChange={e => setSpoken(e.target.value)} placeholder="口語詞 完成"
            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:ring-1 focus:ring-teal-500" />
          <span className="text-slate-500 text-[11px] self-center">→</span>
          <input value={actual} onChange={e => setActual(e.target.value)} placeholder="實際值 completed"
            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-green-400 font-mono focus:outline-none focus:ring-1 focus:ring-teal-500" />
        </div>
        <select value={table} onChange={e => setTable(e.target.value)}
          className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:ring-1 focus:ring-teal-500">
          <option value="">（適用全部表，選填）</option>
          {tables.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <button onClick={onAdd} disabled={saving}
          className="w-full flex items-center justify-center gap-1 px-2 py-1 text-[11px] text-white bg-teal-600 hover:bg-teal-500 disabled:opacity-50 rounded">
          {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <><Plus className="w-3 h-3" />新增映射</>}
        </button>
      </div>

      {list.length > 0 && (
        <div className="space-y-1 max-h-40 overflow-y-auto">
          {list.map(m => (
            <div key={m.id} className="flex items-center gap-1.5 px-2 py-1 bg-slate-800/60 rounded group">
              <div className="flex-1 min-w-0 text-[11px] leading-tight">
                <span className="text-slate-300">{m.spoken_term}</span>
                <span className="text-slate-500"> → </span>
                <span className="text-green-400 font-mono">{m.actual_value}</span>
                {m.table_name && <span className="text-slate-600 text-[10px]"> · {m.table_name}</span>}
              </div>
              <button onClick={() => semanticApi.removeMapping(m.id).then(load)}
                className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 text-slate-600 hover:text-red-400">
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── 欄位描述子分頁 ────────────────────────────────────────────────────────────
function DescTab({ tables, flash }: { tables: string[]; flash: (m: string, t: 'ok' | 'err') => void }) {
  const [table, setTable] = useState('')
  const [columns, setColumns] = useState<string[]>([])
  const [column, setColumn] = useState('')
  const [desc, setDesc] = useState('')
  const [list, setList] = useState<SchemaDesc[]>([])
  const [saving, setSaving] = useState(false)

  const loadList = (t: string) => {
    if (!t) { setList([]); return }
    semanticApi.listDescriptions(t).then(d => setList(d.descriptions)).catch(() => {})
  }

  const onSelectTable = async (t: string) => {
    setTable(t); setColumn(''); setDesc('')
    loadList(t)
    if (t) {
      try { const r = await semanticApi.tableColumns(t); setColumns(r.columns) } catch { setColumns([]) }
    } else setColumns([])
  }

  const onSave = async () => {
    if (!table || !desc.trim()) return
    setSaving(true)
    try {
      await semanticApi.upsertDescription(table, desc.trim(), column || undefined)
      setDesc('')
      flash('已儲存描述', 'ok'); loadList(table)
    } catch (e) { flash(e instanceof Error ? e.message : '失敗', 'err') } finally { setSaving(false) }
  }

  return (
    <div className="space-y-2">
      <p className="text-[10px] text-slate-600 leading-tight">為表/欄位加業務說明，讓 AI 看懂縮寫欄位（例：cust_lv＝客戶等級）。</p>
      <select value={table} onChange={e => onSelectTable(e.target.value)}
        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:ring-1 focus:ring-teal-500">
        <option value="">選擇資料表</option>
        {tables.map(t => <option key={t} value={t}>{t}</option>)}
      </select>

      {table && (
        <div className="space-y-1.5 p-2 bg-slate-800/60 rounded-lg">
          <select value={column} onChange={e => setColumn(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:ring-1 focus:ring-teal-500">
            <option value="">（整張表的描述）</option>
            {columns.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <textarea value={desc} onChange={e => setDesc(e.target.value)} rows={2}
            placeholder="業務描述：例 客戶等級，1=一般 2=VIP"
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 resize-none focus:outline-none focus:ring-1 focus:ring-teal-500" />
          <button onClick={onSave} disabled={saving}
            className="w-full flex items-center justify-center gap-1 px-2 py-1 text-[11px] text-white bg-teal-600 hover:bg-teal-500 disabled:opacity-50 rounded">
            {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : '儲存描述'}
          </button>
        </div>
      )}

      {list.length > 0 && (
        <div className="space-y-1 max-h-40 overflow-y-auto">
          {list.map(s => (
            <div key={s.id} className="flex items-start gap-1.5 px-2 py-1 bg-slate-800/60 rounded group">
              <div className="flex-1 min-w-0 text-[10px] leading-tight">
                <p className="text-slate-400 font-mono">{s.column_name ? `${s.table_name}.${s.column_name}` : `${s.table_name}（整表）`}</p>
                <p className="text-slate-300">{s.business_desc}</p>
              </div>
              <button onClick={() => semanticApi.removeDescription(s.id).then(() => loadList(table))}
                className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 text-slate-600 hover:text-red-400">
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
