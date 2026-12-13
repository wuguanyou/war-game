# 群島聯防本部介面改版

使用者本輪授權把六人最新版接入遊戲，並重新設計人物呈現及背景。人物沿用 `../roster-final-2026-12-11-v3/roster.json` 指定版本，沒有回退 01 暖粉髮或 04 舊騎龍形象，也沒有把新背景、透明整理稿或技能數值自動記成使用者已逐項認可。

## 已接入遊戲

- `../../assets/commanders/`：六位透明 PNG，原檔雜湊與 v3 交付一致。
- `../../assets/scenes/harbor-dawn-v1.png`：登入晨光港灣，右側留給標誌與開始按鈕。
- `../../assets/scenes/headquarters-day-v1.png`：大廳臨海作戰室，前景保留將軍立繪區。與登入使用不同圖片。
- 編隊頁：六人選單、大幅完整立繪、周圍支援／主動技能與解鎖價格。
- 個人頭像新增六位角色；戰場使用具肖像的將軍地圖標記、生命、休整／冷卻及瞄準圈。
- 登入、大廳、編隊、個人設定、好友、對戰配對與結算採靛藍／象牙白／黃銅介面，保留原有功能入口。

兩張新背景使用 **內建 ImageGen** 生成；六人總覽只作畫法與配色參考，不把人物畫入背景。完整提示詞在 `prompts/harbor-dawn-v1.txt` 及 `prompts/headquarters-day-v1.txt`。

ImageGen 原輸出：

- 港灣：`C:/Users/Owner/.codex/generated_images/01a1d7b4-8704-7bc2-81f6-0bc49fcb6ea5/exec-d5ce85b7-8b59-44b7-8b2c-6730d3ab3c56.png`
- 作戰室：`C:/Users/Owner/.codex/generated_images/01a1d7b4-8704-7bc2-81f6-0bc49fcb6ea5/exec-a7af7b0a-5696-4542-a833-2316076a9497.png`

背景已逐張檢視並保存到專案，原版本與來源圖留存。這是本輪實作結果，仍可依使用者回饋調整。真實瀏覽器截圖、手機排版點測與正式站部署的完成狀態以本輪驗證報告為準，不以 DOM 測試冒充視覺驗收。
