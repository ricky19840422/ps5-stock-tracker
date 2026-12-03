import * as cheerio from 'cheerio';
import {
  MOBILE_HEADERS,
  fetchJson,
  fetchText,
  parsePrice,
  sleep,
} from './http.js';

const SOLD_OUT_PATTERNS = [
  /已售完/i,
  /售完補貨中/i,
  /補貨中/i,
  /貨到通知/i,
  /已搶購一空/i,
  /暫時缺貨/i,
  /目前無庫存/i,
  /已下架/i,
  /即將開賣/i,
];

const IN_STOCK_PATTERNS = [/直接購買/i, /加入購物車/i, /立即購買/i];

function extractMomoCode(url) {
  const m = String(url).match(/i_code=(\d+)/i);
  return m ? m[1] : null;
}

/**
 * 方案 A：momo 雲端搜尋 JSON API
 */
async function searchViaApi(keyword) {
  const url = 'https://apisearch.momoshop.com.tw/momoSearchCloud/moec/textSearch';
  const payload = {
    host: 'momoshop',
    flag: 'searchEngine',
    data: {
      searchValue: keyword,
      searchType: '1',
      cateCode: '',
      cateLevel: '-1',
      cp: 'N',
      NAM: 'N',
      first: 'N',
      freeze: 'N',
      superstore: 'N',
      tvshop: 'N',
      china: 'N',
      tomorrow: 'N',
      stockYN: 'Y',
      prefere: 'N',
      threeHours: 'N',
      video: 'N',
      cycle: 'N',
      cod: 'N',
      superstorePay: 'N',
      showType: 'chessboardType',
      curPage: '1',
      priceS: '0',
      priceE: '9999999',
      brandName: [],
      brandCode: [],
      isFuzzy: '0',
      rtnCode: '0',
    },
  };

  const data = await fetchJson(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json;charset=UTF-8',
      Referer: 'https://www.momoshop.com.tw/',
      Origin: 'https://www.momoshop.com.tw',
    },
    body: JSON.stringify(payload),
  });

  const list =
    data?.rtnSearchData?.goodsInfoList ||
    data?.rtData?.goodsInfoList ||
    data?.goodsInfoList ||
    [];

  return list
    .map((g) => {
      const code = String(g.goodsCode || g.goods_code || '');
      const title = g.goodsName || g.goods_name || '';
      const price = parsePrice(
        g.goodsPrice || g.SALE_PRICE || g.price || g.promoPrice
      );
      const img = g.imgUrl || g.goodsImg || '';
      return {
        store: 'momo',
        id: code,
        title,
        price,
        url: code
          ? `https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=${code}`
          : '',
        imageUrl: img.startsWith('http') ? img : img ? `https:${img}` : '',
        // API 搜尋時已設定 stockYN: 'Y'，後續仍對候選商品做單頁驗證
        inStock: true,
        needsDetailVerify: true,
      };
    })
    .filter((item) => item.id && item.title);
}

/**
 * 方案 B：momo 行動版 HTML 搜尋備援
 */
async function searchViaMobileHtml(keyword) {
  const encoded = encodeURIComponent(keyword);
  const url = `https://m.momoshop.com.tw/mosearch/${encoded}.html`;

  const html = await fetchText(url, {
    headers: {
      ...MOBILE_HEADERS,
      Referer: 'https://m.momoshop.com.tw/',
    },
  });

  const $ = cheerio.load(html);
  const items = [];

  $('#itemizedStyle li, .goodsItemLi').each((_, el) => {
    const $el = $(el);
    const title = $el.find('.prdName, p.prdName, h3').first().text().trim();
    const priceText = $el.find('.price, b.price').first().text().trim();
    const href = $el.find('a').first().attr('href') || '';
    const img =
      $el.find('img').first().attr('data-original') ||
      $el.find('img').first().attr('src') ||
      '';
    const code = extractMomoCode(href);
    const price = parsePrice(priceText);
    const cardText = $el.text();
    const looksSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(cardText));

    if (code && title && price > 0) {
      items.push({
        store: 'momo',
        id: code,
        title,
        price,
        url: `https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=${code}`,
        imageUrl: img.startsWith('http') ? img : img ? `https:${img}` : '',
        inStock: !looksSoldOut,
        needsDetailVerify: !looksSoldOut,
      });
    }
  });

  return items;
}

/**
 * 讀取 momo 行動版商品頁確認真實庫存與最新售價
 */
