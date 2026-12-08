/**
 * PS5 / PS5 Pro 防溢價與合理原價同捆組判斷引擎
 */

// 絕對排除關鍵字（二手、福利品、配件主體、非主機商品等）
const HARD_EXCLUDE_PATTERNS = [
  /二手/i,
  /福利品/i,
  /整新品/i,
  /展示機/i,
  /拆封品/i,
  /租借/i,
  /出租/i,
  /維修/i,
  /代購/i,
  /水貨/i,
  /訂金/i,
  /尾款/i,
  /預約券/i,
  /抽獎/i,
  /空盒/i,
  /主機板/i,
  /主機殼/i,
  /主機蓋/i,
  /護蓋/i,
  /主機包/i,
  /收納包/i,
  /手提包/i,
  /硬殼包/i,
  /主機架/i,
  /壁掛架/i,
  /主機座/i,
  /散熱底座/i,
  /散熱風扇/i,
  /散熱片/i,
  /防塵罩/i,
  /防塵網/i,
  /防塵套/i,
  /防塵塞/i,
  /保護殼/i,
  /保護套/i,
  /貼膜/i,
  /保護貼/i,
  /痛貼/i,
  /貼紙/i,
  /playstation\s*vr\s*2/i,
  /ps\s*vr\s*2/i,
  /psvr\s*2/i,
  /ps\s*portal/i,
  /playstation\s*portal/i,
  /遙控遊玩機/i,
  /固態硬碟/i,
  /\bssd\b/i,
  /\bnvme\b/i,
  /\bm\.2\b/i,
  /電視/i,
  /顯示器/i,
  /電競螢幕/i,
  /液晶螢幕/i,
  /方向盤/i,
  /賽車架/i,
  /賽車椅/i,
  /電競椅/i,
  /投影機/i,
  /擷取盒/i,
  /影音擷取/i,
  /轉接器/i,
  /轉接頭/i,
  /延長線/i,
  /hdmi線/i,
  /充電座/i,
  /搖桿套/i,
  /類比套/i,
  /滑鼠/i,
  /鍵盤/i,
  /喇叭/i,
  /聲霸/i,
  /soundbar/i,
];

// 必須具備主機身份的關鍵字（避免單賣耳機、手把、外接光碟機或遊戲誤判）
const CONSOLE_POSITIVE_PATTERNS = [
  /主機/i,
  /同捆組/i,
  /cfi[\s-]?70\d{2}/i,
  /cfi[\s-]?2[01]\d{2}/i,
  /cfi[\s-]?12\d{2}/i,
  /ps5\s*pro\s*(2tb|台灣公司貨|公司貨)/i,
  /playstation\s*5\s*pro\s*(2tb|台灣公司貨|公司貨)/i,
  /ps5\s*slim\s*(光碟|數位|1tb|台灣公司貨|公司貨)/i,
  /playstation\s*5\s*(slim|輕薄|光碟版|數位版)/i,
];

// 僅出現配件詞且未出現「主機」時排除
const ACCESSORY_ONLY_PATTERNS = [
  /無線控制器/i,
  /dualsense/i,
  /耳機/i,
  /攝影機/i,
  /媒體遙控器/i,
  /直立架/i,
  /外接光碟機/i,
  /專用光碟機/i,
];

// 判斷是否為同捆 / 組合包
const BUNDLE_INDICATORS = [
  /同捆/i,
  /組合/i,
  /超值組/i,
  /特仕組/i,
  /大全配/i,
  /大禮包/i,
  /雙手把/i,
  /雙控制器/i,
  /雙遊戲/i,
  /雙片/i,
  /搭贈/i,
  /搭配/i,
  /加贈/i,
  /含光碟機/i,
  /含遊戲/i,
  /含手把/i,
  /[+＋]/,
];

