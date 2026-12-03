const LINE_PUSH_ENDPOINT = 'https://api.line.me/v2/bot/message/push';
const LINE_MULTICAST_ENDPOINT = 'https://api.line.me/v2/bot/message/multicast';

const STORE_META = {
  pchome: { label: 'PChome 24h', color: '#EA1D24' },
  momo: { label: 'momo 購物網', color: '#D62872' },
  sony: { label: 'Sony Store 官網', color: '#111111' },
  coupang: { label: 'Coupang 酷澎', color: '#E43326' },
  yahoo: { label: 'Yahoo 購物中心', color: '#6001D2' },
  books: { label: '博客來', color: '#78BE20' },
  bahamut: { label: '巴哈商城', color: '#117E96' },
  etmall: { label: '東森購物', color: '#E60012' },
  tk3c: { label: '燦坤線上購物', color: '#F39800' },
  senao: { label: '神腦生活', color: '#005BAC' },
  friday: { label: 'friDay 購物', color: '#00A0E9' },
  elifemall: { label: '全國電子', color: '#D7000F' },
  therow: { label: 'The Row 官網', color: '#1A1A1A' },
  custom: { label: '指定追蹤', color: '#2B5B84' },
};

function formatPriceText(price, currency = 'TWD') {
  const num = Number(price);
  if (!Number.isFinite(num) || num <= 0) return '依官網售價';
  if (currency && currency.toUpperCase() !== 'TWD' && currency !== 'NT$') {
    return `${currency.toUpperCase()} $${num.toLocaleString()}`;
  }
  return `NT$ ${num.toLocaleString()}`;
}

function truncate(text, maxLen) {
  if (!text) return '';
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

/**
 * 建構單張商品 Flex Bubble 卡片
 */
export function buildProductBubble(item) {
  const storeInfo = STORE_META[item.store] || {
    label: item.store,
    color: '#0066CC',
  };

  const bodyContents = [
    {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: storeInfo.label,
          size: 'xs',
          weight: 'bold',
          color: '#FFFFFF',
          align: 'center',
          gravity: 'center',
        },
      ],
      backgroundColor: storeInfo.color,
      cornerRadius: '4px',
      paddingAll: '4px',
      width: '120px',
    },
    {
      type: 'text',
      text: truncate(item.title, 70),
      weight: 'bold',
      size: 'md',
      wrap: true,
      margin: 'md',
      color: '#1A1A1A',
    },
    {
      type: 'box',
      layout: 'baseline',
      margin: 'md',
      contents: [
        {
          type: 'text',
          text: formatPriceText(item.price, item.currency),
          size: 'xl',
          weight: 'bold',
          color: '#D93025',
          flex: 0,
        },
        {
          type: 'text',
          text: ` ${item.modelLabel || ''}`,
          size: 'xs',
          color: '#666666',
          margin: 'sm',
          flex: 1,
        },
      ],
    },
    {
      type: 'text',
      text: `${item.badge || '✅ 無溢價有貨'}${item.notifyReason ? ` · ${item.notifyReason}` : ''}`,
      size: 'xs',
      color: '#0F7B0F',
      wrap: true,
      margin: 'sm',
    },
  ];

  if (item.addons && item.addons.length > 0) {
    bodyContents.push({
      type: 'text',
      text: `同捆內容：${item.addons.join('、')}`,
      size: 'xs',
      color: '#555555',
      wrap: true,
      margin: 'xs',
    });
  }

  const bubble = {
    type: 'bubble',
    size: 'kilo',
    body: {
      type: 'box',
      layout: 'vertical',
      contents: bodyContents,
      paddingAll: '14px',
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#06C755',
          height: 'sm',
          action: {
            type: 'uri',
            label: '立即前往搶購',
            uri: item.url,
          },
        },
      ],
      paddingAll: '12px',
    },
  };

  if (item.imageUrl && /^https:\/\//i.test(item.imageUrl)) {
    bubble.hero = {
      type: 'image',
      url: item.imageUrl,
      size: 'full',
      aspectRatio: '16:10',
      aspectMode: 'cover',
    };
  }

  return bubble;
}

/**
 * 將多筆有貨商品合併為「單一則」LINE Flex Carousel 訊息（只消耗 1 則免費額度！）
 */
export function buildLineFlexMessage(items) {
  const capped = items.slice(0, 10);
  const first = capped[0];
  const altText =
    capped.length === 1
      ? `🔔 有貨通知！${STORE_META[first.store]?.label || first.store} ${formatPriceText(first.price, first.currency)} - ${truncate(first.title, 40)}`
      : `🔔 發現 ${capped.length} 筆追蹤商品補貨上架！立即查看`;

  const contents =
    capped.length === 1
      ? buildProductBubble(first)
      : {
          type: 'carousel',
          contents: capped.map(buildProductBubble),
        };

  return {
    type: 'flex',
    altText: truncate(altText, 390),
    contents,
  };
}

/**
 * 透過 LINE Messaging API 發送推播訊息（單人用 Push、多人用 Multicast 一次送達）
 */
export async function sendLinePush({ token, userId, userIds, messages }) {
  const targets = [
    ...new Set(
      (Array.isArray(userIds) ? userIds : userId ? [userId] : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    ),
  ];

  if (!token || targets.length === 0) {
    throw new Error(
      '缺少 LINE_CHANNEL_ACCESS_TOKEN 或接收者 LINE_USER_ID，請檢查 GitHub Secrets 或 .env 設定'
    );
  }

  const isMulti = targets.length > 1;
  const endpoint = isMulti ? LINE_MULTICAST_ENDPOINT : LINE_PUSH_ENDPOINT;
  const body = isMulti
    ? { to: targets, messages }
    : { to: targets[0], messages };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(
      `LINE ${isMulti ? 'Multicast' : 'Push'} API 失敗 (HTTP ${res.status}): ${errBody}`
    );
  }

  return true;
}

export async function notifyStockFound({
  token,
  userId,
  userIds,
  items,
  maxItems = 10,
}) {
  if (!items || items.length === 0) return false;
  const flexMessage = buildLineFlexMessage(items.slice(0, maxItems));
  return sendLinePush({
    token,
    userId,
    userIds,
    messages: [flexMessage],
  });
}

export async function sendTestNotification({ token, userId, userIds }) {
  const nowStr = new Date().toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour12: false,
  });

  return sendLinePush({
    token,
    userId,
    userIds,
    messages: [
      {
        type: 'text',
        text: `✅ 雲端補貨追蹤機器人連線成功！\n\n目前同步追蹤：\n🎮 12 大台灣電商 PS5 / PS5 Pro（無溢價與合理同捆）\n👜 The Row Margaux Shoulder 12（Black / Dark Taupe 雙色）\n測試時間：${nowStr} (台灣時間)\n\n只要偵測到現貨，會第一時間發送搶購卡片通知您！`,
      },
    ],
  });
}
