import fs from 'node:fs';
import * as cheerio from 'cheerio';
import { DESKTOP_HEADERS, fetchWithRetry, isBlockedResponse, sleep } from './stores/http.js';

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

function findChromeExecutable() {
  for (const p of CHROME_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const SOLD_OUT_RE = /\b(sold\s*out|out\s*of\s*stock|notify\s*me|waitlist|unavailable)\b|已售完|售完|缺貨|補貨中/i;
const IN_STOCK_RE = /\b(add\s*to\s*bag|add\s*to\s*cart|buy\s*now|in\s*stock)\b|加入購物車|立即購買/i;

/**
 * 從商品頁 HTML（Schema.org JSON-LD + meta + 按鈕文字）解析價格與真實庫存
 */
export function parseGenericProductHtml(html, watchItem) {
  const $ = cheerio.load(html);

  let ldTitle = '';
  let ldPrice = 0;
  let ldCurrency = '';
  let ldImage = '';
  let ldHasAvail = false;
  let ldInStock = false;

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
          ldTitle = ldTitle || node.name || '';
          const offers = Array.isArray(node.offers) ? node.offers : node.offers ? [node.offers] : [];
          for (const offer of offers) {
            if (!offer) continue;
            if (!ldPrice && offer.price !== undefined) {
              ldPrice = Number(String(offer.price).replace(/,/g, '')) || 0;
            }
            if (!ldCurrency && offer.priceCurrency) {
              ldCurrency = String(offer.priceCurrency);
            }
            const avail = String(offer.availability || '');
            if (avail) {
              ldHasAvail = true;
              if (/InStock/i.test(avail) && !/OutOfStock|SoldOut/i.test(avail)) {
                ldInStock = true;
              }
            }
          }
          if (!ldImage && node.image) {
            const firstImg = Array.isArray(node.image) ? node.image[0] : node.image;
            ldImage = typeof firstImg === 'string' ? firstImg : firstImg?.url || '';
          }
        }
      }
    } catch {
      // 忽略非標準 JSON-LD
    }
  });

  const title =
    watchItem.name ||
    ldTitle ||
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    watchItem.id;

  const metaPrice = Number(
    String(
      $('meta[property="product:price:amount"]').attr('content') ||
        $('meta[name="product:price:amount"]').attr('content') ||
        ''
    ).replace(/,/g, '')
  );
  const price = ldPrice || (Number.isFinite(metaPrice) ? metaPrice : 0);

  const currency =
    ldCurrency ||
    $('meta[property="product:price:currency"]').attr('content')?.trim() ||
    $('meta[name="product:price:currency"]').attr('content')?.trim() ||
    watchItem.currency ||
    'USD';

  const imageUrl =
    ldImage ||
    $('meta[property="og:image"]').attr('content')?.trim() ||
    $('meta[property="og:image:secure_url"]').attr('content')?.trim() ||
    '';

  let inStock = false;
  if (ldHasAvail) {
    inStock = ldInStock;
  } else {
    const enabledBtnText = $('button:not([disabled]), input[type="submit"]:not([disabled])').text();
    const allBtnText = $('button, [class*="add-to-bag"], [class*="sold-out"]').text();
    if (IN_STOCK_RE.test(enabledBtnText) && !SOLD_OUT_RE.test(enabledBtnText)) {
      inStock = true;
    } else if (SOLD_OUT_RE.test(allBtnText)) {
      inStock = false;
    }
  }

  return {
    store: watchItem.store || 'custom',
    id: watchItem.id || watchItem.url,
    title,
    price,
    currency,
    url: watchItem.url,
    imageUrl: imageUrl.startsWith('//') ? `https:${imageUrl}` : imageUrl,
    inStock,
    modelLabel: watchItem.variantLabel || '',
    badge: watchItem.badge || '✅ 官網現貨上架！',
  };
}

/**
 * 透過標準 HTTP fetch 嘗試讀取，若網站阻擋非瀏覽器 TLS（如 429/403）則交由 Playwright 系統 Chrome 讀取
 */
async function fetchHtmlWithOptionalBrowser(urlsNeedingBrowser) {
  const htmlMap = new Map();
  if (urlsNeedingBrowser.length === 0) return htmlMap;

  let playwrightCore;
  try {
    playwrightCore = await import('playwright-core');
  } catch (err) {
    console.warn(`[custom] 未安裝 playwright-core，無法啟動瀏覽器檢查：${err.message}`);
    return htmlMap;
  }

  const executablePath = findChromeExecutable();
  let browser = null;
  try {
    browser = await playwrightCore.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : { channel: 'chrome' }),
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const context = await browser.newContext({
      userAgent: DESKTOP_HEADERS['User-Agent'],
      locale: 'en-US',
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    for (const item of urlsNeedingBrowser) {
      try {
        const resp = await page.goto(item.url, {
          waitUntil: 'domcontentloaded',
          timeout: 25000,
        });
        const status = resp?.status() || 0;
        await page.waitForTimeout(2000);
        const html = await page.content();

        if (isBlockedResponse(status, html)) {
          console.warn(
            `[custom:${item.id}] 網站回傳驗證或阻擋 (HTTP ${status})，安全略過不繞過。`
          );
          continue;
        }
        htmlMap.set(item.url, html);
      } catch (err) {
        console.warn(`[custom:${item.id}] 瀏覽器讀取失敗：${err.message}`);
      }
      await sleep(800);
    }
  } catch (err) {
    console.warn(`[custom] 無法啟動系統 Chrome：${err.message}`);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  return htmlMap;
}

/**
 * 執行某位使用者的自訂商品網址清單監控
 */
export async function scanCustomWatcher(watcher) {
  const items = watcher.items || [];
  const results = [];
  const browserQueue = [];

  for (const item of items) {
    if (item.useBrowser) {
      browserQueue.push(item);
      continue;
    }

    try {
      const res = await fetchWithRetry(item.url, { timeoutMs: 12000 }, 0);
      const html = await res.text();
      if (!res.ok || isBlockedResponse(res.status, html)) {
        browserQueue.push(item);
        continue;
      }
      results.push(parseGenericProductHtml(html, item));
    } catch {
      browserQueue.push(item);
    }
    await sleep(350);
  }

  if (browserQueue.length > 0) {
    const htmlMap = await fetchHtmlWithOptionalBrowser(browserQueue);
    for (const item of browserQueue) {
      const html = htmlMap.get(item.url);
      if (html) {
        results.push(parseGenericProductHtml(html, item));
      }
    }
  }

  // 若有設定 maxPrice，過濾超過預算的商品
  return results.map((prod) => {
    const watchDef = items.find((i) => i.url === prod.url);
    const maxPrice = watchDef?.maxPrice;
    const withinBudget = !maxPrice || prod.price <= 0 || prod.price <= maxPrice;
    return {
      ...prod,
      qualified: Boolean(prod.inStock && withinBudget),
    };
  });
}
