import React, { useState, useEffect } from 'react'
import { X, Save, Loader2, RefreshCw, CheckCircle2, AlertCircle, Database } from 'lucide-react'
import { api, LLMSettings, databaseApi, type SchemaIndexStatus } from '../services/api'

interface Props {
  isOpen: boolean
  onClose: () => void
}

// 每個供應商的預設 LLM 模型與 Embedding 模型
const PROVIDERS = [
  {
    id: 'OpenAI',
    url: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    defaultEmbedModel: 'text-embedding-3-small',
  },
  {
    id: 'Anthropic Claude（需透過代理）',
    url: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3-5-sonnet',
    defaultEmbedModel: 'openai/text-embedding-3-small',
  },
  {
    id: 'DeepSeek',
    url: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    defaultEmbedModel: 'text-embedding-3-small',
  },
  {
    id: '硅基流動 (SiliconFlow)',
    url: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    defaultEmbedModel: 'BAAI/bge-m3',
  },
  {
    id: 'Minimax',
    url: 'https://api.minimax.chat/v1',
    defaultModel: 'abab6.5-chat',
    defaultEmbedModel: 'embo-01',
  },
  {
    id: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    defaultEmbedModel: 'openai/text-embedding-3-small',
  },
  {
    id: 'Ollama',
    url: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5',
    defaultEmbedModel: 'nomic-embed-text',
  },
  { id: '自訂端點', url: '', defaultModel: '', defaultEmbedModel: '' },
]

type RebuildStatus = 'idle' | 'loading' | 'success' | 'error'

