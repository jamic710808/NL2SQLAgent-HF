# 第一階段：前端構建
FROM node:20-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

# 第二階段：後端與最終鏡像
FROM python:3.11-slim
WORKDIR /app

# 安裝系統依賴 (如果需要編譯一些 Python 包)
RUN apt-get update && apt-get install -y \
    build-essential \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

# 安裝 Python 依賴
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 複製後端代碼
COPY backend /app/backend
# 建立 api 目錄 (如果需要相容性)
COPY api /app/api

# 建立資料夾並設定權限 (Hugging Face 使用 UID 1000)
RUN mkdir -p /app/data && chown -R 1000:1000 /app

# 從第一階段複製前端產物
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

# 切換到非 root 用戶
USER 1000

# 設定環境變數
ENV PORT=7860
ENV HOST=0.0.0.0
ENV PYTHONPATH=/app/backend

# 啟動指令
CMD uvicorn app.main:app --host $HOST --port $PORT
