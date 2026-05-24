import { useMemo } from 'react'
import type { TableData } from '../../types'

interface DataTableProps {
  data: TableData
}

// ── 數字格式化工具 ────────────────────────────────────────────────────────────

/** 嘗試把值轉成數字；非數字回傳 null */
function toNumber(val: unknown): number | null {
  if (val == null || val === '') return null
  if (typeof val === 'number') return isNaN(val) ? null : val
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').trim()
    // 僅接受純數字字串（避免把 "2024-01" 之類誤判）
    if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned)
      return isNaN(n) ? null : n
    }
  }
  return null
}

/**
 * 欄位級偵測：哪些欄要套千分位。
 * 規則（保守，避免誤格式化年份/ID）：
 * - 欄名含 year/年/date/日期/月份/id/編號/代碼 → 不格式化
 * - 該欄 80% 以上的值能轉成數字，才算數值欄
 * - 若數值全是 1900~2999 的整數（像年份）→ 不格式化
 */
function detectNumericColumns(columns: string[], rows: Array<Array<unknown>>): boolean[] {
  return columns.map((col, idx) => {
    const name = col.toLowerCase()
    if (/(year|年|date|日期|月份|編號|代碼|code)/.test(name) || name === 'id' || name.endsWith('id')) {
      return false
    }

    let numericCount = 0
    let total = 0
    let allYearLike = true
    for (const row of rows.slice(0, 50)) {
      const v = row[idx]
      if (v == null || v === '') continue
      total++
      const num = toNumber(v)
      if (num != null) {
        numericCount++
        if (!(Number.isInteger(num) && num >= 1900 && num <= 2999)) allYearLike = false
      } else {
        allYearLike = false
      }
    }
    if (total === 0) return false
    if (numericCount / total < 0.8) return false
    if (allYearLike) return false
    return true
  })
}

/** 套千分位（最多 2 位小數，整數不補小數點） */
function formatNumber(val: unknown): string {
  const num = toNumber(val)
  if (num == null) return String(val ?? '-')
  return num.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

// ── 元件 ────────────────────────────────────────────────────────────────────

export function DataTable({ data }: DataTableProps) {
  const { columns, rows, raw } = data

  // 優先使用 raw 資料（原始行陣列），否則退回 rows
  const displayRows: Array<Array<unknown>> = useMemo(() => {
    if (raw && raw.length > 0) return raw
    return rows.map((row) => [row.name, row.value])
  }, [raw, rows])

  // 哪些欄要套千分位（用 raw 陣列格式偵測）
  const numericCols = useMemo(
    () => detectNumericColumns(columns, displayRows),
    [columns, displayRows]
  )

  if (displayRows.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-slate-500">
        暫無數據
      </div>
    )
  }

  return (
    <div className="h-full overflow-auto">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-slate-800">
          <tr>
            {columns.map((col, idx) => (
              <th
                key={`${col}-${idx}`}
                className={`px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider border-b border-slate-700 ${
                  numericCols[idx] ? 'text-right' : 'text-left'
                }`}
              >
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-700/50">
          {displayRows.map((row, rowIndex) => (
            <tr key={rowIndex} className="hover:bg-slate-800/50 transition-colors">
              {Array.isArray(row)
                ? row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className={`px-4 py-3 text-sm whitespace-nowrap ${
                        numericCols[cellIndex]
                          ? 'text-right tabular-nums text-slate-200'
                          : 'text-left text-slate-300'
                      }`}
                    >
                      {numericCols[cellIndex] ? formatNumber(cell) : String(cell ?? '-')}
                    </td>
                  ))
                : columns.map((col, colIndex) => {
                    const cell = (row as Record<string, unknown>)[col]
                    return (
                      <td
                        key={colIndex}
                        className={`px-4 py-3 text-sm whitespace-nowrap ${
                          numericCols[colIndex]
                            ? 'text-right tabular-nums text-slate-200'
                            : 'text-left text-slate-300'
                        }`}
                      >
                        {numericCols[colIndex] ? formatNumber(cell) : String(cell ?? '-')}
                      </td>
                    )
                  })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