// 常見捆綁遊戲片關鍵字
const GAME_INDICATORS = [
  /遊戲片/i,
  /遊戲軟體/i,
  /任選\s*\d*\s*片/i,
  /精選遊戲/i,
  /熱門遊戲/i,
  /魔物獵人/i,
  /monster\s*hunter/i,
  /太空機器人/i,
  /astro\s*bot/i,
  /gta\s*6|gta\s*vi|俠盜獵車手/i,
  /羊蹄山/i,
  /對馬戰鬼/i,
  /蜘蛛人/i,
  /spider[\s-]?man/i,
  /戰神/i,
  /艾爾登法環/i,
  /黑神話/i,
  /劍星/i,
  /人中之龍/i,
  /最終幻想|final\s*fantasy/i,
  /nba\s*2k/i,
  /fc\s*2\d/i,
  /實況野球/i,
  /真三國無雙/i,
  /惡靈古堡/i,
  /死亡擱淺/i,
  /地平線/i,
  /跑車浪漫旅|gt7/i,
];

/**
 * 辨識商品屬於哪一款 PS5 主機型號
 * @param {string} title
 * @returns {'ps5_pro' | 'ps5_slim_digital' | 'ps5_slim_disc' | null}
 */
export function detectConsoleModel(title) {
  const normalized = title.replace(/\s+/g, ' ').trim();

  // 必須跟 PS5 / PlayStation 5 / CFI-70 / CFI-20 有關
  const isPs5Related =
    /\bps\s*5\b/i.test(normalized) ||
    /playstation\s*®?\s*5/i.test(normalized) ||
    /cfi[\s-]?70\d{2}/i.test(normalized) ||
    /cfi[\s-]?2[01]\d{2}/i.test(normalized);

  if (!isPs5Related) return null;

  // 排除純 PS4 舊機
  if (/\bps\s*4\b/i.test(normalized) && !/\bps\s*5\b/i.test(normalized)) {
    return null;
  }

  // 1. PS5 Pro
  if (
    /ps\s*5\s*pro/i.test(normalized) ||
    /playstation\s*®?\s*5\s*pro/i.test(normalized) ||
    /cfi[\s-]?70\d{2}/i.test(normalized)
  ) {
    return 'ps5_pro';
  }

  // 2. PS5 Slim 數位版
  if (
    /數位版/i.test(normalized) ||
    /digital\s*edition/i.test(normalized) ||
    /cfi[\s-]?2[01]18b/i.test(normalized) ||
    /cfi[\s-]?2[01]00b/i.test(normalized)
  ) {
    return 'ps5_slim_digital';
  }

  // 3. PS5 Slim 光碟版（或未標示數位版的標準 PS5 主機）
  return 'ps5_slim_disc';
}

/**
 * 判斷標題是否明確代表「主機本體（含主機同捆）」而非配件
 */
export function isConsoleListing(title) {
  const normalized = title.replace(/\s+/g, ' ').trim();

  // 排除第三方店家把「PS5 Pro」與「PS5 Slim」寫在同一標題的多規格引流賣場（列表價常為低規價）
  if (/ps\s*5\s*pro/i.test(normalized) && /ps\s*5\s*slim/i.test(normalized)) {
    return { ok: false, reason: '排除多機型混賣引流賣場（同時含 Pro 與 Slim）' };
  }

  for (const pattern of HARD_EXCLUDE_PATTERNS) {
    if (pattern.test(normalized)) {
      return { ok: false, reason: `排除非主機/二手關鍵字 (${pattern.source})` };
    }
  }

  const hasExplicitConsoleWord = /主機/i.test(normalized);
  if (!hasExplicitConsoleWord) {
    for (const acc of ACCESSORY_ONLY_PATTERNS) {
      if (acc.test(normalized)) {
        return { ok: false, reason: `判定為純周邊配件 (${acc.source})` };
      }
    }
  }

  const hasPositive = CONSOLE_POSITIVE_PATTERNS.some((p) => p.test(normalized));
  if (!hasPositive) {
    return { ok: false, reason: '標題未包含明確主機關鍵字或型號' };
  }

  return { ok: true, reason: '主機商品' };
}