async function verifyMomoProduct(code, fallbackTitle = '') {
  const mobileUrl = `https://m.momoshop.com.tw/goods.momo?i_code=${code}`;
  const html = await fetchText(mobileUrl, {
    headers: {
      ...MOBILE_HEADERS,
      Referer: 'https://m.momoshop.com.tw/',
    },
  });

  const $ = cheerio.load(html);
  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('meta[name="og:title"]').attr('content')?.trim() ||
    $('#goodsName, .prdName, h1').first().text().trim() ||
    fallbackTitle;
  const priceText =
    $('meta[name="product:price:amount"]').attr('content') ||
    $('meta[property="product:price:amount"]').attr('content') ||
    $('.priceArea .price, .special .price, .price').first().text() ||
    '';
  const price = parsePrice(priceText);
  const imageUrl =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="og:image"]').attr('content') ||
    '';

  // 1. 優先讀取 momo 官方標準 meta 庫存標籤（最準確，不受折價券/隱藏按鈕文字干擾）
  const availability = (
    $('meta[name="product:availability"]').attr('content') ||
    $('meta[property="product:availability"]').attr('content') ||
    ''
  )
    .trim()
    .toLowerCase();

  let inStock = false;
  if (availability === 'in stock' || availability === 'instock') {
    inStock = true;
  } else if (availability === 'out of stock' || availability === 'outofstock') {
    inStock = false;
  } else {
    // 2. 備援：解析內嵌 Next.js JSON 中的 goodsStock 或未停用的購買按鈕
    const stockMatch = html.match(/\\"goodsStock\\":\\"(\d+)\\"/);
    if (stockMatch) {
      inStock = Number(stockMatch[1]) > 0;
    } else {
      const enabledBtnText = $('button:not([disabled]), a.buyBtn').text();
      const hasSoldOut = SOLD_OUT_PATTERNS.some((p) => p.test(enabledBtnText));
      const hasBuyBtn = IN_STOCK_PATTERNS.some((p) => p.test(enabledBtnText));
      inStock = hasBuyBtn && !hasSoldOut;
    }
  }

  return {
    store: 'momo',
    id: code,
    title: title.replace(/-momo購物網.*$/i, '').trim(),
    price,
    url: `https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=${code}`,
    imageUrl,
    inStock,
  };
}

/**
 * 掃描 momo 購物網
 */
export async function scrapeMomo(storeConfig, minConsolePrice = 13000) {
  const candidates = new Map();

  for (const kw of storeConfig.keywords || []) {
    let found = [];
    try {
      found = await searchViaApi(kw);
    } catch (apiErr) {
      console.warn(
        `[momo] JSON API 搜尋「${kw}」失敗 (${apiErr.message})，改用行動版網頁備援`
      );
      try {
        found = await searchViaMobileHtml(kw);
      } catch (htmlErr) {
        console.warn(`[momo] 行動版搜尋「${kw}」也失敗：${htmlErr.message}`);
      }
    }

    for (const item of found) {
      if (item.price >= minConsolePrice && !candidates.has(item.id)) {
        candidates.set(item.id, item);
      }
    }
    await sleep(600);
  }

  // 指定商品網址追蹤
  for (const entry of storeConfig.watchUrls || []) {
    const rawUrl = typeof entry === 'string' ? entry : entry.url;
    const fallbackName = typeof entry === 'string' ? '' : entry.name;
    const code = extractMomoCode(rawUrl);
    if (!code) continue;

    try {
      const verified = await verifyMomoProduct(code, fallbackName);
      candidates.set(code, { ...verified, forceConsole: true, needsDetailVerify: false });
    } catch (err) {
      console.warn(`[momo] 讀取指定商品 ${code} 失敗：${err.message}`);
    }
    await sleep(500);
  }

  // 對價格落在合理區間的前 8 筆候選商品做並發單頁真實庫存驗證（大幅加速單輪耗時）
  const toVerify = [];
  const results = [];
  for (const item of candidates.values()) {
    if (item.needsDetailVerify && item.price <= 36000 && toVerify.length < 8) {
      toVerify.push(item);
    } else {
      results.push(item);
    }
  }

  for (let i = 0; i < toVerify.length; i += 3) {
    const batch = toVerify.slice(i, i + 3);
    const verifiedBatch = await Promise.all(
      batch.map(async (item) => {
        try {
          const detail = await verifyMomoProduct(item.id, item.title);
          return {
            ...item,
            title: detail.title || item.title,
            price: detail.price || item.price,
            imageUrl: detail.imageUrl || item.imageUrl,
            inStock: detail.inStock,
          };
        } catch {
          return item;
        }
      })
    );
    results.push(...verifiedBatch);
    if (i + 3 < toVerify.length) await sleep(250);
  }

  return results;
}
