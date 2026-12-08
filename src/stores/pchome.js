import { fetchJson, sleep } from './http.js';

const PCHOME_IMG_BASE = 'https://cs-a.ecimg.tw';

function extractPchomeId(url) {
  const m = String(url).match(/\/prod\/([A-Za-z0-9-]+)/);
  return m ? m[1] : null;
}

async function searchKeyword(keyword) {
  const encoded = encodeURIComponent(keyword);
  const endpoints = [
    `https://ecshweb.pchome.com.tw/search/v3.3/all/results?q=${encoded}&page=1&sort=sale/dc`,
    `https://ecshweb.pchome.com.tw/search/v4.3/all/results?q=${encoded}&page=1&sort=sale/dc`,
  ];

  for (const url of endpoints) {
    try {
      const data = await fetchJson(url, {
        headers: { Referer: 'https://24h.pchome.com.tw/' },
      });
      if (Array.isArray(data?.prods)) {
        return data.prods;
      }
    } catch {
      // 嘗試下一個 API 版本
    }
  }
  return [];
}

/**
 * 透過 PChome prodapi/button 批次確認即時庫存狀態（ForSale 才算真正可買）
 */
async function fetchButtonStatuses(ids) {
  const statusMap = new Map();
  const uniqueIds = [...new Set(ids)].filter(Boolean);

  for (let i = 0; i < uniqueIds.length; i += 20) {
    const batch = uniqueIds.slice(i, i + 20);
    const idParam = batch.join(',');
    const url = `https://ecapi.pchome.com.tw/ecshop/prodapi/v2/prod/button&id=${idParam}&fields=Id,Qty,ButtonType`;

    try {
      const data = await fetchJson(url, {
        headers: { Referer: 'https://24h.pchome.com.tw/' },
      });
      if (Array.isArray(data)) {
        for (const entry of data) {
          const rawId = entry.Id || entry.id;
          if (!rawId) continue;
          const baseId = String(rawId).replace(/-\d{3}$/, '');
          const buttonType = String(entry.ButtonType || '');
          const qty = entry.Qty !== undefined ? Number(entry.Qty) : 1;
          // 僅有 ButtonType === 'ForSale' 且 Qty > 0 才認定為可下單現貨
          const inStock = buttonType === 'ForSale' && (!Number.isFinite(qty) || qty > 0);
          const info = { inStock, buttonType, qty };
          statusMap.set(rawId, info);
          statusMap.set(baseId, info);
        }
      }
    } catch (err) {
      console.warn(`[pchome] 批次查詢庫存失敗：${err.message}`);
    }

    if (i + 20 < uniqueIds.length) {
      await sleep(300);
    }
  }

  return statusMap;
}

async function fetchDirectProduct(prodId, fallbackName) {
  const url = `https://ecapi.pchome.com.tw/ecshop/prodapi/v2/prod/${prodId}&fields=Id,Name,Price,Pic`;
  const data = await fetchJson(url, {
    headers: { Referer: `https://24h.pchome.com.tw/prod/${prodId}` },
  });

  // PChome v2 prod API 回傳格式常為 { "<Id>-000": { Name, Price: { P }, Pic: { B } } }
  const firstVal = data && typeof data === 'object' ? Object.values(data)[0] : null;
  if (!firstVal) return null;

  const price = Number(firstVal?.Price?.P ?? firstVal?.Price ?? 0);
  const picPath = firstVal?.Pic?.B || firstVal?.Pic?.S || '';
  return {
    id: prodId,
    title: firstVal.Name || fallbackName || prodId,
    price,
    imageUrl: picPath ? `${PCHOME_IMG_BASE}${picPath}` : '',
    url: `https://24h.pchome.com.tw/prod/${prodId}`,
    forceConsole: true,
  };
}

/**
 * 掃描 PChome 24h
 */
export async function scrapePchome(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  // 1. 關鍵字搜尋
  for (const kw of storeConfig.keywords || []) {
    try {
      const prods = await searchKeyword(kw);
      for (const p of prods) {
        const id = p.Id;
        const price = Number(p.price || 0);
        if (!id || price < minConsolePrice) continue;
        if (candidates.has(id)) continue;

        const pic = p.picB || p.picS || '';
        candidates.set(id, {
          store: 'pchome',
          id,
          title: p.name || '',
          price,
          url: `https://24h.pchome.com.tw/prod/${id}`,
          imageUrl: pic
            ? pic.startsWith('http')
              ? pic
              : `${PCHOME_IMG_BASE}${pic}`
            : '',
          inStock: false,
        });
      }
    } catch (err) {
      console.warn(`[pchome] 關鍵字「${kw}」搜尋失敗：${err.message}`);
    }
    await sleep(350);
  }

  // 2. 指定商品網址追蹤
  for (const entry of storeConfig.watchUrls || []) {
    const rawUrl = typeof entry === 'string' ? entry : entry.url;
    const fallbackName = typeof entry === 'string' ? '' : entry.name;
    const prodId = extractPchomeId(rawUrl);
    if (!prodId) continue;

    try {
      const prod = await fetchDirectProduct(prodId, fallbackName);
      if (prod) {
        candidates.set(prodId, { store: 'pchome', ...prod, inStock: false });
      }
    } catch (err) {
      console.warn(`[pchome] 讀取指定商品 ${prodId} 失敗：${err.message}`);
    }
    await sleep(300);
  }

  // 3. 批次查詢即時庫存按鈕狀態
  const ids = [...candidates.keys()];
  const buttonMap = await fetchButtonStatuses(ids);

  const results = [];
  for (const [id, item] of candidates.entries()) {
    const stockInfo = buttonMap.get(id);
    results.push({
      ...item,
      inStock: Boolean(stockInfo?.inStock),
      stockStatus: stockInfo?.buttonType || 'Unknown',
    });
  }

  return results;
}
