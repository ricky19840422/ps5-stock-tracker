import * as cheerio from 'cheerio';
import { fetchText, parsePrice, sleep } from './http.js';

const TK3C_BASE = 'https://www.tk3c.com';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完/i,
  /補貨中/i,
  /缺貨/i,
  /貨到通知/i,
  /暫無庫存/i,
];

function extractTk3cId(url) {
  const m = String(url).match(/pid=(\d+)/i) || String(url).match(/\/pt\.aspx\?pid=(\d+)/i);
  return m ? m[1] : url;
}

async function searchTk3cKeyword(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const endpoints = [
    `${TK3C_BASE}/search_result.aspx?q=${encoded}`,
    `${TK3C_BASE}/search?keyword=${encoded}`,
  ];

  for (const url of endpoints) {
    try {
      const html = await fetchText(url, {
        headers: { Referer: `${TK3C_BASE}/` },
      });
      const $ = cheerio.load(html);
      const items = [];

      $('a[href*="pt.aspx?pid="], a[href*="/product/"]').each((_, el) => {
        const $a = $(el);
        const href = $a.attr('href') || '';
        const fullUrl = href.startsWith('http')
          ? href
          : `${TK3C_BASE}/${href.replace(/^\//, '')}`;
        const id = extractTk3cId(fullUrl);
        const $card = $a.closest('li, .pro_box, .product-item, .item, div');
        const title =
          $a.attr('title')?.trim() ||
          $card.find('.pro_name, .name, h3, h4').first().text().trim() ||
          $a.text().trim();
        const price = parsePrice(
          $card.find('.price, .pro_price, [class*="price"]').first().text() ||
            $card.text()
        );
        const img = $card.find('img').first().attr('src') || '';
        const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test($card.text()));

        if (id && title && title.length >= 6 && price >= minConsolePrice) {
          items.push({
            store: 'tk3c',
            id,
            title,
            price,
            url: fullUrl,
            imageUrl: img.startsWith('http')
              ? img
              : img
              ? `${TK3C_BASE}/${img.replace(/^\//, '')}`
              : '',
            inStock: !isSoldOut,
          });
        }
      });

      if (items.length > 0) return items;
    } catch (err) {
      if (err.blocked) throw err;
    }
  }

  return [];
}

export async function scrapeTk3c(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    try {
      const items = await searchTk3cKeyword(kw, minConsolePrice);
      for (const item of items) {
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[tk3c] 燦坤偵測到防護阻擋 (HTTP ${err.status})，本輪略過。`);
        return [];
      }
      console.warn(`[tk3c] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(500);
  }

  return [...candidates.values()];
}
