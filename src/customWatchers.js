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
 * 從網頁原始碼自動探索符合規則的新顏色/新款商品網址
 */
export function discoverMatchingUrlsFromHtml(html, autoDiscover) {
  if (!html || !autoDiscover?.hrefPattern || !autoDiscover?.origin) return [];
  const regex = new RegExp(autoDiscover.hrefPattern, 'gi');
  const matches = html.match(regex) || [];
  const origin = autoDiscover.origin.replace(/\/$/, '');
  const unique = new Set();

  for (const rawPath of matches) {
    const cleanPath = rawPath.split(/[?#"'\\<>\s]/)[0].replace(/\/$/, '');
    if (!cleanPath) continue;
    const fullUrl = cleanPath.startsWith('http')
      ? cleanPath
      : `${origin}${cleanPath.startsWith('/') ? '' : '/'}${cleanPath}`;
    unique.add(fullUrl);
  }

  return [...unique];
}

function buildDiscoveredItem(url, autoDiscover) {
  const slug = url.split('/').filter(Boolean).pop() || url;
  const colorRaw = slug.replace(/^margaux-shoulder-12-?/i, '').replace(/-/g, ' ').trim();
  const colorLabel = colorRaw
    ? colorRaw.replace(/\b\w/g, (c) => c.toUpperCase())
    : '新色';

  return {
    store: autoDiscover.store || 'custom',
    id: slug,
    name: '', // 讓解析器從官網標題讀取完整品名
    variantLabel: `✨ 新色 ${colorLabel}`,
    badge: '✨ 官網新色現貨上架！',
    url,
    currency: autoDiscover.currency || 'USD',
    useBrowser: autoDiscover.useBrowser !== false,
    maxPrice: autoDiscover.maxPrice,
  };
}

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

  const ogTitle = $('meta[property="og:title"]').attr('content')?.trim() || '';
  const pageTitle = $('title').first().text().trim();
  const title =
    watchItem.name ||
    ogTitle ||
    (pageTitle ? pageTitle.replace(/\s*[–|-]\s*The Row$/i, '').trim() : '') ||
    ldTitle ||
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
 * 透過系統 Chrome 讀取頁面，並支援一邊讀取一邊自動探索「新顏色／新上架」網址加入本輪檢查
 */
async function fetchHtmlWithBrowserAndDiscover(initialItems, autoDiscover) {
  const htmlMap = new Map();
  const discoveredItems = [];
  const knownUrls = new Set(initialItems.map((i) => i.url.replace(/\/$/, '')));
  const extraSeedUrls = (autoDiscover?.seedUrls || [])
    .map((u) => u.replace(/\/$/, ''))
    .filter((u) => !knownUrls.has(u));

  if (initialItems.length === 0 && extraSeedUrls.length === 0) {
    return { htmlMap, discoveredItems };
  }

  let playwrightCore;
  try {
    playwrightCore = await import('playwright-core');
  } catch (err) {
    console.warn(`[custom] 未安裝 playwright-core，無法啟動瀏覽器檢查：${err.message}`);
    return { htmlMap, discoveredItems };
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

    const loadUrl = async (url, label) => {
      try {
        const resp = await page.goto(url, {
          waitUntil: 'domcontentloaded',
          timeout: 25000,
        });
        const status = resp?.status() || 0;
        await page.waitForTimeout(2000);
        const html = await page.content();

        if (isBlockedResponse(status, html)) {
          console.warn(
            `[custom:${label}] 網站回傳驗證或阻擋 (HTTP ${status})，安全略過不繞過。`
          );
          return null;
        }
        return html;
      } catch (err) {
        console.warn(`[custom:${label}] 瀏覽器讀取失敗：${err.message}`);
        return null;
      }
    };

    const enqueueDiscoveredFrom = (html) => {
      if (!html || !autoDiscover) return;
      const foundUrls = discoverMatchingUrlsFromHtml(html, autoDiscover);
      for (const newUrl of foundUrls) {
        const clean = newUrl.replace(/\/$/, '');
        if (!knownUrls.has(clean)) {
          knownUrls.add(clean);
          const item = buildDiscoveredItem(clean, autoDiscover);
          discoveredItems.push(item);
          queue.push(item);
          console.log(`[custom:autoDiscover] ✨ 偵測到新顏色商品頁：${clean}`);
        }
      }
    };

    // 1. 先掃描既有的指定顏色頁面（頁面上的色票區會自動帶出任何新上架顏色！）
    const queue = [...initialItems];
    let idx = 0;
    while (idx < queue.length && idx < 15) {
      const item = queue[idx++];
      const html = await loadUrl(item.url, item.id);
      if (html) {
        htmlMap.set(item.url, html);
        enqueueDiscoveredFrom(html);
      }
      await sleep(700);
    }

    // 2. 額外掃描搜尋種子頁（若官網把新色獨立上架未掛到舊色票區，也能從搜尋頁抓到！）
    for (const seedUrl of extraSeedUrls) {
      const seedHtml = await loadUrl(seedUrl, 'discover-seed');
      if (seedHtml) {
        enqueueDiscoveredFrom(seedHtml);
      }
      await sleep(700);
    }

    // 3. 若從搜尋種子頁發現全新顏色，立刻補抓該新色的商品頁確認庫存！
    while (idx < queue.length && idx < 15) {
      const item = queue[idx++];
      const html = await loadUrl(item.url, item.id);
      if (html) {
        htmlMap.set(item.url, html);
      }
      await sleep(700);
    }
  } catch (err) {
    console.warn(`[custom] 無法啟動系統 Chrome：${err.message}`);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  return { htmlMap, discoveredItems };
}

/**
 * 執行自訂商品網址清單監控（含自動探索新顏色）
 */
export async function scanCustomWatcher(watcher) {
  const items = watcher.items || [];
  const autoDiscover = watcher.autoDiscover || null;
  const results = [];
  const browserQueue = [];
  const allDefs = new Map(items.map((i) => [i.url, i]));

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

  if (browserQueue.length > 0 || autoDiscover) {
    const { htmlMap, discoveredItems } = await fetchHtmlWithBrowserAndDiscover(
      browserQueue,
      autoDiscover
    );

    const combinedBrowserItems = [...browserQueue, ...discoveredItems];
    for (const item of combinedBrowserItems) {
      allDefs.set(item.url, item);
      const html = htmlMap.get(item.url);
      if (html) {
        results.push(parseGenericProductHtml(html, item));
      }
    }
  }

  // 若有設定 maxPrice，過濾超過預算的商品
  return results.map((prod) => {
    const watchDef = allDefs.get(prod.url);
    const maxPrice = watchDef?.maxPrice;
    const withinBudget = !maxPrice || prod.price <= 0 || prod.price <= maxPrice;
    return {
      ...prod,
      qualified: Boolean(prod.inStock && withinBudget),
    };
  });
}
