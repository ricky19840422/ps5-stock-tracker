import * as cheerio from 'cheerio';
import { fetchText, parsePrice, sleep } from './http.js';

const ELIFE_BASE = 'https://ec.elifemall.com.tw';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完/i,
  /補貨中/i,
  /缺貨/i,
  /貨到通知/i,
  /暫無庫存/i,
];

function extractElifeId(url) {
  const m =
    String(url).match(/\/product\/([A-Za-z0-9_-]+)/i) ||
    String(url).match(/id=([A-Za-z0-9_-]+)/i);
  return m ? m[1] : url;
}

async function searchElifeKeyword(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const endpoints = [
    `${ELIFE_BASE}/search?q=${encoded}`,
    `${ELIFE_BASE}/products?keyword=${encoded}`,
  ];

  for (const url of endpoints) {
    try {
      const html = await fetchText(url, {
        headers: { Referer: `${ELIFE_BASE}/` },
      });
      const $ = cheerio.load(html);
      const items = [];
      const seen = new Set();

      // 嘗試從 JSON-LD / __NEXT_DATA__ 解析
      $('script#__NEXT_DATA__, script[type="application/ld+json"]').each((_, el) => {
        try {
          const data = JSON.parse($(el).html() || '');
          const walk = (node) => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) {
              for (const x of node) walk(x);
              return;
            }
            const title = node.name || node.title || node.productName || '';
            const price = parsePrice(
              node.price ?? node.salePrice ?? node.offers?.price
            );
            const link = node.url || node.href || '';
            if (
              typeof title === 'string' &&
              title.length >= 6 &&
              price >= minConsolePrice &&
              link
            ) {
              const fullUrl = link.startsWith('http')
                ? link
                : `${ELIFE_BASE}${link.startsWith('/') ? '' : '/'}${link}`;
              const id = String(node.id || extractElifeId(fullUrl));
              if (!seen.has(id)) {
                seen.add(id);
                const soldOut =
                  node.isSoldOut === true ||
                  node.stock === 0 ||
                  /OutOfStock/i.test(String(node.offers?.availability || '')) ||
                  SOLD_OUT_PATTERNS.some((p) => p.test(title));
                items.push({
                  store: 'elifemall',
                  id,
                  title: title.trim(),
                  price,
                  url: fullUrl,
                  imageUrl:
                    typeof node.image === 'string' && node.image.startsWith('http')
                      ? node.image
                      : '',
                  inStock: !soldOut,
                });
              }
            }
            for (const v of Object.values(node)) {
              if (v && typeof v === 'object') walk(v);
            }
          };
          walk(data);
        } catch {
          // 忽略
        }
      });

      if (items.length > 0) return items;

      // HTML DOM 備援
      $('a[href*="/product/"]').each((_, el) => {
        const $a = $(el);
        const href = $a.attr('href') || '';
        const fullUrl = href.startsWith('http') ? href : `${ELIFE_BASE}${href}`;
        const id = extractElifeId(fullUrl);
        if (seen.has(id)) return;
        const $card = $a.closest('li, [class*="product"], [class*="card"], div');
        const title =
          $a.attr('title')?.trim() ||
          $card.find('h3, h4, [class*="name"], [class*="title"]').first().text().trim() ||
          $a.text().trim();
        const price = parsePrice(
          $card.find('[class*="price"]').first().text() || $card.text()
        );
        const img = $card.find('img').first().attr('src') || '';
        const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test($card.text()));

        if (id && title && title.length >= 6 && price >= minConsolePrice) {
          seen.add(id);
          items.push({
            store: 'elifemall',
            id,
            title,
            price,
            url: fullUrl,
            imageUrl: img.startsWith('http') ? img : '',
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

export async function scrapeElifemall(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    try {
      const items = await searchElifeKeyword(kw, minConsolePrice);
      for (const item of items) {
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[elifemall] 全國電子偵測到防護阻擋 (HTTP ${err.status})，本輪略過。`);
        return [];
      }
      console.warn(`[elifemall] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(500);
  }

  return [...candidates.values()];
}
