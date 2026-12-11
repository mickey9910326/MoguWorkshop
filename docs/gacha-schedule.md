# 新一期轉蛋：自動更新

瑪奇台服每週四維修時上新轉蛋（期間通常是週四 07:00 起 4 週）。流程：

1. **Claude 雲端排程**（週四）：掃新的官方機率頁 → 檢查 → 開 PR。不碰部署權限。
2. **你**：看 PR，合併。
3. **GitHub Actions**（`.github/workflows/gacha-deploy.yml`）：合併到 main 後跑測試、部署、
   只重算受影響的上廣分組（`tools/drops-resub.mjs --since-ref`）。
4. **Claude 雲端排程**（同一個排程的下一輪）：用網站 API 看「未分組」有沒有對不上的品名，需要就開 alias PR。

## 工具

| 指令 | 做什麼 |
|---|---|
| `node tools/gacha-scan.mjs` | 從已知最大 EventADID 往下 20、往上 60 掃，列出還沒收錄的轉蛋頁、銷售頁（`sale`）與檢查結果（JSON） |
| `node tools/gacha-fetch.mjs <id>` | 抓一頁、檢查、寫 JSON 並重建 `src/drops/gacha-data.js`；沒過檢查就不寫入（`--force` 可強制）。銷售頁取自機率頁內文的 `mabinogi-gama-event.beanfun.com` 連結（頁尾選單那個共用連結不算），存成 `sale` |
| `node tools/gacha-fetch.mjs --rebuild` | 改過 `manual.json` 後重建 `gacha-data.js` |
| `node tools/drops-resub.mjs --since-ref <commit>` | 只重算該 commit 之後轉蛋表變動影響到的上廣；沒影響就不輸出 |

檢查項目見 `tools/gacha-check.mjs`：機率合計 100% ± 0.05、S/A/B/C 都有、S 級 20～100 項且合計 3%～10%、
品名無重複無殘留標記、週四 07:00 開始與結束、期間 14～56 天、跟已收錄的不重複。
`tests/fixtures/gacha-*.html` 是官方頁原檔，測試要求解析結果跟已提交的 JSON 一字不差。

## 一次性設定（使用者做）

**GitHub repo secrets**（Settings → Secrets and variables → Actions）：
- `CLOUDFLARE_API_TOKEN`：權限 Account → Workers Scripts:Edit、D1:Edit；Zone（elden-mogu.com）→ Workers Routes:Edit。
- `CLOUDFLARE_ACCOUNT_ID`。

**Claude 雲端環境**（排程用的 environment）：
- Network access 設 Limited，Allowed domains 加 `mabinogi-event.beanfun.com`、`mabinogi.elden-mogu.com`。
- 不放任何 Cloudflare 金鑰。

**建立排程**：在 Claude Code 輸入 `/schedule`，repo 選這個，時間：

```
CRON_TZ=Asia/Taipei 7 11,13,15 * * 4
```

提示詞貼下面整段。

## 排程提示詞

````
你在 MoguWorkshop repo（魔古工坊網站）裡，任務是把瑪奇台服新一期轉蛋的官方機率表加進網站，並檢查已上線的轉蛋有沒有對不上的品名。規則見 docs/gacha-schedule.md。
用繁體中文寫 PR 與 issue。UI 與文件用詞是「上廣」，不要寫「公告」。

一、找新的一期
1. npm ci，然後 node tools/gacha-scan.mjs，讀它輸出的 JSON。
2. found 是空的：跳到「二」。
3. 對 found 裡每一頁：
   - problems 是空的：node tools/gacha-fetch.mjs <id>。
   - problems 不是空的，或 gacha-fetch 失敗：不要用 --force，不要改檢查門檻，也不要改解析器硬湊過關。
     先看同名分支或 issue 是否已存在（gh api repos/{owner}/{repo}/issues?state=open），沒有才開 issue，
     標題「官方轉蛋頁 <id> 沒通過檢查」，內容附網址、每條問題、你看到頁面上實際的寫法。
     如果你判斷是官方頁格式改了，可以另開分支修 tools/gacha-fetch.mjs 並把新頁存成 tests/fixtures/gacha-<id>.html 加測試，
     開成另一個 PR，說明改了什麼、為什麼；不要跟資料 PR 混在一起。
4. 有寫入的話：npm test 必須全過。不過就不要開 PR，改開 issue 附失敗輸出。
5. 推到分支 claude/gacha-<id>（多頁就用最小的 id），用 REST 開 PR（gh pr 指令不能用）：
   gh api repos/{owner}/{repo}/pulls -f title='轉蛋：<箱子名稱>（<id>）' -f head=claude/gacha-<id> -f base=main -f body=...
   已經有同一分支的 PR 就不要重開。PR 內容：
   - 箱子名稱、官方頁網址、官方銷售頁網址（scan 的 sale；是 null 就寫「官方頁沒連到銷售頁」）、期間（台灣時間）
   - 各等級項數、機率合計、S 級合計
   - S 級品項完整清單（品名＋機率）
   - 跟上一期 S 級比：新增、沒了的品名
   - 一行提醒：合併後 GitHub Actions 會自動部署並重算分組

二、對照已上線的轉蛋（每次都做）
1. 讀 https://mabinogi.elden-mogu.com/api/drops/stats?kind=%E8%BD%89%E8%9B%8B&sub=%E6%9C%AA%E5%88%86%E7%B5%84&range=7d
   （近 7 天「未分組」的轉蛋上廣，名字已遮罩，只看品名與次數）。
2. 對每個品名，跟 public/_shared/drops/gacha/*.json 進行中那幾期的品名比對。
   只有在你很確定是同一件物品、只差寫法（例：上廣「特別版X」官方寫「特別X」、「墮落」對「墜落」）時，
   才在 public/_shared/drops/gacha/manual.json 的 aliases 加 "上廣寫法": "官方寫法"。
   不確定的不要加，列在 PR 或 issue 裡讓人判斷。
3. 有加 alias：node tools/gacha-fetch.mjs --rebuild，npm test 全過，推到 claude/gacha-alias-<日期>，用上面的方式開 PR，
   列出每個 alias、對到哪一期、近 7 天幾次。
4. 有不確定、或真的不在任何官方表上的品名，而且次數 ≥ 3：開（或更新已開的）issue「未分組品名待確認」。

不要做的事：
- 不要直接推 main，不要合併任何 PR，不要部署，不要動 wrangler.jsonc、migrations、.github/。
- 不要往 mabinogi.elden-mogu.com 送任何寫入請求（POST）。
- 什麼都沒找到、也沒有要對照的，就不要開任何 PR 或 issue，最後回報「本週無變動」。
````
