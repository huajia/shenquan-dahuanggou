// Game balance profiles, not veterinary temperature or diet recommendations.
const profile = (
  diet,
  low,
  high,
  social = 2,
  active = "day",
  mobility = "land",
  metabolism = 1,
) => ({ diet, low, high, social, active, mobility, metabolism, step: 1 });
export const ANIMAL_RULES = {
  rabbit: profile("graze", 5, 28, 3, "day", "land", 1.15),
  chicken: profile("seed", 8, 30, 3, "day", "land", 1.1),
  sheep: profile("graze", 0, 27, 4),
  deer: profile("browse", 0, 28, 3),
  alpaca: profile("graze", -5, 24, 3),
  zebra: profile("graze", 15, 32, 4),
  giraffe: profile("browse", 16, 32, 3),
  elephant: profile("browse", 18, 33, 4, "day", "land", 1.15),
  goat: { ...profile("graze", -5, 30, 2), step: 2 },
  tortoise: profile("graze", 18, 32, 0, "day", "land", 0.65),
  "burrowing-owl": profile("prey", 0, 28, 0, "night"),
  komodo: profile("prey", 22, 35, 0, "day", "land", 0.8),
  panda: profile("browse", 8, 25, 1),
  peafowl: profile("seed", 12, 30, 2),
  "ring-tailed-lemur": profile("browse", 18, 30, 4),
  "giant-panda": profile("browse", 0, 22, 0, "day", "land", 0.85),
  bear: profile("mixed", -8, 28, 0),
  tiger: profile("prey", -2, 30, 0, "night"),
  duck: profile("mixed", 0, 30, 3, "day", "shore"),
  koi: profile("plankton", 2, 29, 3, "flex", "water", 0.7),
  capy: profile("graze", 18, 32, 4, "day", "shore"),
  frog: profile("prey", 12, 28, 1, "night", "shore", 0.8),
  axolotl: profile("prey", 8, 22, 0, "flex", "water", 0.65),
  alligator: profile("prey", 18, 34, 0, "flex", "shore", 0.7),
};
export const DIET_NAMES = {
  graze: "草叶与藻类",
  browse: "嫩叶与果实",
  seed: "种子与小虫",
  mixed: "植物与小生物",
  prey: "栖地小生物",
  plankton: "水中藻类与小生物",
};
export const ACTIVITY_NAMES = {
  stalk: "放低脚步潜猎",
  chase: "追逐猎物",
  flee: "受惊逃跑",
  habit: "展现习性",
  roam: "自在散步",
  "seek-food": "寻找食物",
  eat: "正在进食",
  "seek-water": "寻找清水",
  drink: "正在饮水",
  "seek-rest": "寻找休息处",
  rest: "安静歇息",
  sleep: "正在睡觉",
  "seek-shelter": "寻找舒适处",
  shelter: "躲雨纳凉",
  social: "和同伴待一会儿",
  approach: "走向同伴",
  escape: "离开危险地带",
  wait: "礼让前面的邻居",
  care: "暂在照料中",
};
export function rulesFor(species) {
  return ANIMAL_RULES[species] ?? ANIMAL_RULES.rabbit;
}
export function footRadius(species, size = 1) {
  return Math.max(0.16, Math.min(0.31, 0.11 + size * 0.085));
}
export function isBedtime(rule, night) {
  return rule.active === "night"
    ? !night
    : rule.active === "day"
      ? !!night
      : false;
}
