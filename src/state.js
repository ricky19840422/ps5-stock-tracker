import fs from 'node:fs';
import path from 'node:path';

const STALE_DAYS = 30;

/**
 * 讀取先前的通知去重紀錄（保護 LINE 每月 200 則免費推播額度）
 */
export function loadState(statePath) {
  try {
    if (!fs.existsSync(statePath)) {
      return { items: {}, custom: {}, lastRunAt: null };
    }
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {},
      custom: parsed.custom && typeof parsed.custom === 'object' ? parsed.custom : {},
      lastRunAt: parsed.lastRunAt || null,
    };
  } catch (err) {
    console.warn(`[state] 無法讀取狀態檔，將重新初始化：${err.message}`);
    return { items: {}, custom: {}, lastRunAt: null };
  }
}

export function saveState(statePath, state) {
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
}

export function makeItemKey(store, id) {
  return `${store}:${id}`;
}

/**
 * 決定哪些符合條件的商品需要「本次立即推播」，並更新狀態
 *
 * 推播條件（滿足任一即推播）：
 * 1. 首次發現該商品有貨
 * 2. 先前缺貨，現在重新補貨（inStock: false -> true）
 * 3. 價格比上次通知更便宜至少 priceDropRetriggerTwd 元
 * 4. 持續有貨且距離上次通知已超過 cooldownHours 小時
 */
export function filterAndRecordNotifications(
  state,
  qualifiedProducts,
  allSeenProducts,
  notificationConfig,
  nowMs = Date.now()
) {
  const cooldownMs = (notificationConfig.cooldownHours ?? 6) * 60 * 60 * 1000;
  const priceDropThreshold = notificationConfig.priceDropRetriggerTwd ?? 300;
  const nextItems = { ...(state.items || {}) };

  const qualifiedKeys = new Set();
  const toNotify = [];

  for (const item of qualifiedProducts) {
    const key = makeItemKey(item.store, item.id);
    qualifiedKeys.add(key);

    const prev = nextItems[key];
    let notifyReason = null;

    if (!prev) {
      notifyReason = '新上架 / 首次偵測有貨';
    } else if (!prev.inStock) {
      notifyReason = '補貨上架！';
    } else if (
      typeof prev.lastNotifiedPrice === 'number' &&
      prev.lastNotifiedPrice - item.price >= priceDropThreshold
    ) {
      notifyReason = `降價 NT$${(prev.lastNotifiedPrice - item.price).toLocaleString()}`;
    } else if (
      !prev.lastNotifiedAt ||
      nowMs - prev.lastNotifiedAt >= cooldownMs
    ) {
      notifyReason = '持續有貨提醒';
    }

    if (notifyReason) {
      toNotify.push({ ...item, notifyReason });
      nextItems[key] = {
        store: item.store,
        id: item.id,
        title: item.title,
        inStock: true,
        lastPrice: item.price,
        lastNotifiedPrice: item.price,
        lastNotifiedAt: nowMs,
        lastSeenAt: nowMs,
      };
    } else {
      nextItems[key] = {
        ...prev,
        title: item.title,
        inStock: true,
        lastPrice: item.price,
        lastSeenAt: nowMs,
      };
    }
  }

  // 將本輪有看到但已缺貨（或未出現在合格有貨名單）的舊商品標記為缺貨，以便下次補貨能立刻通知
  const seenStoreNames = new Set(allSeenProducts.map((p) => p.store));
  for (const [key, record] of Object.entries(nextItems)) {
    if (qualifiedKeys.has(key)) continue;
    // 只針對本輪確實有成功掃描到的電商更新為缺貨，避免單一電商暫時逾時導致全部重推
    if (seenStoreNames.has(record.store)) {
      record.inStock = false;
    }
  }

  // 清理超過 30 天未出現的舊紀錄
  const staleCutoff = nowMs - STALE_DAYS * 24 * 60 * 60 * 1000;
  for (const [key, record] of Object.entries(nextItems)) {
    if ((record.lastSeenAt || 0) < staleCutoff) {
      delete nextItems[key];
    }
  }

  return {
    toNotify,
    nextState: {
      items: nextItems,
      lastRunAt: new Date(nowMs).toISOString(),
    },
  };
}
