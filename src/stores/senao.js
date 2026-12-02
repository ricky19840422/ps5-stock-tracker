import * as cheerio from 'cheerio';
import { fetchJson, fetchText, parsePrice, sleep } from './http.js';

const SENAO_BASE = 'https://online.senao.com.tw';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完/i,
  /補貨中/i,
  /缺貨/i,
  /貨到通知/i,
  /暫無庫存/i,
  /out\s*of\s*stock/i,
];

function extractSenaoId(url) {
  const m = String(url).match(/\/mart\/(\d+)/i);
  return m ? m[1] : url;
}

/**
 * 嘗試解析神腦線上商品列表頁（支援 Next.js / JSON-LD 與 HTML DOM）
 */
function parseSenaoHtml(html, minConsolePrice) {
  const $ = cheerio.load(html);
  const items = [];
  const seen = new Set();

  // 1. 嘗試解析內嵌 JSON (__NEXT_DATA__ / JSON-LD)
  $('script#__NEXT_DATA__, script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).html() || '');
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const x of node) walk(x);
          return;
        }
        const title = node.martName || node.productName || node.name || '';
        const price = parsePrice(
          node.finalPrice ?? node.salePrice ?? node.price ?? node.offers?.price
        );
        const martId = node.martId || node.id || '';
        if (
          typeof title === 'string' &&
          title.length >= 6 &&
          price >= minConsolePrice &&
          martId
        ) {
          const id = String(martId);
          if (!seen.has(id)) {
            seen.add(id);
            const url = node.url || `${SENAO_BASE}/mart/${id}`;
            const img = node.imageUrl || node.imgUrl || node.image || '';
            const soldOut =
              node.isSoldOut === true ||
              node.stock === 0 ||
              node.inStock === false ||
              /OutOfStock/i.test(String(node.offers?.availability || '')) ||
              SOLD_OUT_PATTERNS.some((p) => p.test(title));
            items.push({
              store: 'senao',
              id,
              title: title.trim(),
              price,
              url: url.startsWith('http') ? url : `${SENAO_BASE}${url}`,
              imageUrl: typeof img === 'string' && img.startsWith('http') ? img : '',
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

  // 2. HTML DOM 備援
  $('a[href*="/mart/"]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href') || '';
    const fullUrl = href.startsWith('http') ? href : `${SENAO_BASE}${href}`;
    const id = extractSenaoId(fullUrl);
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
        store: 'senao',
        id,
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

export async function scrapeSenao(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  // 1. 優先掃描神腦 PS5 主機專區與指定網址
  const urlsToScan = [
    ...(storeConfig.categoryUrls || ['https://online.senao.com.tw/category/153123']),
    ...(storeConfig.watchUrls || []).map((u) => (typeof u === 'string' ? u : u.url)),
  ].filter(Boolean);

  for (const url of urlsToScan) {
    try {
      const html = await fetchText(url, {
        headers: { Referer: `${SENAO_BASE}/` },
      });
      const items = parseSenaoHtml(html, minConsolePrice);
      for (const item of items) {
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[senao] 神腦生活偵測到防護阻擋 (HTTP ${err.status})，本輪略過。`);
        return [];
      }
      console.warn(`[senao] 讀取 ${url} 失敗：${err.message}`);
    }
    await sleep(450);
  }

  // 2. 關鍵字搜尋補充
  for (const kw of storeConfig.keywords || []) {
    try {
      const encoded = encodeURIComponent(kw);
      // 嘗試神腦搜尋 API 或搜尋頁
      try {
        const apiData = await fetchJson(
          `${SENAO_BASE}/api/search?keyword=${encoded}`,
          { headers: { Referer: `${SENAO_BASE}/` } }
        );
        const list = apiData?.data?.list || apiData?.list || [];
        for (const g of list) {
          const id = String(g.martId || g.id || '');
          const price = parsePrice(g.price || g.salePrice);
          if (id && price >= minConsolePrice && !candidates.has(id)) {
            candidates.set(id, {
              store: 'senao',
              id,
              title: g.martName || g.name || '',
              price,
              url: `${SENAO_BASE}/mart/${id}`,
              imageUrl: g.imageUrl || '',
              inStock: g.stock !== 0 && !g.isSoldOut,
            });
          }
        }
      } catch {
        const html = await fetchText(`${SENAO_BASE}/search?keyword=${encoded}`, {
          headers: { Referer: `${SENAO_BASE}/` },
        });
        for (const item of parseSenaoHtml(html, minConsolePrice)) {
          if (!candidates.has(item.id)) candidates.set(item.id, item);
        }
      }
    } catch (err) {
      if (err.blocked) {
        console.warn(`[senao] 神腦搜尋遭到阻擋 (HTTP ${err.status})，本輪略過。`);
        break;
      }
      console.warn(`[senao] 搜尋「${kw}」失敗：${err.message}`);
    }
    await sleep(450);
  }

  return [...candidates.values()];
}
