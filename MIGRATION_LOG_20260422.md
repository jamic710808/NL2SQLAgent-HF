# NL2SQLAgent 遷移至 Hugging Face Spaces 踩坑與實作全紀錄

這份文件記錄了 **NL2SQLAgent** 從 Vercel 遷移至 **Hugging Face Spaces (Docker)** 的完整流程、遭遇到的挑戰及其解決方案，旨在為未來的部署或類似遷移提供參考。

---

## 🚀 遷移背景
由於 **Vercel Serverless Functions** 存在嚴格的執行超時限制（10 秒），導致 AI Agent 在執行長連線任務（如複雜 SQL 查詢或大幅度數據分析）時頻繁失敗。為了尋求更穩定的長時執行環境，我們選擇將專案遷移至 **Hugging Face Spaces**。

---

## 🛠️ 實作流程與關鍵修復

### 1. 架構重構：單一容器化
*   **問題**：原先 Vercel 採用前後端分離部署模式，但 Hugging Face Spaces (Docker) 通常建議單一容器。
*   **解決方案**：
    *   將 FastAPI 後端重新配置，使其在同一進程中負責託管前端打包後的靜態檔案（`dist` 目錄）。
    *   新增了兩階段構建的 `Dockerfile`：第一階段構建 React 前端，第二階段將產物交給 Python 後端。

### 2. Hugging Face Spaces 配置修復 (README.md)
*   **問題**：上傳後出現 `Configuration error`，原因在於 Hugging Face 找不到空間的屬性設定。
*   **關鍵細節**：必須在根目錄的 `README.md` 頂部添加 **YAML Frontmatter**，明確指定 `sdk: docker`。
*   **推送陷阱**：Hugging Face Spaces 預設使用 `main` 分支作為部署來源。若推送到 `master`，則不會觸發自動建置。我們將本地分支更名並強制推送到 `hf main` 才順利啟動部署。

### 3. 通訊埠與環境變數
*   **通訊埠**：Hugging Face 強制要求 Docker 應用程式必須監聽 `7860` 埠。
*   **祕鑰管理**：資料庫連線字串（`POSTGRES_URL`）與 LLM API Key 需在 HF Spaces 的 **Settings -> Variables and secrets** 中配置。

### 4. 程式碼 Bug 修復 (Runtime Error)
*   **問題**：在重構 `main.py` 時，誤刪了 `import os`，導致容器啟動後報錯 `NameError: name 'os' is not defined`。
*   **解決方案**：補齊 `import os` 與缺失的 `HTTPException` 引用。

### 5. 資料庫遷移與自動編號同步 (關鍵坑點)
*   **問題**：遷移到 PostgreSQL 後，對話無法儲存，前端陷入無限轉圈感（SSE 斷線）。
*   **原因**：當我們手動從 SQLite 遷移現有資料到 PostgreSQL 時，雖然資料進去了，但 PostgreSQL 的自增序列（Serial/Sequence）計數器仍然停留在 1，導新插入資料時發生 `IntegrityError`（ID 重複衝突）。
*   **解決方案**：執行以下 SQL 指令強制同步計數器到當前最大 ID：
    ```sql
    SELECT setval('chat_messages_id_seq', (SELECT MAX(id) FROM chat_messages));
    SELECT setval('sales_id_seq', (SELECT MAX(id) FROM sales));
    SELECT setval('employees_id_seq', (SELECT MAX(id) FROM employees));
    ```

---

## 📋 最終成功狀態
*   **前端**：成功於 Hugging Face 網址正確渲染，支援傳統中文。
*   **後端**：FastAPI 動態響應 SSE 流式內容。
*   **數據**：成功連線至 **Prisma (PostgreSQL) 雲端資料庫**，且能正常讀寫歷史紀錄。
*   **模型**：採用 **MiniMax-M2.7**，配置於高效的 API 轉發網址下，回覆速度極快。

---

## 📝 總結建議
若未來再次進行類似遷移，請務必先檢查：
1.  `README.md` 的 YAML 配置是否正確。
2.  `Dockerfile` 的 `USER 1000` 與 `PORT 7860` 是否到位。
3.  資料庫遷移後是否執行了自增重置（Sequence Reset）。

**恭喜！NL2SQLAgent 已成功在 Hugging Face Spaces 穩定運行。**
