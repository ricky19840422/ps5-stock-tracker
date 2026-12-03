import { loadConfig } from './config.js';
import { evaluateProduct } from './filter.js';
import {
  filterAndRecordNotifications,
  loadState,
  saveState,
} from './state.js';
import {
  notifyStockFound,
  sendTestNotification,
} from './notifier/line.js';
import { scanCustomWatcher } from './customWatchers.js';
import { sleep } from './stores/http.js';
import { scrapePchome } from './stores/pchome.js';
import { scrapeMomo } from './stores/momo.js';
import { scrapeSony } from './stores/sony.js';
import { scrapeCoupang } from './stores/coupang.js';
import { scrapeYahoo } from './stores/yahoo.js';
import { scrapeBooks } from './stores/books.js';
import { scrapeBahamut } from './stores/bahamut.js';
import { scrapeEtmall } from './stores/etmall.js';
import { scrapeTk3c } from './stores/tk3c.js';
import { scrapeSenao } from './stores/senao.js';
import { scrapeFriday } from './stores/friday.js';
import { scrapeElifemall } from './stores/elifemall.js';

const SCRAPERS = {
  pchome: scrapePchome,
  momo: scrapeMomo,
  sony: scrapeSony,
  coupang: scrapeCoupang,
  yahoo: scrapeYahoo,
  books: scrapeBooks,
  bahamut: scrapeBahamut,
  etmall: scrapeEtmall,
  tk3c: scrapeTk3c,
  senao: scrapeSenao,
  friday: scrapeFriday,
  elifemall: scrapeElifemall,
};

function formatTaipeiTime(date = new Date()) {
  return date.toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour12: false,
  });
}

function resolveRecipientIds(envNames = []) {
  const list = Array.isArray(envNames) ? envNames : envNames ? [envNames] : [];
  return [
    ...new Set(
      list
        .map((name) => (process.env[name] || '').trim())
        .filter(Boolean)
    ),
  ];
}

