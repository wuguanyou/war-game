# Python 遷移（開發中）
基準：main e60f6b1e5c99d32e986d99d8c8940d52ce547493。
保留既有 HTML、素材、Node 服務與 Render 設定，避免未完成版本上線。

## 本次
移植兵種／建築數值、Mulberry32 地圖生成、初始配置、BFS 尋路與視野。FastAPI 預覽只提供靜態頁面及診斷 API，尚不能對戰。
```sh
python -m pip install -r requirements-python.txt
python -m pytest tests/test_python_world.py
python -m uvicorn python_backend.main:app --port 8080
```
## 後續驗收
1. 與 JS 地圖 fixture 比對、指令及 Tick（採集、施工、招募、戰鬥、AI）。
2. WebSocket 房間、重連、迷霧序列化與原前端相容性。
3. 帳號 API、scrypt/session 相容、PostgreSQL/MySQL、交易與好友。
4. 雙瀏覽器、AI、教學、資料庫整合與壓測通過後才切換 Render。
不修改正式資料庫、不合併 main。測試檔已撰寫，需執行後才能聲稱通過。
