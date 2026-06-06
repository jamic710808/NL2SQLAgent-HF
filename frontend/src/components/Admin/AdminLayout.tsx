/**
 * AdminLayout — 管理後台外殼
 *
 * 頂部導覽切換各管理頁，內容區全屏。對應參考平台的「後台管理系統」。
 * 前台（聊天問數）與後台（管理）由 useAppStore.appView 切換。
 */
import { ArrowLeft, Database, GraduationCap, BookText, Share2, Boxes } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import type { AdminTab } from '../../store/useAppStore'
import { DataManagePage } from './DataManagePage'
import { SamplesPage } from './SamplesPage'
import { SemanticsPage } from './SemanticsPage'
import { DataModelPage } from './DataModelPage'
import { GraphPage } from './GraphPage'

const TABS: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
  { id: 'data', label: '數據管理', icon: <Database className="w-4 h-4" /> },
  { id: 'samples', label: '樣本訓練', icon: <GraduationCap className="w-4 h-4" /> },
  { id: 'semantics', label: '語意治理', icon: <BookText className="w-4 h-4" /> },
  { id: 'model', label: '數據建模', icon: <Boxes className="w-4 h-4" /> },
  { id: 'graph', label: '知識圖譜', icon: <Share2 className="w-4 h-4" /> },
]

export function AdminLayout() {
  const { adminTab, setAdminTab, setAppView } = useAppStore()

  return (
    <div className="h-screen flex flex-col bg-slate-900 text-white overflow-hidden">
      {/* 頂部導覽 */}
      <div className="h-14 border-b border-slate-700/50 flex items-center px-4 gap-2 shrink-0">
        <button
          onClick={() => setAppView('chat')}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          返回問數
        </button>
        <div className="w-px h-6 bg-slate-700 mx-1" />
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center">
            <Database className="w-4 h-4 text-white" />
          </div>
          <span className="text-sm font-semibold">智能問數平台 · 管理後台</span>
        </div>

        {/* 分頁 */}
        <div className="flex gap-1 ml-6">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setAdminTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg transition-colors ${
                adminTab === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 內容區 */}
      <div className="flex-1 overflow-auto p-6 min-h-0">
        {adminTab === 'data' && <DataManagePage />}
        {adminTab === 'samples' && <SamplesPage />}
        {adminTab === 'semantics' && <SemanticsPage />}
        {adminTab === 'model' && <DataModelPage />}
        {adminTab === 'graph' && <GraphPage />}
      </div>
    </div>
  )
}
