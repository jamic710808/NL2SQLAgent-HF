/**
 * 語意治理頁（模組4 詞語映射 + 模組2 欄位描述）：全屏管理。
 */
import { BookText } from 'lucide-react'
import { SemanticPanel } from '../ChatSidebar/SemanticPanel'

export function SemanticsPage() {
  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-4">
        <h1 className="text-xl font-semibold flex items-center gap-2">
          <BookText className="w-5 h-5 text-teal-400" />語意治理
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          詞語映射（口語詞→實際值）與欄位業務描述，讓 AI 理解你的資料語意。
        </p>
      </div>
      <div className="bg-slate-800/30 rounded-xl border border-slate-700/50">
        <SemanticPanel forceOpen />
      </div>
    </div>
  )
}
