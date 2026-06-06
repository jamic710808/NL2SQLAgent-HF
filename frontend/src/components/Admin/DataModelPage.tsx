/**
 * 數據建模頁（模組3 ER 卡片圖）：每張表畫成結構卡片（欄位/型別/主鍵），
 * 卡片之間用 SVG 連線標示關聯（外鍵實線 / 推測虛線）。零新依賴。
 */
import { useState, useEffect, useRef, useLayoutEffect, useCallback } from 'react'
import { Boxes, RefreshCw, Loader2, KeyRound } from 'lucide-react'
import { erModelApi } from '../../services/api'
import type { ErModel, ErRelation } from '../../services/api'

interface Box { left: number; top: number; right: number; bottom: number; cx: number; cy: number }

export function DataModelPage() {
  const [model, setModel] = useState<ErModel | null>(null)
  const [loading, setLoading] = useState(true)
  const containerRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const [boxes, setBoxes] = useState<Record<string, Box>>({})

  const load = () => {
    setLoading(true)
    erModelApi.get().then(setModel).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  // 量測每張卡片相對容器的位置，供 SVG 畫線
  const measure = useCallback(() => {
    const cont = containerRef.current
    if (!cont) return
    const cRect = cont.getBoundingClientRect()
    const next: Record<string, Box> = {}
    for (const [name, el] of Object.entries(cardRefs.current)) {
      if (!el) continue
      const r = el.getBoundingClientRect()
      next[name] = {
        left: r.left - cRect.left + cont.scrollLeft,
        top: r.top - cRect.top + cont.scrollTop,
        right: r.right - cRect.left + cont.scrollLeft,
        bottom: r.bottom - cRect.top + cont.scrollTop,
        cx: r.left - cRect.left + cont.scrollLeft + r.width / 2,
        cy: r.top - cRect.top + cont.scrollTop + r.height / 2,
      }
    }
    setBoxes(next)
  }, [])

  useLayoutEffect(() => {
    if (!model) return
    measure()
    const ro = new ResizeObserver(measure)
    if (containerRef.current) ro.observe(containerRef.current)
    window.addEventListener('resize', measure)
    return () => { ro.disconnect(); window.removeEventListener('resize', measure) }
  }, [model, measure])

  // 兩卡片中心連線：從邊緣交點出發，較美觀
  const edgePoint = (from: Box, to: Box) => {
    const dx = to.cx - from.cx, dy = to.cy - from.cy
    const hw = (from.right - from.left) / 2, hh = (from.bottom - from.top) / 2
    if (dx === 0 && dy === 0) return [from.cx, from.cy]
    const scale = Math.min(
      hw / (Math.abs(dx) || 1e-6),
      hh / (Math.abs(dy) || 1e-6),
    )
    return [from.cx + dx * scale, from.cy + dy * scale]
  }

  const renderLink = (rel: ErRelation, i: number) => {
    const a = boxes[rel.from], b = boxes[rel.to]
    if (!a || !b) return null
    const [x1, y1] = edgePoint(a, b)
    const [x2, y2] = edgePoint(b, a)
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2
    const color = rel.type === 'fk' ? '#3b82f6' : '#f59e0b'
    return (
      <g key={i}>
        <line x1={x1} y1={y1} x2={x2} y2={y2}
          stroke={color} strokeWidth={1.5}
          strokeDasharray={rel.type === 'fk' ? '0' : '5 4'} />
        <rect x={mx - 28} y={my - 9} width={56} height={18} rx={4}
          fill="#1e293b" stroke={color} strokeWidth={0.5} opacity={0.95} />
        <text x={mx} y={my + 3} textAnchor="middle" fontSize={9} fill={color}>
          {rel.via} · R:1
        </text>
      </g>
    )
  }

  const fkCount = model?.relations.filter(r => r.type === 'fk').length ?? 0
  const guessCount = model?.relations.filter(r => r.type === 'guess').length ?? 0

  return (
    <div className="max-w-full h-full flex flex-col">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Boxes className="w-5 h-5 text-indigo-400" />數據建模
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            每張表的結構卡片與關聯。<span className="text-blue-400">藍實線</span>＝外鍵，
            <span className="text-amber-400">橙虛線</span>＝同名欄位推測關聯。
          </p>
        </div>
        <button onClick={load}
          className="flex items-center gap-1.5 px-3 py-2 text-sm text-slate-400 hover:text-white border border-slate-700 rounded-lg transition-colors">
          <RefreshCw className="w-4 h-4" />重新整理
        </button>
      </div>

      {model && (
        <div className="flex gap-4 mb-3 text-xs text-slate-500">
          <span>{model.tables.length} 張表</span>
          <span className="text-blue-400">{fkCount} 個外鍵</span>
          <span className="text-amber-400">{guessCount} 個推測關聯</span>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-slate-500 animate-spin" /></div>
      ) : (
        <div ref={containerRef} className="relative flex-1 overflow-auto bg-slate-900/40 rounded-xl border border-slate-700/50 p-6">
          {/* SVG 關聯線層（在卡片下方） */}
          <svg className="absolute inset-0 pointer-events-none" style={{ width: '100%', height: '100%', overflow: 'visible' }}>
            {model?.relations.map(renderLink)}
          </svg>

          {/* 卡片網格 */}
          <div className="relative flex flex-wrap gap-6" style={{ zIndex: 1 }}>
            {model?.tables.map(t => (
              <div
                key={t.name}
                ref={el => { cardRefs.current[t.name] = el }}
                className="w-60 bg-slate-800 rounded-lg border border-slate-600/60 shadow-lg overflow-hidden self-start"
              >
                <div className="bg-gradient-to-r from-indigo-600/40 to-slate-800 px-3 py-2 border-b border-slate-600/50">
                  <span className="text-sm font-semibold text-indigo-200 font-mono">{t.name}</span>
                  <span className="text-[10px] text-slate-500 ml-2">{t.columns.length} 欄</span>
                </div>
                <div className="divide-y divide-slate-700/40">
                  {t.columns.map(c => (
                    <div key={c.name} className="flex items-center gap-2 px-3 py-1.5">
                      {c.primary_key
                        ? <KeyRound className="w-3 h-3 text-amber-400 shrink-0" />
                        : <span className="w-3 shrink-0" />}
                      <span className={`text-xs font-mono flex-1 truncate ${c.primary_key ? 'text-amber-200 font-medium' : 'text-slate-300'}`}>
                        {c.name}
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">{c.type}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
