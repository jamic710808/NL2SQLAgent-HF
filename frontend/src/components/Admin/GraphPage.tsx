/**
 * 知識圖譜頁（模組3）：用 ECharts force graph 視覺化表/欄位關係。
 * 零新依賴（沿用 echarts-for-react）。
 */
import { useState, useEffect } from 'react'
import { Share2, RefreshCw, Loader2 } from 'lucide-react'
import ReactECharts from 'echarts-for-react'

interface GraphNode { id: string; name: string; category: string; table?: string }
interface GraphLink { source: string; target: string; type: string; via?: string }
interface GraphData { nodes: GraphNode[]; links: GraphLink[]; table_count: number }

export function GraphPage() {
  const [data, setData] = useState<GraphData | null>(null)
  const [loading, setLoading] = useState(true)

  const load = () => {
    setLoading(true)
    fetch('/api/database/graph').then(r => r.json())
      .then(setData).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const getOption = () => {
    if (!data) return {}
    // 邊樣式：fk 實線藍、guess 虛線橙、has 淡灰
    const linkStyle = (type: string) => {
      if (type === 'fk') return { color: '#3b82f6', width: 2, type: 'solid' as const }
      if (type === 'guess') return { color: '#f59e0b', width: 1.5, type: 'dashed' as const }
      return { color: '#475569', width: 1, type: 'solid' as const }
    }
    return {
      tooltip: {
        backgroundColor: 'rgba(30,41,59,0.95)', borderColor: '#475569',
        textStyle: { color: '#e2e8f0' },
        formatter: (p: any) => {
          if (p.dataType === 'edge') {
            const m: Record<string, string> = { fk: '外鍵關聯', guess: '推測關聯', has: '欄位' }
            return `${m[p.data.type] || p.data.type}${p.data.via ? `（via ${p.data.via}）` : ''}`
          }
          return p.data.category === 'table' ? `資料表：${p.data.name}` : `欄位：${p.data.name}`
        },
      },
      legend: [{
        data: ['資料表', '欄位'],
        textStyle: { color: '#94a3b8' },
        top: 8,
      }],
      series: [{
        type: 'graph',
        layout: 'force',
        roam: true,
        draggable: true,
        categories: [{ name: '資料表' }, { name: '欄位' }],
        force: { repulsion: 180, edgeLength: [40, 120], gravity: 0.08 },
        label: {
          show: true, position: 'right', color: '#cbd5e1', fontSize: 11,
          formatter: (p: any) => p.data.name,
        },
        emphasis: { focus: 'adjacency', label: { fontSize: 13 } },
        data: data.nodes.map(n => ({
          id: n.id,
          name: n.name,
          category: n.category === 'table' ? 0 : 1,
          symbolSize: n.category === 'table' ? 36 : 14,
          itemStyle: { color: n.category === 'table' ? '#3b82f6' : '#64748b' },
          label: { show: n.category === 'table' },  // 預設只顯示表名，避免太擠
        })),
        links: data.links.map(l => ({
          source: l.source, target: l.target, type: l.type, via: l.via,
          lineStyle: linkStyle(l.type),
        })),
      }],
    }
  }

  const fkCount = data?.links.filter(l => l.type === 'fk').length ?? 0
  const guessCount = data?.links.filter(l => l.type === 'guess').length ?? 0

  return (
    <div className="max-w-6xl mx-auto h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-xl font-semibold flex items-center gap-2">
            <Share2 className="w-5 h-5 text-amber-400" />知識圖譜
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            資料表與欄位的關係圖。<span className="text-blue-400">藍實線</span>＝外鍵，
            <span className="text-amber-400">橙虛線</span>＝同名欄位推測關聯。可拖曳、滾輪縮放。
          </p>
        </div>
        <button onClick={load}
          className="flex items-center gap-1.5 px-3 py-2 text-sm text-slate-400 hover:text-white border border-slate-700 rounded-lg transition-colors">
          <RefreshCw className="w-4 h-4" />重新整理
        </button>
      </div>

      {data && (
        <div className="flex gap-4 mb-3 text-xs text-slate-500">
          <span>{data.table_count} 張表</span>
          <span className="text-blue-400">{fkCount} 個外鍵關聯</span>
          <span className="text-amber-400">{guessCount} 個推測關聯</span>
        </div>
      )}

      <div className="flex-1 bg-slate-800/30 rounded-xl border border-slate-700/50 min-h-[480px] overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center h-full"><Loader2 className="w-8 h-8 text-slate-500 animate-spin" /></div>
        ) : data && data.nodes.length > 0 ? (
          <ReactECharts option={getOption()} style={{ height: '100%', minHeight: 480 }} theme="dark" />
        ) : (
          <div className="flex items-center justify-center h-full text-slate-500">尚無資料表可繪製</div>
        )}
      </div>
    </div>
  )
}
