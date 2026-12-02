import * as cheerio from 'cheerio';
import { fetchText, parsePrice, sleep } from './http.js';

const YAHOO_BASE = 'https://tw.buy.yahoo.com';

const SOLD_OUT_PATTERNS = [
  /補貨中/i,
  /已售完/i,
  /售完/i,
  /貨到通知/i,
  /暫無庫存/i,
  /已搶購一空/i,
  /out\s*of\s*stock/i,
];

/**
 * 從 Yahoo 購物中心頁面內嵌的 JSON（isoredux-data / __NEXT_DATA__ / JSON-LD）遞迴擷取商品陣列
 */
function extractYahooProductsFromEmbeddedJson(html, minConsolePrice) {
  const found = [];
  const seen = new Set();

  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    // Yahoo 購物中心常見商品物件欄位
    const title =
      node.ec_title || node.title || node.name || node.productName || '';
    const priceRaw =
      node.ec_price ?? node.price ?? node.salePrice ?? node.offers?.price;
    const urlRaw =
      node.ec_item_url || node.url || node.productUrl || node.link || '';
    const idRaw =
      node.ec_productid || node.ec_gdid || node.id || node.productId || '';

    const price = parsePrice(priceRaw);
    if (
      typeof title === 'string' &&
      title.length >= 6 &&
      price >= minConsolePrice &&
      typeof urlRaw === 'string' &&
      (urlRaw.includes('yahoo.com') || urlRaw.startsWith('/gdsale/'))
    ) {
      const fullUrl = urlRaw.startsWith('http')
        ? urlRaw
        : `${YAHOO_BASE}${urlRaw}`;
      const id = String(
        idRaw || fullUrl.match(/gdid=(\d+)/)?.[1] || fullUrl
      );

      if (!seen.has(id)) {
        seen.add(id);
        const img =
          node.ec_image || node.imageUrl || node.image || node.imgUrl || '';
        const soldOutFlag =
          node.isSoldOut === true ||
          node.ec_soldout === true ||
          node.inStock === false ||
          node.stock === 0 ||
          SOLD_OUT_PATTERNS.some((p) => p.test(title));

        found.push({
          store: 'yahoo',
          id,
          title: title.trim(),
          price,
          url: fullUrl,
          imageUrl:
            typeof img === 'string' && img.startsWith('http') ? img : '',
          inStock: !soldOutFlag,
        });
      }
    }

    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') walk(val);
    }
  };

  const $ = cheerio.load(html);
  $('script').each((_, el) => {
    const id = $(el).attr('id') || '';
    const type = $(el).attr('type') || '';
    const raw = $(el).html() || '';
    if (!raw || raw.length < 20) return;

    if (
      id === '__NEXT_DATA__' ||
      id === 'isoredux-data' ||
      type === 'application/ld+json'
    ) {
      try {
        walk(JSON.parse(raw));
      } catch {
        // 忽略非標準 JSON
      }
      return;
    }

    // 偵測 window.__INITIAL_STATE__ 或內嵌 JSON 物件
    const match = raw.match(
      /(?:__INITIAL_STATE__|__PRELOADED_STATE__|isoreduxData)\s*=\s*(\{[\s\S]*?\});?\s*$/m
    );
    if (match) {
      try {
        walk(JSON.parse(match[1]));
      } catch {
        // 忽略
      }
    }
  });

  return found;
}

async function searchYahooKeyword(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const url = `${YAHOO_BASE}/search/product?p=${encoded}`;

  const html = await fetchText(url, {
    headers: { Referer: `${YAHOO_BASE}/` },
  });

  // 1. 優先解析內嵌 JSON 狀態
  const fromJson = extractYahooProductsFromEmbeddedJson(html, minConsolePrice);
  if (fromJson.length > 0) {
    return fromJson;
  }

  // 2. HTML DOM 備援解析
  const $ = cheerio.load(html);
  const items = [];
  $('a[href*="/gdsale/"]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href') || '';
    const fullUrl = href.startsWith('http') ? href : `${YAHOO_BASE}${href}`;
    const cardText = $a.text().trim();
    const title =
      $a.find('[class*="title"], h3, h4, span').first().text().trim() ||
      $a.attr('title') ||
      cardText;
    const price = parsePrice(
      $a.find('[class*="price"]').first().text() || cardText
    );
    const gdid = fullUrl.match(/gdid=(\d+)/)?.[1] || fullUrl;
    const img = $a.find('img').first().attr('src') || '';
    const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(cardText));

    if (title && price >= minConsolePrice) {
      items.push({
        store: 'yahoo',
        id: gdid,
        title,
        price,
        url: fullUrl,
        imageUrl: img.startsWith('http') ? img : '',
        inStock: !isSoldOut,
      });
    }
  });

  return items;
}

async function fetchYahooWatchUrl(url, fallbackName = '') {
  const html = await fetchText(url, {
    headers: { Referer: `${YAHOO_BASE}/` },
  });
  const $ = cheerio.load(html);
  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    fallbackName;
  const price = parsePrice(
    $('meta[property="product:price:amount"]').attr('content') ||
      $('[class*="price"]').first().text()
  );
  const imageUrl = $('meta[property="og:image"]').attr('content') || '';
  const actionText = $('button, [class*="buy"], [class*="cart"]').text();
  const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(actionText));

  return {
    store: 'yahoo',
    id: url.match(/gdid=(\d+)/)?.[1] || url,
    title: title.replace(/\s*\|\s*Yahoo.*$/i, '').trim(),
    price,
    url,
    imageUrl,
    inStock: price > 0 && !isSoldOut,
    forceConsole: true,
  };
}

export async function scrapeYahoo(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    try {
      const items = await searchYahooKeyword(kw, minConsolePrice);
      for (const item of items) {
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[yahoo] 偵測到網站防護阻擋 (HTTP ${err.status})，本輪略過。`);
        return [];
      }
      console.warn(`[yahoo] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(500);
  }

  for (const entry of storeConfig.watchUrls || []) {
    const url = typeof entry === 'string' ? entry : entry.url;
    const name = typeof entry === 'string' ? '' : entry.name;
    if (!url) continue;
    try {
      const item = await fetchYahooWatchUrl(url, name);
      if (item.price > 0) candidates.set(item.id, item);
    } catch (err) {
      console.warn(`[yahoo] 讀取指定商品失敗：${err.message}`);
    }
    await sleep(400);
  }

  return [...candidates.values()];
}
