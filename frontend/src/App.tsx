import { useEffect, useState, useRef, useCallback } from 'react'
import { ChatSidebar } from './components/ChatSidebar'
import { ChatArea } from './components/ChatArea'
import { ChartPanel } from './components/ChartPanel'
import { AdminLayout } from './components/Admin/AdminLayout'
import { useAppStore } from './store/useAppStore'

// localStorage 記住使用者調整的欄寬
const LS_LEFT = 'layout_left_width'
const LS_RIGHT = 'layout_right_width'
const loadWidth = (key: string, fallback: number) => {
  const v = Number(localStorage.getItem(key))
  return Number.isFinite(v) && v > 0 ? v : fallback
}

// 欄寬限制
const LEFT_MIN = 200, LEFT_MAX = 420
const RIGHT_MIN = 320, RIGHT_MAX = 800

function App() {
  const appView = useAppStore((s) => s.appView)
  const [backendStatus, setBackendStatus] = useState<'checking' | 'connected' | 'disconnected'>('checking')
  const [leftWidth, setLeftWidth] = useState(() => loadWidth(LS_LEFT, 256))
  const [chartPanelWidth, setChartPanelWidth] = useState(() => loadWidth(LS_RIGHT, 450))
  // 目前正在拖曳哪一側：'left' | 'right' | null
  const dragging = useRef<'left' | 'right' | null>(null)

  const startDrag = (side: 'left' | 'right') => (e: React.MouseEvent) => {
    dragging.current = side
    e.preventDefault()
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  const handleMouseUp = useCallback(() => {
    if (dragging.current) {
      // 拖曳結束時存進 localStorage
      if (dragging.current === 'left') localStorage.setItem(LS_LEFT, String(leftWidth))
      else localStorage.setItem(LS_RIGHT, String(chartPanelWidth))
      dragging.current = null
      document.body.style.cursor = 'default'
      document.body.style.userSelect = 'auto'
    }
  }, [leftWidth, chartPanelWidth])

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!dragging.current) return
    if (dragging.current === 'left') {
      // 左欄寬度 = 滑鼠 X 座標
      const w = e.clientX
      if (w >= LEFT_MIN && w <= LEFT_MAX) setLeftWidth(w)
    } else {
      // 右欄寬度 = 視窗寬 - 滑鼠 X 座標
      const w = window.innerWidth - e.clientX
      if (w >= RIGHT_MIN && w <= RIGHT_MAX) setChartPanelWidth(w)
    }
  }, [])

  useEffect(() => {
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [handleMouseMove, handleMouseUp])

  useEffect(() => {
    const checkBackend = async () => {
      try {
        const response = await fetch('/health')
        if (response.ok) {
          setBackendStatus('connected')
        } else {
          setBackendStatus('disconnected')
        }
      } catch {
        setBackendStatus('disconnected')
      }
    }

    checkBackend()
    // 每 30 秒检查一次
    const interval = setInterval(checkBackend, 30000)
    return () => clearInterval(interval)
  }, [])

  // 後台管理模式：全屏管理介面
  if (appView === 'admin') {
    return <AdminLayout />
  }

  return (
    <div className="h-screen flex bg-slate-900 text-white overflow-hidden">
      {/* 左側 - 會話管理（可拉動寬度） */}
      <div style={{ width: leftWidth, flexShrink: 0 }} className="h-full">
        <ChatSidebar />
      </div>

      {/* 左側拖拉桿 */}
      <div
        className="w-1 bg-transparent hover:bg-blue-500 cursor-col-resize transition-colors z-10 flex-shrink-0"
        onMouseDown={startDrag('left')}
        title="拖曳調整側欄寬度"
      />

      {/* 中間 - 聊天區域（flex-1 撐滿剩餘空間） */}
      <div className="flex-1 flex flex-col h-full min-w-0 min-h-0 overflow-hidden">
        <ChatArea />
      </div>

      {/* 右側拖拉桿 */}
      <div
        className="w-1 bg-transparent hover:bg-blue-500 cursor-col-resize transition-colors z-10 flex-shrink-0"
        onMouseDown={startDrag('right')}
        title="拖曳調整圖表面板寬度"
      />

      {/* 右側 - 圖表面板（可拉動寬度） */}
      <div style={{ width: chartPanelWidth, flexShrink: 0 }}>
        <ChartPanel />
      </div>

      {/* 后端状态指示器 */}
      <div className="fixed bottom-4 right-4 z-50">
        {backendStatus === 'checking' && (
          <div className="px-3 py-1.5 bg-slate-800 rounded-full text-slate-400 text-xs flex items-center gap-2">
            <div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse" />
            檢查後端連線...
          </div>
        )}
        {backendStatus === 'connected' && (
          <div className="px-3 py-1.5 bg-green-500/20 rounded-full text-green-400 text-xs flex items-center gap-2">
            <div className="w-2 h-2 bg-green-400 rounded-full" />
            後端已連線
          </div>
        )}
        {backendStatus === 'disconnected' && (
          <div className="px-3 py-1.5 bg-red-500/20 rounded-full text-red-400 text-xs flex items-center gap-2">
            <div className="w-2 h-2 bg-red-400 rounded-full" />
            後端未連線
          </div>
        )}
      </div>
    </div>
  )
}

export default App
