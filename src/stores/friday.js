import * as cheerio from 'cheerio';
import { fetchJson, fetchText, parsePrice, sleep } from './http.js';

const FRIDAY_BASE = 'https://shopping.friday.tw';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完/i,
  /補貨中/i,
  /缺貨/i,
  /貨到通知/i,
  /暫無庫存/i,
];

/**
 * 方案 A：friDay 購物公開搜尋 API（mapis / ecapi）
 */
async function searchFridayApi(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const endpoints = [
    `https://mservice-event.shopping.friday.tw/api/search?keyword=${encoded}&page=1&size=30`,
    `https://ec-m.shopping.friday.tw/api/search?q=${encoded}&page=1`,
  ];

  for (const url of endpoints) {
    try {
      const data = await fetchJson(url, {
        timeoutMs: 6000,
        headers: { Referer: `${FRIDAY_BASE}/` },
      });
      const list =
        data?.payload?.products ||
        data?.result?.products ||
        data?.products ||
        data?.data ||
        [];
      if (Array.isArray(list) && list.length > 0) {
        return list
          .map((p) => {
            const id = String(p.pid || p.productId || p.id || '');
            const title = p.name || p.title || '';
            const price = parsePrice(p.price ?? p.memberPrice ?? p.salePrice);
            const img = p.image_url || p.imageUrl || p.img || '';
            const soldOut =
              p.soldout === true ||
              p.isSoldOut === true ||
              p.qty === 0 ||
              SOLD_OUT_PATTERNS.some((pat) => pat.test(title));
            return {
              store: 'friday',
              id,
              title: String(title).trim(),
              price,
              url: id ? `${FRIDAY_BASE}/product?pid=${id}` : '',
              imageUrl: img.startsWith('http') ? img : '',
              inStock: !soldOut,
            };
          })
          .filter((item) => item.id && item.title && item.price >= minConsolePrice);
      }
    } catch (err) {
      if (err.blocked) throw err;
    }
  }
  return [];
}

/**
 * 方案 B：friDay 購物網頁解析備援
 */
async function searchFridayHtml(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const url = `${FRIDAY_BASE}/ec/v2/search?q=${encoded}`;
  const html = await fetchText(url, {
    timeoutMs: 8000,
    headers: { Referer: `${FRIDAY_BASE}/` },
  });

  const $ = cheerio.load(html);
  const items = [];
  $('a[href*="pid="]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href') || '';
    const fullUrl = href.startsWith('http') ? href : `${FRIDAY_BASE}${href}`;
    const pid = fullUrl.match(/pid=(\d+)/)?.[1];
    const $card = $a.closest('li, [class*="product"], div');
    const title =
      $a.attr('title')?.trim() ||
      $card.find('[class*="name"], [class*="title"], h3').first().text().trim() ||
      $a.text().trim();
    const price = parsePrice(
      $card.find('[class*="price"]').first().text() || $card.text()
    );
    const img = $card.find('img').first().attr('src') || '';
    const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test($card.text()));

    if (pid && title && title.length >= 6 && price >= minConsolePrice) {
      items.push({
        store: 'friday',
        id: pid,
        title,
        price,
        url: `${FRIDAY_BASE}/product?pid=${pid}`,
        imageUrl: img.startsWith('http') ? img : '',
        inStock: !isSoldOut,
      });
    }
  });
  return items;
}

export async function scrapeFriday(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    try {
      let items = await searchFridayApi(kw, minConsolePrice);
      if (items.length === 0) {
        items = await searchFridayHtml(kw, minConsolePrice);
      }
      for (const item of items) {
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[friday] friDay 購物偵測到防護阻擋 (HTTP ${err.status})，本輪略過。`);
        return [];
      }
      console.warn(`[friday] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(500);
  }

  return [...candidates.values()];
}
