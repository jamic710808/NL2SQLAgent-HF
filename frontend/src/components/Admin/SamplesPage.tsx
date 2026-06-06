/**
 * 樣本訓練頁（模組5）：全屏管理 few-shot 範例。
 * 復用 SamplePanel 的完整邏輯，置於寬容器中。
 */
import { GraduationCap } from 'lucide-react'
import { SamplePanel } from '../ChatSidebar/SamplePanel'

export function SamplesPage() {
  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-4">
        <h1 className="text-xl font-semibold flex items-center gap-2">
          <GraduationCap className="w-5 h-5 text-purple-400" />樣本訓練
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          管理「問題→正確 SQL」範例。提問時系統會自動檢索相似範例，引導 AI 寫出更準的 SQL。
        </p>
      </div>
      <div className="bg-slate-800/30 rounded-xl border border-slate-700/50">
        {/* SamplePanel 自帶完整 CRUD/搜尋/匯入匯出；forceOpen 讓它在管理頁恆展開 */}
        <SamplePanel forceOpen />
      </div>
    </div>
  )
}
