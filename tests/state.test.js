import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAndRecordNotifications } from '../src/state.js';

const notifCfg = {
  cooldownHours: 6,
  priceDropRetriggerTwd: 300,
};

const sampleItem = {
  store: 'pchome',
  id: 'ITEM1',
  title: 'PS5 Pro 主機',
  price: 27680,
  inStock: true,
  url: 'https://24h.pchome.com.tw/prod/ITEM1',
};

test('首次發現有貨應立即推播，冷卻期內不重複推播', () => {
  const t0 = 1_700_000_000_000;
  const r1 = filterAndRecordNotifications(
    { items: {} },
    [sampleItem],
    [sampleItem],
    notifCfg,
    t0
  );
  assert.equal(r1.toNotify.length, 1);

  // 5 分鐘後仍在架上、同價 -> 不重推（省額度）
  const r2 = filterAndRecordNotifications(
    r1.nextState,
    [sampleItem],
    [sampleItem],
    notifCfg,
    t0 + 5 * 60 * 1000
  );
  assert.equal(r2.toNotify.length, 0);

  // 超過 6 小時冷卻 -> 再次提醒
  const r3 = filterAndRecordNotifications(
    r2.nextState,
    [sampleItem],
    [sampleItem],
    notifCfg,
    t0 + 6 * 60 * 60 * 1000 + 1000
  );
  assert.equal(r3.toNotify.length, 1);
});

test('缺貨後重新補貨或顯著降價應立即推播', () => {
  const t0 = 1_700_000_000_000;
  const r1 = filterAndRecordNotifications(
    { items: {} },
    [sampleItem],
    [sampleItem],
    notifCfg,
    t0
  );

  // 降價 500 元 -> 即使在冷卻期也立刻通知
  const cheaper = { ...sampleItem, price: 27180 };
  const r2 = filterAndRecordNotifications(
    r1.nextState,
    [cheaper],
    [cheaper],
    notifCfg,
    t0 + 10 * 60 * 1000
  );
  assert.equal(r2.toNotify.length, 1);
  assert.match(r2.toNotify[0].notifyReason, /降價/);

  // 變缺貨（有掃描到 pchome 但此商品不在合格名單）
  const r3 = filterAndRecordNotifications(
    r2.nextState,
    [],
    [{ ...cheaper, inStock: false }],
    notifCfg,
    t0 + 15 * 60 * 1000
  );
  assert.equal(r3.nextState.items['pchome:ITEM1'].inStock, false);

  // 重新補貨 -> 立刻通知
  const r4 = filterAndRecordNotifications(
    r3.nextState,
    [cheaper],
    [cheaper],
    notifCfg,
    t0 + 20 * 60 * 1000
  );
  assert.equal(r4.toNotify.length, 1);
  assert.match(r4.toNotify[0].notifyReason, /補貨/);
});
