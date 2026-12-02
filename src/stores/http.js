/**
 * 共用 HTTP 工具（原生 Node fetch + 友善重試 + 價格解析 + 反爬蟲阻擋偵測）
 */

export const DESKTOP_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7',
  'Cache-Control': 'no-cache',
};

export const MOBILE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.7',
};

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 偵測網站是否回傳阻擋頁 / 驗證碼頁（遇到時直接略過，不嘗試繞過驗證）
 */
export function isBlockedResponse(status, bodyText = '') {
  if (status === 403 || status === 429 || status === 503) {
    return true;
  }
  const sample = bodyText.slice(0, 4000).toLowerCase();
  return (
    sample.includes('access denied') ||
    sample.includes('captcha') ||
    sample.includes('cf-challenge') ||
    sample.includes('turnstile') ||
    sample.includes('verify you are human') ||
    sample.includes('edgesuite.net')
  );
}

/**
 * 帶逾時與暫時性錯誤重試的 fetch
 */
export async function fetchWithRetry(url, options = {}, retries = 1) {
  const { timeoutMs = 15000, headers = {}, ...rest } = options;
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        ...rest,
        headers: { ...DESKTOP_HEADERS, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.status >= 500 && attempt < retries) {
        await sleep(800 * (attempt + 1));
        continue;
      }

      return response;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(800 * (attempt + 1));
      }
    }
  }

  throw lastError || new Error(`請求失敗: ${url}`);
}

export async function fetchJson(url, options = {}) {
  const res = await fetchWithRetry(url, {
    ...options,
    headers: {
      Accept: 'application/json, text/plain, */*',
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    err.blocked = isBlockedResponse(res.status, text);
    throw err;
  }

  return res.json();
}

export async function fetchText(url, options = {}) {
  const res = await fetchWithRetry(url, options);
  const text = await res.text();
  if (!res.ok || isBlockedResponse(res.status, text)) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    err.blocked = isBlockedResponse(res.status, text);
    throw err;
  }
  return text;
}

/**
 * 解析新台幣價格字串（例如 "NT$ 27,680" -> 27680）
 */
export function parsePrice(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : 0;
  }
  if (!raw) return 0;
  const cleaned = String(raw).replace(/,/g, '');
  const match = cleaned.match(/(\d{4,6})/);
  return match ? parseInt(match[1], 10) : 0;
}
