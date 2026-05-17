# 智慧數據分析助理

基於 LangChain + FastAPI + React 建構的智慧資料分析系統，連接阿里雲百煉 Qwen3 模型，實現自然語言查詢資料庫並即時視覺化展示。

## 專案結構

```
Lesson02_LLM_API_and_Data_Assistant/
├── backend/ # 後端服務 (FastAPI + LangChain)
│ ├── app/
│ │ ├── main.py # FastAPI 入口
│ │ └── config.py # 設定管理
│ ├── requirements.txt
│ └── README.md
├── frontend/ # 前端應用 (React + TypeScript)
│ ├── src/
│ │ ├── App.tsx # 主應用
│ │ └── main.tsx # 入口
│ ├── package.json
│ └── README.md
└── README.md
```

## 快速開始

### 1. 啟動後端服務

『`bash
cd backend

# 建立虛擬環境
python -m venv venv
venv\Scripts\activate # Windows
# source venv/bin/activate # Linux/Mac

# 安裝依賴
pip install -r requirements.txt

# 配置環境變數
cp .env.example .env
# 編輯 .env 填入 DASHSCOPE_API_KEY

# 啟動服務
uvicorn app.main:app --reload --port 8000
```

### 2. 啟動前端應用

『`bash
cd frontend

# 安裝依賴
npm install

# 啟動開發伺服器
npm run dev
```

### 3. 存取應用

- 前端: http://localhost:5173
- 後端 API 文件: http://localhost:8000/docs
- 健康檢查: http://localhost:8000/health

## 技術堆疊

| 層級 | 技術 | 說明 |
|------|------|------|
| LLM | 阿里雲百煉 Qwen3 | langchain-community[tongyi] |
| 後端框架 | FastAPI | 非同步、SSE 支援 |
| Agent 框架 | LangChain | SQL Agent + Memory |
| 資料庫 | SQLite3 | 輕量、無需部署 |
| 前端框架 | React 18 | Vite 建置 |
| 狀態管理 | Zustand | 輕量簡潔 |
| UI 元件 | Tailwind CSS | 現代美觀 |
| 圖表庫 | ECharts | 功能豐富 |

## 開發階段

- [x] **Phase 1**: 建構前後端基礎框架
- [ ] **Phase 2**: 前端 UI 開發
- [ ] **Phase 3**: 後端介面開發
- [ ] **Phase 4**: 前後端聯調

## License

MIT