async function runSingleScan(config, currentState, roundNumber) {
  const { dryRun, lineToken, lineUserId, statePath } = config.runtime;
  const roundStart = Date.now();

  console.log(
    `\n--- [第 ${roundNumber} 輪巡邏 | ${formatTaipeiTime()} 台灣時間] ---`
  );

  // 1. 同步並發掃描：12 家 PS5 電商 + 所有自訂商品追蹤（如 The Row）同時起跑！
  const minConsolePrice = config.pricing.minConsolePrice ?? 13000;
  const enabledEntries = Object.entries(config.stores || {}).filter(
    ([name, cfg]) => cfg?.enabled && SCRAPERS[name]
  );

  const scanJobs = enabledEntries.map(async ([storeName, storeCfg]) => {
    const start = Date.now();
    try {
      const items = await SCRAPERS[storeName](storeCfg, minConsolePrice);
      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      console.log(
        `[${storeName}] 掃描完成：取得 ${items.length} 筆候選商品（耗時 ${elapsed}s）`
      );
      return items;
    } catch (err) {
      console.error(`[${storeName}] 掃描異常：${err.message}`);
      return [];
    }
  });

  const enabledCustomWatchers = (config.customWatchers || []).filter(
    (w) => w?.enabled
  );
  const customJobs = enabledCustomWatchers.map(async (watcher) => {
    const start = Date.now();
    try {
      const scanned = await scanCustomWatcher(watcher);
      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      return { watcher, scanned, elapsed, error: null };
    } catch (err) {
      return { watcher, scanned: [], elapsed: '0.0', error: err };
    }
  });

  const [settledStores, settledCustom] = await Promise.all([
    Promise.all(scanJobs),
    Promise.all(customJobs),
  ]);
  const allProducts = settledStores.flat();

  // 2. 透過防溢價 & 合理原價同捆組引擎進行過濾
  const qualified = [];
  const rejectedSamples = [];

  for (const prod of allProducts) {
    const verdict = evaluateProduct(prod, config.pricing);
    if (verdict.qualified) {
      qualified.push({
        ...prod,
        modelKey: verdict.modelKey,
        modelLabel: verdict.modelLabel,
        isBundle: verdict.isBundle,
        addons: verdict.addons,
        badge: verdict.badge,
        verdictReason: verdict.reason,
      });
    } else if (prod.inStock && prod.price >= minConsolePrice) {
      rejectedSamples.push({
        store: prod.store,
        title: prod.title,
        price: prod.price,
        reason: verdict.reason,
      });
    }
  }

  // 依價格由低到高排序，最划算的排在 LINE 卡片最前面
  qualified.sort((a, b) => a.price - b.price);

  const roundElapsedSec = ((Date.now() - roundStart) / 1000).toFixed(1);
  console.log(
    `📊 第 ${roundNumber} 輪結果（耗時 ${roundElapsedSec}s）：共 ${allProducts.length} 筆候選 → ${qualified.length} 筆符合「有貨＋無溢價/合理同捆」`
  );

  for (const item of qualified) {
    console.log(
      `  🟢 [${item.store}] NT$${item.price.toLocaleString()} | ${item.modelLabel} | ${item.badge} | ${item.title}`
    );
    console.log(`     🔗 ${item.url}`);
  }

  if (dryRun && rejectedSamples.length > 0) {
    console.log(`\n🔍 以下為部分被過濾掉的有貨商品（供您微調上限參考）：`);
    for (const r of rejectedSamples.slice(0, 10)) {
      console.log(
        `  ⚪ [${r.store}] NT$${r.price.toLocaleString()} | ${r.reason} | ${r.title}`
      );
    }
  }

  // 3. 去重比對（避免重複推播耗盡 LINE 每月 200 則免費額度）
  const { toNotify, nextState } = filterAndRecordNotifications(
    currentState,
    qualified,
    allProducts,
    config.notification
  );

  console.log(
    `🔔 去重後本輪需推播筆數：${toNotify.length}（已通知過且冷卻中的商品會自動略過）`
  );

  // 4. 一發現無溢價現貨，當秒立刻推播 LINE（不等待後續巡邏）
  if (!dryRun && toNotify.length > 0) {
    const ps5Recipients = resolveRecipientIds(
      config.notification.ps5RecipientEnvs || ['LINE_USER_ID']
    );
    if (ps5Recipients.length === 0 && lineUserId) {
      ps5Recipients.push(lineUserId);
    }
    if (!lineToken || ps5Recipients.length === 0) {
      throw new Error(
        '發現無溢價現貨，但尚未設定 LINE_CHANNEL_ACCESS_TOKEN 或 LINE_USER_ID，無法推送！'
      );
    }

    await notifyStockFound({
      token: lineToken,
      userIds: ps5Recipients,
      items: toNotify,
      maxItems: config.notification.maxItemsPerPush ?? 10,
    });
    console.log(
      `✅ 已當秒透過 LINE 推播 ${Math.min(toNotify.length, config.notification.maxItemsPerPush ?? 10)} 筆無溢價有貨商品給 ${ps5Recipients.length} 位接收者！`
    );
  }

  // 5. 處理並發完成的自訂商品追蹤清單（支援單人或多人同步推播）
  const nextCustomStates = { ...(currentState.custom || {}) };
  for (const { watcher, scanned, elapsed, error } of settledCustom) {
    if (error) {
      console.warn(`[custom:${watcher.id}] 掃描異常：${error.message}`);
      continue;
    }
    const recipientIds = resolveRecipientIds(
      watcher.recipientEnvs || watcher.recipientEnv
    );
    const watcherQualified = scanned.filter((p) => p.qualified);
    console.log(
      `[custom:${watcher.id}] ${watcher.label}：掃描 ${scanned.length} 筆 → ${watcherQualified.length} 筆有貨（耗時 ${elapsed}s）`
    );
    for (const p of scanned) {
      console.log(
        `  ${p.inStock ? '🟢 有貨' : '⚪ 缺貨'} [${p.store}] ${p.currency || ''} ${p.price || ''} | ${p.title}`
      );
    }

    if (dryRun) continue;

    const prevWatcherState = nextCustomStates[watcher.id] || { items: {} };
    const { toNotify: customNotify, nextState: updatedWatcherState } =
      filterAndRecordNotifications(
        prevWatcherState,
        watcherQualified,
        scanned,
        config.notification
      );
    nextCustomStates[watcher.id] = updatedWatcherState;

    if (customNotify.length > 0) {
      if (!lineToken || recipientIds.length === 0) {
        console.warn(
          `⚠️ [${watcher.id}] 發現有貨，但尚未設定接收者 User ID，無法推播！`
        );
      } else {
        await notifyStockFound({
          token: lineToken,
          userIds: recipientIds,
          items: customNotify,
          maxItems: config.notification.maxItemsPerPush ?? 10,
        });
        console.log(
          `✅ 已推播 ${customNotify.length} 筆 [${watcher.label}] 給 ${recipientIds.length} 位接收者！`
        );
      }
    }
  }

  if (dryRun) {
    console.log('ℹ️ Dry-Run 模式結束：未發送 LINE 推播、未寫入狀態檔。');
    return { nextState: currentState, elapsedMs: Date.now() - roundStart };
  }

  const mergedNextState = {
    ...nextState,
    custom: nextCustomStates,
  };

  // 6. 每輪即時寫入最新狀態，確保中斷也不重複推播
  saveState(statePath, mergedNextState);

  return { nextState: mergedNextState, elapsedMs: Date.now() - roundStart };
}