/**
 * 偵測同捆內容並估算合理官方加價（防止黃牛假同捆高價清垃圾）
 */
export function analyzeBundle(title, modelKey, pricingConfig) {
  const normalized = title.replace(/\s+/g, ' ').trim();
  const isBundle = BUNDLE_INDICATORS.some((p) => p.test(normalized));

  if (!isBundle) {
    return { isBundle: false, addons: [], estimatedAddonValue: 0 };
  }

  const addons = [];
  let estimatedAddonValue = 0;
  const vals = pricingConfig.bundle.addonValues;

  // 外接光碟機（PS5 Pro 與數位版才有加購光碟機同捆的意義）
  if (
    (modelKey === 'ps5_pro' || modelKey === 'ps5_slim_digital') &&
    /(外接光碟機|藍光光碟機|ultra\s*hd.*光碟機|\+\s*光碟機|＋\s*光碟機|含光碟機|光碟機組|cfi-zdd1)/i.test(
      normalized
    )
  ) {
    addons.push('原廠光碟機');
    estimatedAddonValue += vals.discDrive;
  }

  // DualSense Edge 菁英控制器
  if (/dualsense\s*edge|菁英手把|菁英控制器/i.test(normalized)) {
    addons.push('DualSense Edge 手把');
    estimatedAddonValue += vals.dualsenseEdge;
  } else if (
    /(雙手把|雙控制器|雙搖桿|第[二2]支手把|\+\s*(原廠)?(無線)?(手把|控制器|dualsense)|＋\s*(原廠)?(無線)?(手把|控制器|dualsense)|含.*手把|搭.*手把|手把組)/i.test(
      normalized
    )
  ) {
    addons.push('額外 DualSense 手把');
    estimatedAddonValue += vals.dualsense;
  }

  // 直立架
  if (/直立架|原廠立架/i.test(normalized)) {
    addons.push('直立架');
    estimatedAddonValue += vals.verticalStand;
  }

  // PULSE 耳機
  if (/pulse\s*(elite|explore|3d)|無線耳機組/i.test(normalized)) {
    addons.push('原廠耳機');
    estimatedAddonValue += vals.pulseHeadset;
  }

  // 遊戲片估算（最多認列 maxGamesCounted 片，避免 10 片清倉大禮包過關）
  let gameCount = 0;
  if (/雙遊戲|雙片|2片|兩片/i.test(normalized)) {
    gameCount = 2;
  } else {
    const matchedGames = GAME_INDICATORS.filter((p) => p.test(normalized)).length;
    if (matchedGames > 0) {
      gameCount = Math.min(matchedGames, vals.maxGamesCounted);
    }
  }

  if (gameCount > 0) {
    addons.push(`遊戲 x${gameCount}`);
    estimatedAddonValue += gameCount * vals.gamePerUnit;
  }

  return {
    isBundle: true,
    addons,
    estimatedAddonValue,
  };
}

/**
 * 評估單一商品是否符合「有貨 + 無溢價（或合理原價同捆）」條件
 *
 * @param {{
 *   store: string,
 *   id: string,
 *   title: string,
 *   price: number,
 *   inStock: boolean,
 *   url: string,
 *   imageUrl?: string,
 *   forceConsole?: boolean
 * }} product
 * @param {object} pricingConfig
 */
const LIMITED_EDITION_PATTERN =
  /限量版|特仕版|特別版|紀念版|限定版|30週年|30周年|limited\s*edition/i;

