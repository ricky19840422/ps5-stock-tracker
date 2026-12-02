import * as cheerio from 'cheerio';
import { fetchJson, fetchText, parsePrice, sleep } from './http.js';

const ETMALL_BASE = 'https://www.etmall.com.tw';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完/i,
  /補貨中/i,
  /缺貨/i,
  /貨到通知/i,
  /已搶購一空/i,
];

function extractEtmallId(url) {
  const m = String(url).match(/\/i\/(\d+)/);
  return m ? m[1] : url;
}

/**
 * 方案 A：東森購物搜尋 JSON 介面
 */
async function searchEtmallApi(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const url = `${ETMALL_BASE}/Search/Get?keyword=${encoded}&page=0&pageSize=30&sortType=0`;
  const data = await fetchJson(url, {
    headers: {
      Referer: `${ETMALL_BASE}/Search?keyword=${encoded}`,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });

  const list =
    data?.SearchProductResult?.products ||
    data?.products ||
    data?.data?.products ||
    [];

  return list
    .map((p) => {
      const id = String(p.id || p.goodId || p.productId || '');
      const title = p.title || p.name || p.goodName || '';
      const price = parsePrice(p.finalPrice ?? p.price ?? p.salePrice);
      const img = p.imageUrl || p.imgUrl || '';
      const pageLink = p.pageLink || (id ? `/i/${id}` : '');
      const soldOut =
        p.isSoldOut === true ||
        p.isOutOfStock === true ||
        p.canBuy === false ||
        SOLD_OUT_PATTERNS.some((pat) => pat.test(title));

      return {
        store: 'etmall',
        id,
        title: String(title).trim(),
        price,
        url: pageLink.startsWith('http')
          ? pageLink
          : `${ETMALL_BASE}${pageLink.startsWith('/') ? '' : '/'}${pageLink}`,
        imageUrl: img.startsWith('http') ? img : img ? `https:${img}` : '',
        inStock: !soldOut,
      };
    })
    .filter((item) => item.id && item.title && item.price >= minConsolePrice);
}

/**
 * 方案 B：東森購物 HTML 搜尋備援
 */
async function searchEtmallHtml(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const url = `${ETMALL_BASE}/Search?keyword=${encoded}`;
  const html = await fetchText(url, {
    headers: { Referer: `${ETMALL_BASE}/` },
  });

  const $ = cheerio.load(html);
  const items = [];

  $('a[href*="/i/"]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href') || '';
    const fullUrl = href.startsWith('http') ? href : `${ETMALL_BASE}${href}`;
    const id = extractEtmallId(fullUrl);
    const $card = $a.closest('li, .n-card, [class*="product"], div');
    const title =
      $a.attr('title')?.trim() ||
      $card.find('.n-name, [class*="name"], [class*="title"]').first().text().trim() ||
      $a.text().trim();
    const price = parsePrice(
      $card.find('.n-price, [class*="price"]').first().text() || $card.text()
    );
    const img = $card.find('img').first().attr('src') || '';
    const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test($card.text()));

    if (id && title && title.length >= 6 && price >= minConsolePrice) {
      items.push({
        store: 'etmall',
        id,
        title,
        price,
        url: fullUrl,
        imageUrl: img.startsWith('http') ? img : img ? `https:${img}` : '',
        inStock: !isSoldOut,
      });
    }
  });

  return items;
}

export async function scrapeEtmall(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    let items = [];
    try {
      items = await searchEtmallApi(kw, minConsolePrice);
    } catch (apiErr) {
      if (apiErr.blocked) {
        console.warn(`[etmall] 東森購物偵測到防護阻擋 (HTTP ${apiErr.status})，本輪略過。`);
        return [];
      }
      try {
        items = await searchEtmallHtml(kw, minConsolePrice);
      } catch (htmlErr) {
        if (htmlErr.blocked) {
          console.warn(`[etmall] 東森購物網頁遭到阻擋 (HTTP ${htmlErr.status})，本輪略過。`);
          return [];
        }
        console.warn(`[etmall] 搜尋「${kw}」失敗：${htmlErr.message}`);
      }
    }

    for (const item of items) {
      if (!candidates.has(item.id)) candidates.set(item.id, item);
    }
    await sleep(500);
  }

  return [...candidates.values()];
}
