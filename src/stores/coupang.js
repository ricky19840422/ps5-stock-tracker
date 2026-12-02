import * as cheerio from 'cheerio';
import { fetchText, parsePrice, sleep } from './http.js';

const COUPANG_BASE = 'https://www.tw.coupang.com';

const SOLD_OUT_PATTERNS = [
  /暫時缺貨/i,
  /已售完/i,
  /售完/i,
  /缺貨/i,
  /品切/i,
  /sold[\s-]?out/i,
  /out[\s-]?of[\s-]?stock/i,
];

function extractCoupangId(url) {
  const m = String(url).match(/\/products\/(\d+)/);
  return m ? m[1] : url;
}

async function searchCoupangKeyword(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const url = `${COUPANG_BASE}/np/search?q=${encoded}&channel=user`;

  const html = await fetchText(url, {
    headers: {
      Referer: `${COUPANG_BASE}/`,
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'same-origin',
    },
  });

  const $ = cheerio.load(html);
  const items = [];

  $('li.search-product, [data-product-id]').each((_, el) => {
    const $el = $(el);
    const id =
      $el.attr('data-product-id') ||
      extractCoupangId($el.find('a').first().attr('href') || '');
    const title = $el.find('.name, [class*="name"]').first().text().trim();
    const priceText = $el
      .find('.price-value, strong[class*="price"]')
      .first()
      .text()
      .trim();
    const href = $el.find('a').first().attr('href') || '';
    const img =
      $el.find('img').first().attr('data-img-src') ||
      $el.find('img').first().attr('src') ||
      '';

    const price = parsePrice(priceText);
    const fullText = $el.text();
    const isSoldOut =
      $el.find('.out-of-stock, [class*="soldout"]').length > 0 ||
      SOLD_OUT_PATTERNS.some((p) => p.test(fullText));

    if (id && title && price >= minConsolePrice) {
      items.push({
        store: 'coupang',
        id: String(id),
        title,
        price,
        url: href.startsWith('http') ? href : `${COUPANG_BASE}${href}`,
        imageUrl: img.startsWith('http') ? img : img ? `https:${img}` : '',
        inStock: !isSoldOut,
      });
    }
  });

  return items;
}

async function fetchCoupangProduct(url, fallbackName = '') {
  const html = await fetchText(url, {
    headers: { Referer: `${COUPANG_BASE}/` },
  });

  const $ = cheerio.load(html);
  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1, h2.prod-buy-header__title').first().text().trim() ||
    fallbackName;
  const priceText =
    $('meta[property="product:price:amount"]').attr('content') ||
    $('.total-price strong, [class*="price-value"]').first().text() ||
    '';
  const price = parsePrice(priceText);
  const imageUrl = $('meta[property="og:image"]').attr('content') || '';

  const buyText = $(
    '.prod-buy-btn, .prod-cart-btn, .oos-label, button'
  ).text();
  const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(buyText));

  return {
    store: 'coupang',
    id: extractCoupangId(url),
    title,
    price,
    url,
    imageUrl,
    inStock: price > 0 && !isSoldOut,
    forceConsole: true,
  };
}

/**
 * 掃描 Coupang 酷澎台灣
 * 注意：Coupang 的邊緣防護偶爾會對雲端機房 IP 回傳 403，本模組會安全略過而不中斷其他電商掃描
 */
export async function scrapeCoupang(storeConfig, minConsolePrice = 13000) {
  const results = new Map();

  for (const kw of storeConfig.keywords || []) {
    try {
      const items = await searchCoupangKeyword(kw, minConsolePrice);
      for (const item of items) {
        if (!results.has(item.id)) {
          results.set(item.id, item);
        }
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(
          `[coupang] 偵測到酷澎防護阻擋（雲端 IP 常見限制，HTTP ${err.status || 'blocked'}），本輪安全略過酷澎，其餘電商正常執行。`
        );
        return [];
      }
      console.warn(`[coupang] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(600);
  }

  for (const entry of storeConfig.watchUrls || []) {
    const url = typeof entry === 'string' ? entry : entry.url;
    const name = typeof entry === 'string' ? '' : entry.name;
    if (!url) continue;

    try {
      const item = await fetchCoupangProduct(url, name);
      results.set(item.id, item);
    } catch (err) {
      if (err.blocked) {
        console.warn(
          `[coupang] 指定商品頁遭到網站防護阻擋，本輪安全略過。`
        );
        break;
      }
      console.warn(`[coupang] 讀取指定商品 ${url} 失敗：${err.message}`);
    }
    await sleep(500);
  }

  return [...results.values()];
}