async function main() {
  const config = loadConfig();
  const { dryRun, testNotify, singleRun, lineToken, lineUserId, statePath } =
    config.runtime;

  const polling = config.polling || {};
  const loopEnabled = Boolean(polling.enabled) && !dryRun && !singleRun;
  const intervalSec = Math.max(25, Number(polling.intervalSeconds || 45));
  const maxDurationSec = Math.max(60, Number(polling.maxDurationSeconds || 270));
  const jitterSec = Math.max(0, Number(polling.jitterSeconds || 5));

  console.log(`==================================================`);
  console.log(`🎮 PS5 / PS5 Pro 無溢價追蹤器啟動 (${formatTaipeiTime()} 台灣時間)`);
  console.log(
    `模式：${
      testNotify
        ? 'LINE 測試通知'
        : dryRun
        ? '演練模式 (Dry-Run，單輪不推播)'
        : loopEnabled
        ? `高頻連續巡邏模式（每 ${intervalSec} 秒一輪，單次最長 ${maxDurationSec} 秒）`
        : '單輪正式追蹤模式'
    }`
  );
  console.log(`==================================================`);

  // 手動測試 LINE 推播連線（同步送給所有已設定接收者）
  if (testNotify) {
    const allRecipients = resolveRecipientIds([
      ...(config.notification.ps5RecipientEnvs || ['LINE_USER_ID']),
      ...(config.customWatchers || []).flatMap(
        (w) => w.recipientEnvs || (w.recipientEnv ? [w.recipientEnv] : [])
      ),
    ]);
    await sendTestNotification({
      token: lineToken,
      userIds: allRecipients.length > 0 ? allRecipients : [lineUserId],
    });
    console.log(
      `✅ 已成功發送 LINE 測試訊息給 ${allRecipients.length || 1} 位接收者，請檢查手機！`
    );
    return;
  }

  let state = loadState(statePath);
  const jobStartMs = Date.now();
  let round = 1;

  while (true) {
    const { nextState, elapsedMs } = await runSingleScan(config, state, round);
    state = nextState;

    if (!loopEnabled) break;

    // 計算距離下一輪需要等待的秒數（保持約每 30 秒高頻巡邏一次 + 隨機微幅抖動）
    const randomJitter = Math.floor(Math.random() * (jitterSec + 1));
    const waitSec =
      Math.max(10, intervalSec - Math.round(elapsedMs / 1000)) + randomJitter;
    const totalElapsedSec = (Date.now() - jobStartMs) / 1000;

    // 預留約 20 秒給下一輪掃描與最後儲存 Cache，無縫銜接下一個 5 分鐘排程
    if (totalElapsedSec + waitSec + 20 > maxDurationSec) {
      console.log(
        `\n🏁 本次雲端巡邏已完成共 ${round} 輪（總耗時 ${totalElapsedSec.toFixed(0)}s），安全存檔交棒給下一個排程！`
      );
      break;
    }

    console.log(`⏳ 等待 ${waitSec} 秒後啟動第 ${round + 1} 輪巡邏...`);
    await sleep(waitSec * 1000);
    round += 1;
  }
}

main().catch((err) => {
  console.error('❌ 程式執行發生未預期錯誤：', err);
  process.exitCode = 1;
});
