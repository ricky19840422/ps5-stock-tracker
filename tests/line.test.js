import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLineFlexMessage } from '../src/notifier/line.js';

test('多筆商品應合併成單一 LINE Flex Carousel 訊息（只扣 1 則額度）', () => {
  const items = [
    {
      store: 'pchome',
      id: 'P1',
      title: 'PS5 Pro 主機 台灣公司貨',
      price: 27680,
      modelLabel: 'PS5 Pro',
      badge: '✅ 官方原價以下',
      notifyReason: '補貨上架！',
      url: 'https://24h.pchome.com.tw/prod/P1',
      imageUrl: 'https://cs-a.ecimg.tw/test.jpg',
    },
    {
      store: 'sony',
      id: 'CFI-2018A01',
      title: 'PS5 Slim 光碟版主機',
      price: 20180,
      modelLabel: 'PS5 Slim 光碟版',
      badge: '✅ 官方原價以下',
      notifyReason: '新上架 / 首次偵測有貨',
      url: 'https://store.sony.com.tw/product/CFI-2018A01',
    },
  ];

  const msg = buildLineFlexMessage(items);
  assert.equal(msg.type, 'flex');
  assert.equal(msg.contents.type, 'carousel');
  assert.equal(msg.contents.contents.length, 2);
  assert.equal(
    msg.contents.contents[0].footer.contents[0].action.uri,
    'https://24h.pchome.com.tw/prod/P1'
  );
});

test('支援外幣（如 The Row USD）單筆卡片格式', () => {
  const msg = buildLineFlexMessage([
    {
      store: 'therow',
      id: 'margaux-shoulder-12-black',
      title: 'The Row Margaux Shoulder 12 Bag (Black 黑色)',
      price: 4900,
      currency: 'USD',
      modelLabel: 'Black 黑色',
      badge: '✅ 官網現貨上架！',
      notifyReason: '補貨上架！',
      url: 'https://www.therow.com/en-ap/products/margaux-shoulder-12-black',
    },
  ]);
  assert.equal(msg.type, 'flex');
  assert.equal(msg.contents.type, 'bubble');
  assert.match(msg.altText, /USD \$4,900/);
});