export function SettingsModal({ isOpen, onClose }: Props) {
  const [settings, setSettings] = useState<LLMSettings>({
    provider: 'OpenAI',
    base_url: 'https://api.openai.com/v1',
    api_key: '',
    model_name: 'gpt-4o-mini',
    embed_model: 'text-embedding-3-small',
  })
  const [isLoading, setIsLoading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  // Phase 2-C：schema 索引狀態
  const [indexStatus, setIndexStatus] = useState<SchemaIndexStatus | null>(null)
  const [indexStatusLoading, setIndexStatusLoading] = useState(false)
  const [rebuildStatus, setRebuildStatus] = useState<RebuildStatus>('idle')
  const [rebuildMsg, setRebuildMsg] = useState('')

  useEffect(() => {
    if (isOpen) {
      loadSettings()
      loadIndexStatus()
    }
  }, [isOpen])

  const loadSettings = async () => {
    setIsLoading(true)
    try {
      const data = await api.settings.getLlm()
      setSettings(data)
    } catch (err) {
      console.error('Failed to load settings:', err)
    } finally {
      setIsLoading(false)
    }
  }

  const loadIndexStatus = async () => {
    setIndexStatusLoading(true)
    try {
      const status = await databaseApi.getSchemaIndexStatus()
      setIndexStatus(status)
    } catch {
      setIndexStatus(null)
    } finally {
      setIndexStatusLoading(false)
    }
  }

  const handleProviderChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const providerId = e.target.value
    const provider = PROVIDERS.find((p) => p.id === providerId)
    if (provider) {
      setSettings((prev) => ({
        ...prev,
        provider: provider.id,
        base_url: provider.url,
        model_name: provider.defaultModel,
        embed_model: provider.defaultEmbedModel,
      }))
    } else {
      setSettings((prev) => ({ ...prev, provider: providerId }))
    }
  }

  const handleSave = async () => {
    setIsSaving(true)
    try {
      await api.settings.updateLlm(settings)
      // 設定變更後更新索引狀態（後端已 invalidate）
      await loadIndexStatus()
      onClose()
    } catch (err) {
      console.error('Failed to save settings:', err)
      alert('儲存失敗: ' + err)
    } finally {
      setIsSaving(false)
    }
  }

  const handleRebuildIndex = async () => {
    setRebuildStatus('loading')
    setRebuildMsg('')
    try {
      const result = await databaseApi.rebuildSchemaIndex()
      setRebuildStatus('success')
      setRebuildMsg(`索引建立完成，共 ${result.table_count} 張資料表`)
      await loadIndexStatus()
    } catch (err: any) {
      setRebuildStatus('error')
      setRebuildMsg(err.message || '重建失敗')
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center">
      <div className="bg-slate-900 border border-slate-700/50 rounded-xl w-[540px] max-h-[90vh] overflow-y-auto shadow-2xl">

        {/* ── Header ── */}
        <div className="flex items-center justify-between p-4 border-b border-slate-700/50 bg-slate-800/50 sticky top-0 z-10">
          <h2 className="text-lg font-semibold text-white">模型供應商設定</h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-slate-700 rounded-md text-slate-400 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
          </div>
        ) : (
          <>
            {/* ── Section 1：LLM 設定 ── */}
            <div className="p-6 space-y-4">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                LLM 設定
              </p>

              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-300">供應商 (Provider)</label>
                <select
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={settings.provider}
                  onChange={handleProviderChange}
                >
                  {PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>{p.id}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-300">Base URL</label>
                <input
                  type="text"
                  value={settings.base_url}
                  onChange={(e) => setSettings({ ...settings, base_url: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-slate-500"
                  placeholder="例如：https://api.openai.com/v1"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-300">API Key</label>
                <input
                  type="password"
                  value={settings.api_key}
                  onChange={(e) => setSettings({ ...settings, api_key: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-slate-500"
                  placeholder="請輸入 API Key"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">對話模型</label>
                  <input
                    type="text"
                    value={settings.model_name}
                    onChange={(e) => setSettings({ ...settings, model_name: e.target.value })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-slate-500 text-sm"
                    placeholder="gpt-4o-mini"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">
                    Embedding 模型
                    <span className="ml-1 text-xs text-slate-500">（Schema 索引用）</span>
                  </label>
                  <input
                    type="text"
                    value={settings.embed_model}
                    onChange={(e) => setSettings({ ...settings, embed_model: e.target.value })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-slate-500 text-sm"
                    placeholder="text-embedding-3-small"
                  />
                </div>
              </div>
            </div>

            {/* ── Divider ── */}
            <div className="border-t border-slate-700/30 mx-6" />

            {/* ── Section 2：Schema 語意索引 ── */}
            <div className="p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-slate-400" />
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  Schema 語意索引
                </p>
              </div>

              <p className="text-xs text-slate-500 leading-relaxed">
                為每張資料表建立 Embedding，讓 Agent 在多表環境下精準選表，減少無關 schema 干擾。
                儲存設定或上傳新資料後，索引需重建。
              </p>

              {/* 索引狀態 */}
              <div className="bg-slate-800/60 rounded-lg p-3 space-y-2">
                {indexStatusLoading ? (
                  <div className="flex items-center gap-2 text-slate-400 text-sm">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>讀取索引狀態...</span>
                  </div>
                ) : indexStatus ? (
                  <>
                    <div className="flex items-center gap-2">
                      {indexStatus.is_built ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                      )}
                      <span className={`text-sm font-medium ${indexStatus.is_built ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {indexStatus.is_built
                          ? `已索引 ${indexStatus.table_count} 張資料表`
                          : '索引尚未建立'}
                      </span>
                    </div>
                    {indexStatus.is_built && indexStatus.tables.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {indexStatus.tables.map((t) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 bg-slate-700 text-slate-300 text-xs rounded-full"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <span className="text-sm text-slate-500">無法取得索引狀態</span>
                )}
              </div>

              {/* 重建按鈕 + 狀態回饋 */}
              <div className="flex items-center gap-3">
                <button
                  onClick={handleRebuildIndex}
                  disabled={rebuildStatus === 'loading'}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium
                    bg-slate-700 hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed
                    text-slate-200 transition-colors"
                >
                  {rebuildStatus === 'loading' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  重新建立索引
                </button>

                {rebuildStatus === 'success' && (
                  <span className="text-xs text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {rebuildMsg}
                  </span>
                )}
                {rebuildStatus === 'error' && (
                  <span className="text-xs text-red-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {rebuildMsg}
                  </span>
                )}
              </div>
            </div>
          </>
        )}

        {/* ── Footer ── */}
        <div className="p-4 border-t border-slate-700/50 bg-slate-800/50 flex justify-end gap-3 sticky bottom-0">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            disabled={isSaving || isLoading}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-600/50 text-white rounded-lg text-sm font-medium flex items-center gap-2 transition-colors"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            儲存設定
          </button>
        </div>
      </div>
    </div>
  )
}
