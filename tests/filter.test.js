import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateProduct, detectConsoleModel } from '../src/filter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8')
);
const pricing = config.pricing;

test('辨識各型號 PS5 主機', () => {
  assert.equal(detectConsoleModel('Sony PS5 Pro 2TB 台灣公司貨主機 CFI-7022B01'), 'ps5_pro');
  assert.equal(detectConsoleModel('PlayStation 5 Slim 光碟版主機 CFI-2018A01'), 'ps5_slim_disc');
  assert.equal(detectConsoleModel('PS5 Slim 數位版主機 CFI-2018B01'), 'ps5_slim_digital');
  assert.equal(detectConsoleModel('Nintendo Switch OLED 主機'), null);
});

test('放行原價無溢價單主機', () => {
  const proOk = evaluateProduct(
    {
      store: 'sony',
      id: 'CFI-7022B01',
      title: 'PlayStation 5 Pro 主機 CFI-7022B01 台灣公司貨',
      price: 27680,
      inStock: true,
      url: 'https://store.sony.com.tw/product/CFI-7022B01',
    },
    pricing
  );
  assert.equal(proOk.qualified, true);
  assert.equal(proOk.modelKey, 'ps5_pro');

  const slimDiscOk = evaluateProduct(
    {
      store: 'pchome',
      id: 'TEST1',
      title: 'PS5 Slim 光碟版 1TB 主機 台灣公司貨',
      price: 20180,
      inStock: true,
      url: 'https://24h.pchome.com.tw/prod/TEST1',
    },
    pricing
  );
  assert.equal(slimDiscOk.qualified, true);
  assert.equal(slimDiscOk.modelKey, 'ps5_slim_disc');

  const limitedOk = evaluateProduct(
    {
      store: 'momo',
      id: '15597095',
      title: '【SONY 索尼】New PlayStation 5 數位版主機《漫威金鋼狼》戰鬥黃色限量版(PS5 Slim/CFI-2118B01)',
      price: 19989,
      inStock: true,
      url: 'https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=15597095',
    },
    pricing
  );
  assert.equal(limitedOk.qualified, true);
  assert.match(limitedOk.badge, /限量/);

  const scalpedLimited = evaluateProduct(
    {
      store: 'momo',
      id: 'SCALP_LE',
      title: 'PS5 數位版主機《漫威金鋼狼》限量版',
      price: 26900,
      inStock: true,
      url: 'https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=999999',
    },
    pricing
  );
  assert.equal(scalpedLimited.qualified, false);
});

test('過濾黃牛溢價單主機', () => {
  const scalpedPro = evaluateProduct(
    {
      store: 'momo',
      id: 'SCALP1',
      title: 'PS5 Pro 2TB 台灣公司貨主機 現貨',
      price: 32900,
      inStock: true,
      url: 'https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=1',
    },
    pricing
  );
  assert.equal(scalpedPro.qualified, false);
  assert.match(scalpedPro.reason, /溢價/);

  const scalpedDigital = evaluateProduct(
    {
      store: 'pchome',
      id: 'SCALP2',
      title: 'PS5 Slim 數位版主機 CFI-2018B01',
      price: 20500,
      inStock: true,
      url: 'https://24h.pchome.com.tw/prod/SCALP2',
    },
    pricing
  );
  assert.equal(scalpedDigital.qualified, false);
});

test('放行合理原價同捆組、拒絕高價清倉大禮包', () => {
  // PS5 Pro (27,680) + 外接光碟機 (3,680) = 31,360 -> 合理原價同捆
  const fairBundle = evaluateProduct(
    {
      store: 'pchome',
      id: 'BUNDLE1',
      title: 'PS5 Pro 2TB 主機 + 原廠外接光碟機 同捆組',
      price: 31200,
      inStock: true,
      url: 'https://24h.pchome.com.tw/prod/BUNDLE1',
    },
    pricing
  );
  assert.equal(fairBundle.qualified, true);
  assert.equal(fairBundle.isBundle, true);
  assert.ok(fairBundle.addons.includes('原廠光碟機'));

  // PS5 Slim 光碟版 (20,180) + 雙手把 (2,280) = 22,460 -> 合理
  const dualPadBundle = evaluateProduct(
    {
      store: 'momo',
      id: 'BUNDLE2',
      title: 'PS5 Slim 光碟版主機 雙手把同捆組',
      price: 22380,
      inStock: true,
      url: 'https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=2',
    },
    pricing
  );
  assert.equal(dualPadBundle.qualified, true);

  // 42,000 清倉大禮包 -> 超過合理同捆上限，拒絕！
  const bloatedBundle = evaluateProduct(
    {
      store: 'momo',
      id: 'BUNDLE3',
      title: 'PS5 Pro 主機 + 光碟機 + 雙手把 + 熱門遊戲大禮包',
      price: 42000,
      inStock: true,
      url: 'https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=3',
    },
    pricing
  );
  assert.equal(bloatedBundle.qualified, false);
});

test('過濾周邊配件、SSD、電視、PS Portal 與二手福利品', () => {
  const nonConsoles = [
    { title: 'WD_BLACK SN850P 4TB PS5 專用 SSD 固態硬碟', price: 14990 },
    { title: 'PlayStation Portal 遙控遊玩機 PS5 專用', price: 8180 },
    { title: 'PS5 Pro 專用外接藍光光碟機 CFI-ZDD1', price: 3680 },
    { title: 'Sony 55吋 4K 電視 PS5 最佳搭檔', price: 24900 },
    { title: '【福利品】PS5 Pro 2TB 主機 台灣公司貨', price: 25000 },
    { title: 'PlayStation VR2 PSVR2 頭戴裝置 PS5', price: 18880 },
    { title: '【就是要玩】現貨 PS5 PRO 主機 台灣公司貨 SONY PS5 Slim主機 光碟版/數位版', price: 27980 },
  ];

  for (const item of nonConsoles) {
    const res = evaluateProduct(
      {
        store: 'pchome',
        id: 'JUNK',
        title: item.title,
        price: item.price,
        inStock: true,
        url: 'https://24h.pchome.com.tw/prod/JUNK',
      },
      pricing
    );
    assert.equal(res.qualified, false, `不應放行：${item.title}`);
  }
});

test('缺貨商品一律不通知', () => {
  const oos = evaluateProduct(
    {
      store: 'sony',
      id: 'CFI-7022B01',
      title: 'PS5 Pro 主機 CFI-7022B01',
      price: 27680,
      inStock: false,
      url: 'https://store.sony.com.tw/product/CFI-7022B01',
    },
    pricing
  );
  assert.equal(oos.qualified, false);
});
