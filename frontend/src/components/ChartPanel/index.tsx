import { useRef, useState } from 'react'
import {
  BarChart3, Table, PieChart, TrendingUp, Code, AlertCircle,
  Pin, PinOff, Download, ImageDown, Pencil, Play, X, LayoutDashboard,
  FileSpreadsheet, Loader2,
} from 'lucide-react'
import ReactECharts from 'echarts-for-react'
import { useAppStore } from '../../store/useAppStore'
import { databaseApi } from '../../services/api'
import { Chart } from './Chart'
import { DataTable } from './DataTable'
import type { ChartConfig, PinnedChart, ViewMode } from '../../types'

// ── 小工具：匯出 CSV ─────────────────────────────────────────────────────────
function downloadCsv(columns: string[], rows: Array<{ name: string; value: any }>, title: string) {
  const header = columns.join(',')
  const body = rows.map((r) => `${r.name},${r.value}`).join('\n')
  const blob = new Blob(['﻿' + header + '\n' + body], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${title || 'data'}_${Date.now()}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

// ── Dashboard 單張圖表卡片 ────────────────────────────────────────────────────
function PinnedCard({ chart, onUnpin }: { chart: PinnedChart; onUnpin: () => void }) {
  return (
    <div className="bg-slate-800 rounded-xl border border-slate-700/50 overflow-hidden flex flex-col">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-700/40">
        <span className="text-xs font-medium text-slate-300 truncate">{chart.title}</span>
        <button
          onClick={onUnpin}
          title="取消釘選"
          className="ml-2 shrink-0 p-1 rounded hover:bg-slate-700 text-slate-500 hover:text-red-400 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="h-40">
        {/* 小版圖表，不需要 ref（不提供匯出） */}
        <Chart config={chart} />
      </div>
    </div>
  )
}

// ── 主元件 ────────────────────────────────────────────────────────────────────
export function ChartPanel() {
  const {
    chartConfig, tableData, viewMode, setViewMode,
    setChartConfig, currentSql, setCurrentSql,
    setTableData, pinnedCharts, pinChart, unpinChart,
  } = useAppStore()

  // Phase 3-C：PNG 匯出 ref
  const chartRef = useRef<ReactECharts>(null)

  // Phase 3-A：SQL 編輯器狀態
  const [isEditingSql, setIsEditingSql] = useState(false)
  const [editableSql, setEditableSql]   = useState('')
  const [isRerunning, setIsRerunning]   = useState(false)
  const [rerunError, setRerunError]     = useState<string | null>(null)

  // Excel 匯出狀態
  const [isExporting, setIsExporting]   = useState(false)

  // 資料檢查
  const hasData       = chartConfig || tableData
  const hasChartData  = chartConfig && chartConfig.data && chartConfig.data.length > 0
  const hasTableData  = tableData && tableData.rows && tableData.rows.length > 0

  const chartTypes: { type: ChartConfig['type']; icon: React.ReactNode; label: string }[] = [
    { type: 'bar',  icon: <BarChart3  className="w-4 h-4" />, label: '柱狀圖' },
    { type: 'line', icon: <TrendingUp className="w-4 h-4" />, label: '折線圖' },
    { type: 'pie',  icon: <PieChart   className="w-4 h-4" />, label: '圓餅圖' },
  ]

  // ── Phase 3-A：重新執行 SQL ────────────────────────────────────────────────
  const handleRerunSql = async () => {
    if (!editableSql.trim()) return
    setIsRerunning(true)
    setRerunError(null)
    try {
      const result = await databaseApi.executeSQL(editableSql)
      // 更新 SQL 與表格資料
      setCurrentSql(result.sql)
      setTableData({
        columns: result.columns,
        rows: result.rows.map((r) => ({ name: String(r[0] ?? ''), value: r[1] ?? 0 })),
        raw: result.rows,
      })
      setIsEditingSql(false)
    } catch (err: any) {
      setRerunError(err.message || '執行失敗')
    } finally {
      setIsRerunning(false)
    }
  }

  const handleStartEdit = () => {
    setEditableSql(currentSql || '')
    setRerunError(null)
    setIsEditingSql(true)
  }

  const handleCancelEdit = () => {
    setIsEditingSql(false)
    setRerunError(null)
  }

  // ── Phase 3-B：釘選圖表 ───────────────────────────────────────────────────
  const handlePin = () => {
    if (!chartConfig) return
    const already = pinnedCharts.some((c) => c.title === chartConfig.title)
    if (already) return
    const pinned: PinnedChart = {
      ...chartConfig,
      id: `pin_${Date.now()}`,
      pinnedAt: new Date().toISOString(),
      sql: currentSql || '',
    }
    pinChart(pinned)
  }

  const isCurrentPinned = chartConfig
    ? pinnedCharts.some((c) => c.title === chartConfig.title)
    : false

  // ── Phase 3-C：PNG 匯出 ───────────────────────────────────────────────────
  const handleExportPng = () => {
    const instance = chartRef.current?.getEchartsInstance()
    if (!instance) return
    const url = instance.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: '#1e293b',
    })
    const a = document.createElement('a')
    a.href = url
    a.download = `${chartConfig?.title || 'chart'}_${Date.now()}.png`
    a.click()
  }

  const handleExportCsv = () => {
    if (!chartConfig) return
    downloadCsv(
      chartConfig.xField ? [chartConfig.xField, chartConfig.yField || 'value'] : ['name', 'value'],
      chartConfig.data,
      chartConfig.title,
    )
  }

  // ── Excel 匯出 ────────────────────────────────────────────────────────────
  // 優先匯出完整表格（tableData.raw 含所有欄位），退回圖表 name/value
  const getExportData = (): { columns: string[]; rows: Array<Array<string | number>>; title: string } | null => {
    const title = chartConfig?.title || 'data'
    if (tableData?.raw && tableData.raw.length > 0 && tableData.columns?.length) {
      return { columns: tableData.columns, rows: tableData.raw, title }
    }
    if (chartConfig?.data?.length) {
      const cols = [chartConfig.xField || 'name', chartConfig.yField || 'value']
      const rows = chartConfig.data.map((d) => [d.name, d.value] as Array<string | number>)
      return { columns: cols, rows, title }
    }
    return null
  }

  const handleExportExcel = async () => {
    const data = getExportData()
    if (!data) return
    setIsExporting(true)
    try {
      const blob = await databaseApi.exportExcel(data.columns, data.rows, data.title)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${data.title || 'data'}_${Date.now()}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      console.error('Excel 匯出失敗:', err)
    } finally {
      setIsExporting(false)
    }
  }

  // ── 標籤切換 ──────────────────────────────────────────────────────────────
  const tabs: { id: ViewMode; label: string; icon?: React.ReactNode }[] = [
    { id: 'chart',     label: '圖表' },
    { id: 'table',     label: '表格' },
    { id: 'dashboard', label: '儀表板', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
  ]

  return (
    <div className="w-full h-full bg-slate-900 border-l border-slate-700/50 flex flex-col min-w-0">

      {/* ── 頂部欄 ─────────────────────────────────────────────────────── */}
      <div className="h-14 border-b border-slate-700/50 flex items-center justify-between px-4">
        <h2 className="text-sm font-medium text-slate-300">數據視覺化</h2>

        {/* 三個 Tab：圖表 / 表格 / 儀表板 */}
        <div className="flex gap-1 bg-slate-800 rounded-lg p-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setViewMode(tab.id)}
              className={`flex items-center gap-1 px-3 py-1.5 text-xs rounded-md transition-colors ${
                viewMode === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.icon}
              {tab.label}
              {tab.id === 'dashboard' && pinnedCharts.length > 0 && (
                <span className="ml-0.5 bg-blue-500/30 text-blue-300 rounded-full px-1.5 py-0 text-[10px] leading-4">
                  {pinnedCharts.length}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* ── SQL 展示區（含編輯器，dashboard tab 下隱藏） ───────────────── */}
      {currentSql && viewMode !== 'dashboard' && (
        <div className="px-4 py-3 border-b border-slate-700/50">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Code className="w-3.5 h-3.5" />
              <span>執行的 SQL</span>
            </div>
            {/* 3-A：編輯按鈕 */}
            {!isEditingSql && (
              <button
                onClick={handleStartEdit}
                title="編輯 SQL 並重新執行"
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
              >
                <Pencil className="w-3 h-3" />
                編輯
              </button>
            )}
          </div>

          {isEditingSql ? (
            /* ── SQL 編輯模式 ── */
            <div className="space-y-2">
              <textarea
                value={editableSql}
                onChange={(e) => setEditableSql(e.target.value)}
                className="w-full bg-slate-800 border border-slate-600 rounded-lg p-3 text-xs text-green-400 font-mono resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                rows={5}
                spellCheck={false}
                placeholder="SELECT ..."
              />
              {rerunError && (
                <p className="text-xs text-red-400 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  {rerunError}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={handleRerunSql}
                  disabled={isRerunning}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-md text-xs font-medium transition-colors"
                >
                  <Play className="w-3 h-3" />
                  {isRerunning ? '執行中...' : '執行'}
                </button>
                <button
                  onClick={handleCancelEdit}
                  className="px-3 py-1.5 text-xs text-slate-400 hover:text-white hover:bg-slate-700 rounded-md transition-colors"
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            /* ── SQL 顯示模式 ── */
            <pre className="bg-slate-800 rounded-lg p-3 overflow-x-auto max-h-32">
              <code className="text-xs text-green-400 whitespace-pre-wrap">{currentSql}</code>
            </pre>
          )}
        </div>
      )}

      {/* ── 圖表類型選擇器 + 操作按鈕（圖表 tab） ──────────────────────── */}
      {viewMode === 'chart' && hasChartData && !isEditingSql && (
        <div className="px-4 py-3 border-b border-slate-700/50">
          <div className="flex items-center justify-between">
            {/* 切換類型 */}
            <div className="flex gap-2">
              {chartTypes.map(({ type, icon, label }) => (
                <button
                  key={type}
                  onClick={() => chartConfig && setChartConfig({ ...chartConfig, type })}
                  className={`
                    flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs
                    transition-colors duration-200
                    ${chartConfig?.type === type
                      ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                      : 'bg-slate-800 text-slate-400 hover:text-white border border-transparent'
                    }
                  `}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>

            {/* 操作按鈕：釘選 + 匯出 PNG + 匯出 CSV */}
            <div className="flex items-center gap-1">
              {/* Phase 3-B：Pin */}
              <button
                onClick={handlePin}
                disabled={isCurrentPinned}
                title={isCurrentPinned ? '已釘選' : '釘選到儀表板'}
                className={`p-1.5 rounded-md transition-colors text-xs flex items-center gap-1 ${
                  isCurrentPinned
                    ? 'text-amber-400 bg-amber-400/10 cursor-default'
                    : 'text-slate-400 hover:text-amber-400 hover:bg-amber-400/10'
                }`}
              >
                {isCurrentPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
              </button>

              {/* Phase 3-C：PNG */}
              <button
                onClick={handleExportPng}
                title="匯出 PNG"
                className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
              >
                <ImageDown className="w-4 h-4" />
              </button>

              {/* Phase 3-C：CSV */}
              <button
                onClick={handleExportCsv}
                title="匯出 CSV"
                className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
              >
                <Download className="w-4 h-4" />
              </button>

              {/* Excel 匯出（完整表格、帶格式） */}
              <button
                onClick={handleExportExcel}
                disabled={isExporting}
                title="匯出 Excel（.xlsx，完整表格）"
                className="p-1.5 rounded-md text-slate-400 hover:text-emerald-400 hover:bg-emerald-400/10 disabled:opacity-50 transition-colors"
              >
                {isExporting
                  ? <Loader2 className="w-4 h-4 animate-spin" />
                  : <FileSpreadsheet className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 內容區域 ─────────────────────────────────────────────────── */}
      <div className="flex-1 p-4 min-h-0 overflow-auto">

        {/* === Dashboard Tab === */}
        {viewMode === 'dashboard' ? (
          pinnedCharts.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500">
              <LayoutDashboard className="w-12 h-12 mb-4 opacity-30" />
              <p className="text-sm">尚未釘選任何圖表</p>
              <p className="text-xs mt-1 text-slate-600">在圖表 Tab 點擊釘選按鈕加入</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              {pinnedCharts.map((chart) => (
                <PinnedCard
                  key={chart.id}
                  chart={chart}
                  onUnpin={() => unpinChart(chart.id)}
                />
              ))}
            </div>
          )
        ) : !hasData ? (
          /* === 無資料狀態 === */
          <div className="h-full flex flex-col items-center justify-center text-slate-500">
            <AlertCircle className="w-12 h-12 mb-4 opacity-30" />
            <p className="text-sm">暫無數據</p>
            <p className="text-xs mt-1 text-slate-600">發送查詢後將顯示結果</p>
          </div>
        ) : viewMode === 'chart' ? (
          hasChartData ? (
            <div className="h-full bg-slate-800/50 rounded-xl p-4">
              {/* Phase 3-C：傳入 ref 以取得 ECharts instance */}
              <Chart ref={chartRef} config={chartConfig!} />
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-slate-500">
              <BarChart3 className="w-12 h-12 mb-4 opacity-30" />
              <p className="text-sm">無視覺化數據</p>
              <p className="text-xs mt-1 text-slate-600">切換到表格視圖查看數據</p>
            </div>
          )
        ) : (
          /* === 表格 Tab === */
          hasTableData ? (
            <div className="h-full flex flex-col bg-slate-800/50 rounded-xl overflow-hidden">
              {/* 表格工具列：Excel / CSV 匯出 */}
              <div className="flex items-center justify-end gap-1 px-3 py-2 border-b border-slate-700/40">
                <button
                  onClick={handleExportExcel}
                  disabled={isExporting}
                  title="匯出 Excel（.xlsx，帶格式）"
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs text-slate-400 hover:text-emerald-400 hover:bg-emerald-400/10 disabled:opacity-50 transition-colors"
                >
                  {isExporting
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <FileSpreadsheet className="w-3.5 h-3.5" />}
                  Excel
                </button>
                <button
                  onClick={handleExportCsv}
                  title="匯出 CSV"
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
              </div>
              <div className="flex-1 overflow-hidden">
                <DataTable data={tableData!} />
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-slate-500">
              <Table className="w-12 h-12 mb-4 opacity-30" />
              <p className="text-sm">無表格數據</p>
            </div>
          )
        )}
      </div>

      {/* ── 底部資訊欄 ───────────────────────────────────────────────── */}
      <div className="px-4 py-3 border-t border-slate-700/50">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            數據行數: {tableData?.rows?.length || chartConfig?.data?.length || 0}
          </span>
          <span>
            {viewMode === 'dashboard'
              ? `已釘選 ${pinnedCharts.length} 張圖表`
              : hasData
                ? '即時數據'
                : '等待查詢'
            }
          </span>
        </div>
      </div>
    </div>
  )
}