export function evaluateProduct(product, pricingConfig) {
  if (!product || !product.title) {
    return { qualified: false, reason: '商品資料不完整' };
  }

  if (!product.inStock) {
    return { qualified: false, reason: '目前無庫存' };
  }

  const price = Number(product.price);
  if (!Number.isFinite(price) || price <= 0) {
    return { qualified: false, reason: '無法取得有效售價' };
  }

  if (price < pricingConfig.minConsolePrice) {
    return {
      qualified: false,
      reason: `價格 NT$${price} 低於主機下限 NT$${pricingConfig.minConsolePrice}（判定為配件/遊戲）`,
    };
  }

  if (!product.forceConsole) {
    const consoleCheck = isConsoleListing(product.title);
    if (!consoleCheck.ok) {
      return { qualified: false, reason: consoleCheck.reason };
    }
  }

  const modelKey = detectConsoleModel(product.title);
  if (!modelKey) {
    return { qualified: false, reason: '非 PS5 / PS5 Pro 主機' };
  }

  const modelSpec = pricingConfig.models[modelKey];
  if (!modelSpec || !modelSpec.enabled) {
    return { qualified: false, reason: `機型 ${modelKey} 未啟用追蹤` };
  }

  const bundleInfo = analyzeBundle(product.title, modelKey, pricingConfig);
  const isLimitedEdition = LIMITED_EDITION_PATTERN.test(product.title);
  const limitedExtra = isLimitedEdition
    ? Number(pricingConfig.limitedEditionExtra ?? 2500)
    : 0;
  const standaloneCap = modelSpec.maxStandalonePrice + limitedExtra;

  // 情境 1：單主機（含官方限量／特仕版，或同捆價本身就低於單機上限）
  if (price <= standaloneCap) {
    const diff = price - modelSpec.msrp;
    const badge = bundleInfo.isBundle
      ? `🔥 超值同捆（低於單機上限）`
      : isLimitedEdition
      ? `✨ 官方限量／特仕版無溢價`
      : diff <= 0
      ? `✅ 官方原價以下`
      : `✅ 單主機無溢價`;
    return {
      qualified: true,
      modelKey,
      modelLabel: modelSpec.label,
      isBundle: bundleInfo.isBundle,
      addons: bundleInfo.addons,
      msrp: modelSpec.msrp,
      maxAllowedPrice: standaloneCap,
      badge,
      reason: `${badge}（售價 NT$${price.toLocaleString()} / 參考原價 NT$${modelSpec.msrp.toLocaleString()}）`,
    };
  }

  // 情境 2：超過單主機上限 → 檢查是否為合理原價同捆組
  if (!bundleInfo.isBundle) {
    return {
      qualified: false,
      modelKey,
      modelLabel: modelSpec.label,
      reason: `${isLimitedEdition ? '限量版' : '單主機'}溢價（售價 NT$${price.toLocaleString()} > 上限 NT$${standaloneCap.toLocaleString()}）`,
    };
  }

  if (!pricingConfig.bundle.allowFairBundles) {
    return {
      qualified: false,
      modelKey,
      modelLabel: modelSpec.label,
      reason: '已設定不通知同捆組',
    };
  }

  const hardBundleCap = modelSpec.msrp + pricingConfig.bundle.maxExtraOverMsrp;
  const addonCap =
    bundleInfo.estimatedAddonValue > 0
      ? modelSpec.msrp +
        bundleInfo.estimatedAddonValue +
        pricingConfig.bundle.tolerance
      : modelSpec.maxStandalonePrice; // 看不出捆了什麼具體配件就不亂放行！

  const effectiveBundleCap = Math.min(hardBundleCap, addonCap);

  if (price <= effectiveBundleCap) {
    const addonText =
      bundleInfo.addons.length > 0 ? bundleInfo.addons.join(' + ') : '官方同捆';
    return {
      qualified: true,
      modelKey,
      modelLabel: modelSpec.label,
      isBundle: true,
      addons: bundleInfo.addons,
      msrp: modelSpec.msrp,
      maxAllowedPrice: effectiveBundleCap,
      badge: `✅ 合理原價同捆組`,
      reason: `合理同捆（含 ${addonText}，售價 NT$${price.toLocaleString()} ≤ 合理上限 NT$${effectiveBundleCap.toLocaleString()}）`,
    };
  }

  return {
    qualified: false,
    modelKey,
    modelLabel: modelSpec.label,
    reason: `同捆溢價或配件過多（售價 NT$${price.toLocaleString()} > 合理上限 NT$${effectiveBundleCap.toLocaleString()}）`,
  };
}
