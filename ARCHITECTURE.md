# 風起群島：從玩家操作看懂程式

2026-12-13 新增角色系統：`collection.py` 管解鎖與軍功，`commanders.py` 管地圖上的技能與支援，`assets/commanders-ui.js` 管編隊頁。前端樣式及操作已從 `index.html` 拆到 `assets/base.css`、`assets/game.js`，本輪介面另在 `assets/command-center.css`。完整流程見 [COMMANDERS.md](COMMANDERS.md)。以下舊架構段落描述移植時狀態，歷史測試數與發布狀態不代表本輪驗證。

先記住三個角色：**瀏覽器負責顯示和操作、Python 伺服器決定遊戲結果、資料庫保存帳號與戰績。**

## 整體架構

```mermaid
flowchart TD
    Player[玩家：點擊招募、移動、建造] --> Browser[index.html：畫面與操作]
    Browser -->|WebSocket：遊戲指令| Rooms[protocol.py：連線與房間]
    Rooms --> Game[game.py：檢查規則、更新對局]
    Game --> World[world.py：地圖、數值、尋路、視野]
    Game --> Snapshot[snapshots.py：整理該玩家能看到的資料]
    Snapshot -->|WebSocket：最新狀態| Browser
    Browser -->|HTTP API：登入、好友、戰績| Accounts[accounts.py：帳號功能]
    Accounts --> DB[database.py：資料庫連線與交易]
    Rooms -->|對局結束後儲存戰績| Accounts
    DB --> Postgres[(PostgreSQL / MySQL)]
    Main[main.py：啟動並組合服務] --> Rooms
    Main --> Accounts
```

圖中有兩條路：遊戲指令需要持續雙向傳輸，走 **WebSocket**；登入、查戰績等一次請求一次回覆的操作，走 **HTTP API**。兩條路都由同一個 Python 服務處理。

## 每個檔案只先記一個用途

| 檔案 | 用一句話理解 | 什麼時候看它 |
| --- | --- | --- |
| `index.html` | 玩家看到的畫面與滑鼠操作 | 改按鈕、介面、繪圖、操作方式 |
| `python_backend/__main__.py` | 接收啟動選項，啟動 Uvicorn 網頁伺服器 | 改連接埠或本機啟動方式 |
| `python_backend/main.py` | 組合 HTTP、WebSocket、背景工作 | 查整個後端從哪裡開始 |
| `python_backend/protocol.py` | 管連線、房間、重連與訊息 | 改配對、房間、斷線行為 |
| `python_backend/game.py` | 決定遊戲中能不能做、做了會怎樣 | 改建造、生產、傷害、採集、AI |
| `python_backend/world.py` | 提供地圖、兵種數值、尋路和視野 | 改地圖大小、初始資源、兵種速度 |
| `python_backend/snapshots.py` | 只整理該玩家應該知道的畫面資料 | 改迷霧或同步欄位 |
| `python_backend/accounts.py` | 處理帳號、個人資料、好友與戰績 | 改登入規則、好友操作、戰績統計 |
| `python_backend/database.py` | 開啟資料庫連線，執行 SQL 與交易 | 查資料庫設定、儲存失敗 |
| `python_backend/identity.py` | 共用名稱與頭像檢查 | 改頭像格式、訪客名稱處理 |
| `python_backend/settings.py` | 集中伺服器的等待與逾時時間 | 改倒數、重連等待、房間清理時間 |
| `sql/` | 定義資料表長什麼樣 | 新增需要永久保存的欄位 |
| `tests/` | 用可重複執行的例子檢查功能 | 確認修改沒有破壞原功能 |

Python 是語言；FastAPI 幫我們接收 HTTP 和 WebSocket；Uvicorn 負責把服務開在連接埠上。遊戲規則是我們在 `game.py` 寫的，不是框架自動提供的。

## 用「在兵營招募劍士」走一次

1. 玩家在 `index.html` 點招募，前端送出 `type: command`，內容包含 `action: train`、`unit: sword` 和兵營座標。
2. `protocol.py` 的 `Rooms.read()` 收到訊息，確認這個連線仍是該玩家的座位，且對局可以進行。倒數中或對手斷線時不接受遊戲指令。
3. `game.py` 的 `command()` 確認建築屬於玩家，再呼叫 `train()`。
4. `train()` 檢查兵營已完成、佇列未滿、資源足夠，通過才扣款並加入生產佇列。玩家不能只改網頁數字就免費招募。
5. `Rooms.run()` 持續推進對局，`tick()` 呼叫 `tick_buildings()` 減少訓練剩餘時間；完成時 `spawn()` 尋找出口產生士兵。
6. `snapshots.py` 的 `serialize()` 整理玩家的資源、士兵和生產佇列，伺服器傳回前端，網頁更新畫面。

**招募不需要每次寫資料庫。** 對局中的資源與士兵放在伺服器記憶體；結束後才把勝敗交給 `accounts.py` 的 `record_match()` 保存。

## 「資料」放在哪裡？

| 資料 | 存放位置 | 服務重啟後 |
| --- | --- | --- |
| 士兵位置、資源、建築、房間 | Python 程序記憶體 | 消失 |
| 帳號、密碼雜湊、好友、個人資料、已保存戰績 | PostgreSQL / MySQL | 保留 |
| 圖片 | `assets/` | 隨部署版本保留 |
| 畫法偏好 | `design/ART_DIRECTION.md` | 專案文件，不是遊戲資料庫 |

## 建議閱讀順序

先讀 `main.py`，知道入口；再找 `protocol.py` 的 `read()`，看訊息如何進來；接著讀 `game.py` 的 `command()`、`train()` 和 `tick()`。最後看 `snapshots.py` 的 `serialize()`，理解資料怎麼回到畫面。帳號功能可另外沿著 `accounts_api()` → `database.py` 看，不需要一次讀完全部程式。

## 這次已改善的地方

- 畫面資料整理與名稱／頭像檢查獨立出來，帳號模組不用再依賴整個房間模組。
- 使用同一個 `can_play()` 判斷遊戲計算和指令是否可以執行，修正斷線暫停時仍能下指令的問題。
- 每個房間分開處理錯誤，某一場出錯不會讓所有房間停止更新。錯誤對局不自動算輸贏。
- 等待過久、重連逾時、結束後的房間會清理，並釋放連線上的座位資料，讓玩家可以重新建立房間。
- 健康檢查會檢查背景工作是否仍在執行，避免背景工作已停止卻仍回報正常。

## 下一階段可改什麼

1. **前端檔案整理**：目前 `index.html` 同時包含樣式、畫圖、連線與操作。可先拆成有明確名稱的 CSS 和 JavaScript 檔，保持同一套畫面與操作。
2. **帳號模組整理**：好友、戰績、個人資訊仍在 `accounts.py`；功能繼續增加時，再按功能拆分。
3. **待存戰績可靠性**：目前重試佇列在記憶體；要抵抗突然重啟，需設計永久保存機制並驗證資料庫。
4. **真正的多人擴充**：目前一個程序管所有對局；要增加多個伺服器，需先設計房間分配和重連路由，不能單純增加 worker。

這些是後續項目，未宣稱已實作。正式資料庫驗證、GitHub 發布與 Render 切換仍依使用者指示擱置。

本次驗證：18 項 Python 測試通過，1 項 MySQL 實機測試因未設定獨立測試連線而跳過；舊版 Node.js 15 項回歸測試通過。沒有進行正式資料庫驗證或發布。
