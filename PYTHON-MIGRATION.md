# Python 後端

## 正式站驗收（2026-12-10）

Render 已切換為 Python，沿用 https://pixel-frontier-rts.onrender.com/。既有 Supabase 專案因暫停而回報 tenant/user not found，已恢復為 Healthy，沒有重設密碼或替換資料庫。

正式站驗收通過：Python 健康檢查、Supabase/TLS、帳號 API 與錯誤登入回應、HTML 和封面圖片、雙人 WebSocket、基地建造完成、迷霧、增量同步、座位重連、AI 教學房間。未使用既有玩家密碼登入，也沒有修改既有玩家資料。驗收工具為 `scripts/check-python-live.py`。

本機驗證為 20 項 Python 測試通過、1 項 MySQL 實機測試跳過；15 項 Node.js 舊版回歸測試通過。後續以此處最新驗收紀錄為準，下方保留移植初期的歷史紀錄。

Python 3.12+ 後端位於 `python_backend/`。網頁與素材沿用，瀏覽器繼續以 JavaScript 繪圖與處理操作。

## 啟動

在 Python 虛擬環境執行：

```sh
python -m pip install -r requirements-python.txt
python -m python_backend
```

Windows 可先用 `python -m venv .venv` 建立環境，再直接執行 `.venv\Scripts\python.exe -m pip install -r requirements-python.txt` 與 `.venv\Scripts\python.exe -m python_backend`。本機已建立 Windows 虛擬環境，可雙擊 `start-python.cmd`。開啟 http://127.0.0.1:8080/，不要用 `file://` 對戰。

支援 `--port`、`--host`，預設讀取 `PORT`、`HOST`。沒有資料庫設定時可使用訪客、AI、雙人房間。

沿用本機 MySQL 設定：`python -m python_backend --mysql-config` 或 `start-python.cmd --mysql-config`。只讀取 Git 已忽略的 `.env.mysql.json`，不重設密碼。

## 模組

| 檔案 | 功能 |
| --- | --- |
| `world.py` | 地圖、數值、路徑、視野 |
| `game.py` | 建造、採集、招募、戰鬥、城門、AI、勝敗 |
| `protocol.py` | WebSocket、房間、重連、迷霧、增量同步、好友邀請、戰績重試 |
| `snapshots.py` | 玩家視野內可同步的資料、迷霧過濾 |
| `identity.py` | 共用的名字與頭像格式檢查 |
| `settings.py` | 倒數、重連與房間清理的時間設定 |
| `accounts.py` | 登入、註冊、個人資料、教學、好友、戰績 |
| `database.py` | PostgreSQL / MySQL、交易、建表 |
| `main.py` / `__main__.py` | FastAPI、啟動入口 |

沿用 scrypt 密碼格式、`windward_session` Cookie、既有資料表與前端封包。`npm start` 現在呼叫 Python，需先啟用虛擬環境。`npm run start:node` 可執行保留的 Node.js 版；舊 `start:local` 和資料庫管理工具仍使用 Node.js。

## 部署

Supabase 可沿用 `DATABASE_URL`、`PGPASSWORD`（密碼未放入 URL 時）、`PG_SSL_CA`。驗證 TLS 憑證與主機名；`PG_SSL=false` 僅用於明確的本機測試。MySQL 沿用 `MYSQL_*` 設定。

`render.yaml` 已準備為 Python：`pip install -r requirements-python.txt` 建置，`python -m python_backend` 啟動。本機修改不代表正式站已部署。服務需另行切換 runtime 與啟動指令，再驗證 `/healthz` 的 `runtime: python`、帳號與雙人連線。

維持單一 instance、單一 Uvicorn worker。對局存在程序記憶體，服務重啟會失去房間；尚未保存的戰績也可能遺失。已寫入資料庫的帳號與戰績繼續保留。

## 驗證

```sh
python -m pip install -r requirements-dev.txt
npm ci
python -m pytest -q tests
```

PostgreSQL API 測試使用 PGlite 引擎與 JSON-lines adapter，不等同 Supabase 網路、libpq、TLS 驗證。MySQL 測試預設跳過；`WINDWARD_TEST_MYSQL_PORT` 只可指向獨立、可丟棄的本機 MySQL instance，會建立並刪除臨時 database。勿指向正式資料庫。

涵蓋地圖、尋路、建造、招募、AI、隔牆射擊、迷霧、房間、重連、HTTP、密碼相容、帳號、好友、個人資料、戰績去重與交易回滾。正式 Supabase 及雲端部署需另行驗證。

## 2026-12-10 本機結果與待辦

後續架構整理：見 `ARCHITECTURE.md`。房間計算與指令共用暫停判斷、加入房間錯誤隔離與逾時清理；畫面同步和身份檢查已分離。下列 13 項是初次移植驗收紀錄，架構整理後的測試數以最新執行結果為準。

- Python：13 項通過、1 項 MySQL 實機整合測試跳過；有一則測試用 HTTP client 的相依套件棄用提示，不影響執行結果。
- 原 Node.js 回歸測試：15 項通過。四組種子的地形、資源、初始視野亦已與 Python 逐格比對。
- 已確認 `python -m python_backend --host 127.0.0.1 --port 8081` 可完成 Uvicorn 啟動；驗證程序已停止。
- MySQL 實機整合測試曾嘗試獨立的 33327 埠，連線逾時，未宣稱通過。不修改原本 MySQL 服務或資料。
- 正式 Supabase 網路與 TLS、Render 版本切換、GitHub 發布尚未執行。依使用者指示，需許可的步驟先擱置，不以其他路徑繞過。
