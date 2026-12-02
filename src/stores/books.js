import * as cheerio from 'cheerio';
import { fetchText, parsePrice, sleep } from './http.js';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完補貨中/i,
  /補貨中/i,
  /貨到通知/i,
  /暫無庫存/i,
  /已絕版/i,
  /無法購買/i,
];

const IN_STOCK_PATTERNS = [/放入購物車/i, /直接購買/i, /立即結帳/i, /庫存>/i];

function extractBooksId(url) {
  const m = String(url).match(/\/products\/([A-Za-z0-9]+)/);
  return m ? m[1] : url;
}

function normalizeBooksUrl(href) {
  if (!href) return '';
  let url = href.startsWith('//')
    ? `https:${href}`
    : href.startsWith('http')
    ? href
    : `https://www.books.com.tw${href}`;
  // 博客來搜尋頁常透過 redirect 連至 products/<ID>
  const m = url.match(/item=([A-Za-z0-9]+)/) || url.match(/\/products\/([A-Za-z0-9]+)/);
  if (m) {
    return `https://www.books.com.tw/products/${m[1]}`;
  }
  return url;
}

async function searchBooksKeyword(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const url = `https://search.books.com.tw/search/query/key/${encoded}/cat/all`;

  const html = await fetchText(url, {
    headers: { Referer: 'https://www.books.com.tw/' },
  });

  const $ = cheerio.load(html);
  const items = [];

  $('.table-searchbox .table-td, .searchbook .item, tbody.item, div[id^="prod-itemlist"] .table-td').each(
    (_, el) => {
      const $el = $(el);
      const $link = $el.find('h4 a, h3 a, a[title]').first();
      const title = ($link.attr('title') || $link.text() || '').trim();
      const href = $link.attr('href') || '';
      const fullUrl = normalizeBooksUrl(href);
      const priceText =
        $el.find('.price strong b, .price b, .price').last().text() || $el.text();
      const price = parsePrice(priceText);
      const img =
        $el.find('img').first().attr('data-src') ||
        $el.find('img').first().attr('src') ||
        '';
      const cardText = $el.text();
      const looksSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(cardText));

      if (title && fullUrl && price >= minConsolePrice) {
        items.push({
          store: 'books',
          id: extractBooksId(fullUrl),
          title,
          price,
          url: fullUrl,
          imageUrl: img.startsWith('http') ? img : '',
          inStock: !looksSoldOut,
          needsVerify: !looksSoldOut,
        });
      }
    }
  );

  return items;
}

async function verifyBooksProduct(url, fallbackTitle = '') {
  const html = await fetchText(url, {
    headers: { Referer: 'https://search.books.com.tw/' },
  });
  const $ = cheerio.load(html);

  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    fallbackTitle;
  const price = parsePrice(
    $('meta[property="product:price:amount"]').attr('content') ||
      $('.price01 strong b, .price strong b').first().text()
  );
  const imageUrl = $('meta[property="og:image"]').attr('content') || '';
  const buyArea = $('.cnt_prod002, .btn_type01, .prod_cont_b, .mod_b').text();

  const hasSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(buyArea));
  const hasBuy = IN_STOCK_PATTERNS.some((p) => p.test(buyArea));

  return {
    store: 'books',
    id: extractBooksId(url),
    title: title.replace(/\s*[-|｜]\s*博客來.*$/i, '').trim(),
    price,
    url,
    imageUrl,
    inStock: hasBuy && !hasSoldOut,
  };
}

export async function scrapeBooks(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    try {
      const items = await searchBooksKeyword(kw, minConsolePrice);
      for (const item of items) {
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[books] 博客來偵測到防護阻擋 (HTTP ${err.status})，本輪略過。`);
        return [];
      }
      console.warn(`[books] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(500);
  }

  for (const entry of storeConfig.watchUrls || []) {
    const url = typeof entry === 'string' ? entry : entry.url;
    const name = typeof entry === 'string' ? '' : entry.name;
    if (!url) continue;
    try {
      const item = await verifyBooksProduct(url, name);
      if (item.price > 0) {
        candidates.set(item.id, { ...item, forceConsole: true, needsVerify: false });
      }
    } catch (err) {
      console.warn(`[books] 讀取指定商品失敗：${err.message}`);
    }
    await sleep(450);
  }

  // 對價格合理的前 6 筆候選商品驗證單頁真實庫存
  const results = [];
  let verified = 0;
  for (const item of candidates.values()) {
    if (item.needsVerify && item.price <= 36000 && verified < 6) {
      verified += 1;
      try {
        const detail = await verifyBooksProduct(item.url, item.title);
        results.push({
          ...item,
          title: detail.title || item.title,
          price: detail.price || item.price,
          imageUrl: detail.imageUrl || item.imageUrl,
          inStock: detail.inStock,
        });
      } catch {
        results.push(item);
      }
      await sleep(450);
    } else {
      results.push(item);
    }
  }

  return results;
}
