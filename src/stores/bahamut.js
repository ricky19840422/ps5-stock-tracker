import * as cheerio from 'cheerio';
import { fetchText, parsePrice, sleep } from './http.js';

const BAHAMUT_BASE = 'https://buy.gamer.com.tw';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完/i,
  /缺貨/i,
  /補貨中/i,
  /預購已滿/i,
  /預購結束/i,
  /已結束/i,
  /無法購買/i,
  /無庫存/i,
];

const IN_STOCK_PATTERNS = [/立即購買/i, /加入購物車/i, /我要預購/i, /立即預購/i];

function extractBahamutId(url) {
  const m = String(url).match(/sn=(\d+)/i);
  return m ? m[1] : url;
}

async function searchBahamutKeyword(keyword, minConsolePrice) {
  const encoded = encodeURIComponent(keyword);
  const urls = [
    `${BAHAMUT_BASE}/search.php?kw=${encoded}`,
    `${BAHAMUT_BASE}/search.php?k=${encoded}`,
  ];

  for (const url of urls) {
    try {
      const html = await fetchText(url, {
        headers: { Referer: `${BAHAMUT_BASE}/` },
      });
      const $ = cheerio.load(html);
      const items = [];

      $('a[href*="atmItem.php?sn="]').each((_, el) => {
        const $a = $(el);
        const href = $a.attr('href') || '';
        const fullUrl = href.startsWith('http')
          ? href
          : `${BAHAMUT_BASE}/${href.replace(/^\//, '')}`;
        const sn = extractBahamutId(fullUrl);

        // 向上找所屬商品卡片容器
        const $card = $a.closest('li, .ES-lbox2A, .search-item, .item, tr, div');
        const cardText = $card.text().replace(/\s+/g, ' ').trim();
        const title =
          $a.attr('title')?.trim() ||
          $card.find('.ES-lbox2C, .title, h3, h4, p').first().text().trim() ||
          $a.text().trim();
        const price = parsePrice(
          $card.find('.ES-lbox2D, .price, [class*="price"]').first().text() ||
            cardText
        );
        const img = $card.find('img').first().attr('src') || '';
        const isSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(cardText));

        if (sn && title && title.length >= 4 && price >= minConsolePrice) {
          items.push({
            store: 'bahamut',
            id: sn,
            title,
            price,
            url: fullUrl,
            imageUrl: img.startsWith('http') ? img : '',
            inStock: !isSoldOut,
            needsVerify: !isSoldOut,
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

async function verifyBahamutItem(url, fallbackTitle = '') {
  const html = await fetchText(url, {
    headers: { Referer: `${BAHAMUT_BASE}/` },
  });
  const $ = cheerio.load(html);

  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1, .ES-pbox2A').first().text().trim() ||
    fallbackTitle;
  const price = parsePrice(
    $('meta[property="product:price:amount"]').attr('content') ||
      $('.ES-pbox2B, .price, [class*="price"]').first().text()
  );
  const imageUrl = $('meta[property="og:image"]').attr('content') || '';
  const buyArea = $(
    '.ES-pbox2C, .buy-btn, .btn, button, a[href*="cart"], [class*="buy"]'
  ).text();

  const hasSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(buyArea));
  const hasBuy = IN_STOCK_PATTERNS.some((p) => p.test(buyArea));

  return {
    store: 'bahamut',
    id: extractBahamutId(url),
    title: title.replace(/\s*[-|｜]\s*巴哈姆特.*$/i, '').trim(),
    price,
    url,
    imageUrl,
    inStock: hasBuy && !hasSoldOut,
  };
}

export async function scrapeBahamut(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    try {
      const items = await searchBahamutKeyword(kw, minConsolePrice);
      for (const item of items) {
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[bahamut] 巴哈商城偵測到防護阻擋 (HTTP ${err.status})，本輪略過。`);
        return [];
      }
      console.warn(`[bahamut] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(450);
  }

  for (const entry of storeConfig.watchUrls || []) {
    const url = typeof entry === 'string' ? entry : entry.url;
    const name = typeof entry === 'string' ? '' : entry.name;
    if (!url) continue;
    try {
      const item = await verifyBahamutItem(url, name);
      if (item.price > 0) {
        candidates.set(item.id, { ...item, forceConsole: true, needsVerify: false });
      }
    } catch (err) {
      console.warn(`[bahamut] 讀取指定商品失敗：${err.message}`);
    }
    await sleep(400);
  }

  const results = [];
  let verified = 0;
  for (const item of candidates.values()) {
    if (item.needsVerify && item.price <= 36000 && verified < 6) {
      verified += 1;
      try {
        const detail = await verifyBahamutItem(item.url, item.title);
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
      await sleep(400);
    } else {
      results.push(item);
    }
  }

  return results;
}
