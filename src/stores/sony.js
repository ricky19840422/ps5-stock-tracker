import * as cheerio from 'cheerio';
import { fetchText, parsePrice, sleep } from './http.js';

const SONY_BASE = 'https://store.sony.com.tw';

const SOLD_OUT_PATTERNS = [
  /缺貨中/i,
  /暫無庫存/i,
  /已售完/i,
  /售完/i,
  /貨到通知/i,
  /補貨中/i,
  /目前無法購買/i,
  /停止販售/i,
  /out\s*of\s*stock/i,
  /sold\s*out/i,
];

const IN_STOCK_PATTERNS = [/加入購物車/i, /立即購買/i, /立即結帳/i, /add\s*to\s*cart/i];

function extractSonyProductId(url) {
  const m = String(url).match(/\/product\/([^/?#]+)/i);
  return m ? m[1] : url;
}

function parseJsonLdProduct($) {
  let result = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const raw = $(el).html();
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const nodes = Array.isArray(parsed)
        ? parsed
        : parsed['@graph']
        ? parsed['@graph']
        : [parsed];
      for (const node of nodes) {
        if (node?.['@type'] === 'Product') {
          const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
          const availability = String(offer?.availability || '');
          result = {
            title: node.name || '',
            price: parsePrice(offer?.price),
            imageUrl: Array.isArray(node.image) ? node.image[0] : node.image || '',
            hasSchemaStock: availability.length > 0,
            schemaInStock:
              /InStock/i.test(availability) && !/OutOfStock/i.test(availability),
          };
        }
      }
    } catch {
      // 忽略格式異常的 JSON-LD
    }
  });
  return result;
}

async function fetchSonyProductPage(url, fallbackName = '') {
  const html = await fetchText(url, {
    headers: { Referer: `${SONY_BASE}/` },
  });

  const $ = cheerio.load(html);
  const ld = parseJsonLdProduct($);

  const title =
    ld?.title ||
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    fallbackName;

  const priceCandidates = [
    ld?.price,
    parsePrice($('meta[property="product:price:amount"]').attr('content')),
    parsePrice($('.price, .product-price, [class*="price"]').first().text()),
  ].filter((p) => p > 0);

  const price = priceCandidates[0] || 0;
  const imageUrl =
    ld?.imageUrl || $('meta[property="og:image"]').attr('content') || '';

  // 判斷庫存狀態：優先採用 Schema.org availability，再比對購買按鈕與缺貨文字
  const actionAreaText = $(
    'button, .btn, .add-to-cart, .product-action, [class*="cart"], [class*="stock"]'
  ).text();

  let inStock = false;
  if (ld?.hasSchemaStock) {
    inStock = ld.schemaInStock;
  } else {
    const hasSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(actionAreaText));
    const hasBuy = IN_STOCK_PATTERNS.some((p) => p.test(actionAreaText));
    inStock = hasBuy && !hasSoldOut;
  }

  return {
    store: 'sony',
    id: extractSonyProductId(url),
    title: title.replace(/\s*[-|｜]\s*Sony\s*Store.*$/i, '').trim() || fallbackName,
    price,
    url,
    imageUrl: imageUrl.startsWith('http')
      ? imageUrl
      : imageUrl
      ? `${SONY_BASE}${imageUrl}`
      : '',
    inStock,
    forceConsole: true,
  };
}

async function discoverSonyLinksFromPage(pageUrl) {
  const urls = new Set();

  try {
    const html = await fetchText(pageUrl, {
      timeoutMs: 10000,
      headers: { Referer: `${SONY_BASE}/` },
    });
    const $ = cheerio.load(html);
    $('a[href*="/product/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().trim();
      if (/CFI-(70|20|21)|PS5|PlayStation/i.test(`${href} ${text}`)) {
        const full = href.startsWith('http') ? href : `${SONY_BASE}${href}`;
        urls.add(full.split('?')[0]);
      }
    });
  } catch {
    // 分類頁若不存在或暫時異常則靜默略過，不影響直連商品頁
  }

  return [...urls].slice(0, 12);
}

/**
 * 掃描 Sony Store 台灣官網
 */
export async function scrapeSony(storeConfig) {
  const urlQueue = new Map();

  // 1. 優先監控設定檔中的官方直營商品頁（最即時、不受搜尋快取延遲影響）
  for (const entry of storeConfig.watchUrls || []) {
    const url = typeof entry === 'string' ? entry : entry.url;
    const name = typeof entry === 'string' ? '' : entry.name;
    if (url) {
      urlQueue.set(url, { name, forceConsole: true });
    }
  }

  // 2. 掃描 Sony Store PlayStation 分類頁自動探索新上架型號或官方同捆組
  for (const catUrl of storeConfig.categoryUrls || []) {
    const discovered = await discoverSonyLinksFromPage(catUrl);
    for (const url of discovered) {
      if (!urlQueue.has(url)) {
        urlQueue.set(url, { name: '', forceConsole: false });
      }
    }
    await sleep(300);
  }

  // 3. 若有設定關鍵字，補充探索
  for (const kw of storeConfig.keywords || []) {
    const discovered = await discoverSonyLinksFromPage(
      `${SONY_BASE}/search?q=${encodeURIComponent(kw)}`
    );
    for (const url of discovered) {
      if (!urlQueue.has(url)) {
        urlQueue.set(url, { name: '', forceConsole: false });
      }
    }
    await sleep(300);
  }

  const results = [];
  for (const [url, meta] of urlQueue.entries()) {
    try {
      const item = await fetchSonyProductPage(url, meta.name);
      item.forceConsole = meta.forceConsole;
      if (item.price > 0) {
        results.push(item);
      }
    } catch (err) {
      if (err.status !== 404) {
        console.warn(`[sony] 讀取商品頁 ${url} 失敗：${err.message}`);
      }
    }
    await sleep(350);
  }

  return results;
}
