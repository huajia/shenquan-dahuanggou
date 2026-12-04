import {
  bindBuiltInInput,
  bindTopInputWindow,
} from "../../../../src/built-in-input.mjs";
import {
  ensureCycle,
  clansFor,
  renameClan,
  goalsFor,
  seasonAt,
  DAY,
  POWERS,
} from "./world-cycle.mjs";
import { regionSummary } from "./regions.mjs";
import { BY_ID } from "./model.mjs";
const $ = (id: string) => document.getElementById(id)!;
const escape = (v: any) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function installWorldUI(getModel: () => any, actions: any) {
  const panel = document.createElement("aside");
  panel.id = "world-panel";
  panel.className = "world-panel paper journal";
  panel.hidden = true;
  panel.setAttribute("aria-label", "小岛自然手记");
  panel.innerHTML = `<div class="card-title"><span>小岛自然手记</span><button id="world-close" class="close" aria-label="关闭自然手记">×</button></div><p id="world-date"></p><nav class="world-tabs"><button data-world-tab="observe" aria-pressed="true">观察</button><button data-world-tab="clans" aria-pressed="false">族群</button><button data-world-tab="goals" aria-pressed="false">长期目标</button></nav><section id="world-observe"><div id="land-warning" class="land-warning" hidden></div><div id="region-tags" class="region-tags"></div><p class="world-caption">植被随水分与冷暖缓慢变迁。离线最多结算 8 小时，岸线预警留待你回来观察。</p><button id="power-open" class="world-primary">施展庇佑与灾变 ↗</button><ol id="world-history"></ol></section><section id="world-clans" hidden><div id="density-summary"></div><p class="world-caption">同一片地域共同承担居民。体型、食性与资源决定族群配额；捕食者稀少，族群至少保留两位。</p><div id="clan-list"></div></section><section id="world-goals" hidden><div id="long-goals"></div></section>`;
  $("garden").append(panel);
  const open = document.createElement("button");
  open.id = "world-open";
  open.className = "world-button paper";
  open.innerHTML = "<span>❦</span><span>自然手记</span>";
  open.setAttribute("aria-expanded", "false");
  document.querySelector(".browse-dock")!.append(open);
  open.onclick = () => {
    const visible = panel.hidden;
    actions.close();
    panel.hidden = !visible;
    open.setAttribute("aria-expanded", String(visible));
    refresh();
  };
  $("world-close").onclick = () => {
    panel.hidden = true;
    open.setAttribute("aria-expanded", "false");
  };
  $("power-open").onclick = () => actions.tool("power-rain");
  for (const b of panel.querySelectorAll<HTMLButtonElement>("[data-world-tab]"))
    b.onclick = () => {
      for (const t of ["observe", "clans", "goals"])
        $("world-" + t).hidden = t !== b.dataset.worldTab;
      panel
        .querySelectorAll("[data-world-tab]")
        .forEach((n) => n.setAttribute("aria-pressed", String(n === b)));
      refresh();
    };
  const nameDialog = document.createElement("dialog");
  nameDialog.className = "clan-name-window paper";
  nameDialog.id = "clan-name-window";
  nameDialog.innerHTML =
    '<form method="dialog"><div class="card-title"><label for="clan-name">给族群取个名字</label><button value="cancel" aria-label="取消取名">×</button></div><input id="clan-name" maxlength="24" aria-label="族群名字" autocomplete="off"><p id="name-error" role="status">最多 12 个字，可用下方拼音键盘。</p><div id="clan-keyboard"></div><div class="name-actions"><button value="cancel">取消</button><button type="button" id="name-confirm">留下这个名字 ✓</button></div></form>';
  $("garden").append(nameDialog);
  let naming = "";
  const input = $("clan-name") as HTMLInputElement;
  let binding: any = null;
  const top = bindTopInputWindow(nameDialog);
  function nameClan(species: string) {
    naming = species;
    binding?.dispose();
    input.value = ensureCycle(getModel()).clans[species].name;
    binding = bindBuiltInInput(input, $("clan-keyboard"), {
      limit: 12,
      replaceInitial: true,
      allowSystem: true,
      initialCandidates: "青山林溪月星云雨花草海岛鹿虎鱼兔松苔湾谷家族旅团",
    });
    $("name-error").textContent = "最多 12 个字，可用下方拼音键盘。";
    nameDialog.showModal();
    top.sync();
    input.focus();
  }
  nameDialog.addEventListener("close", () => {
    binding?.dispose();
    binding = null;
    $("clan-keyboard").replaceChildren();
  });
  $("name-confirm").onclick = () => {
    if (binding?.pending()) {
      $("name-error").textContent = "先选一个候选字，再留下名字。";
      return;
    }
    if (!renameClan(getModel(), naming, input.value)) {
      $("name-error").textContent = "请填写 1～12 个字，避免使用尖括号。";
      return;
    }
    nameDialog.close();
    actions.save();
    refresh();
  };
  function refresh() {
    const model = getModel(),
      w = ensureCycle(model),
      season = seasonAt(model),
      clans = clansFor(model),
      goals = goalsFor(model);
    $("garden").dataset.world = JSON.stringify({
      day: 1 + Math.floor(w.elapsed / DAY),
      season: season.name,
      effects: w.effects.length,
      clans: clans.length,
      goals: w.goals.length,
      hunts: w.hunts,
      landWarning: w.landChange?.kind ?? null,
    });
    if (panel.hidden) return;
    $("world-date").textContent =
      `第 ${1 + Math.floor(w.elapsed / DAY)} 天 · ${season.name} · 小岛仍在生长`;
    $("region-tags").innerHTML = regionSummary(model)
      .map((r) => `<span>${r.name}<small>${r.count}</small></span>`)
      .join("");
    const warning = $("land-warning");
    warning.hidden = !w.landChange;
    if (w.landChange) {
      warning.innerHTML = `<strong>${w.landChange.kind === "sink" ? "低岸正在渗水" : "浅滩正在抬升"}</strong><p>地表已有痕迹，至少还可观察 ${Math.max(0, Math.ceil(w.landChange.at - w.elapsed))} 秒。</p><button id="watch-land">看看这片海岸 ↗</button><button id="stabilize-land">稳住海岸</button>`;
      const i = w.landChange.cells[0];
      $("watch-land").onclick = () =>
        actions.focus((i % 48) + 0.5, Math.floor(i / 48) + 0.5);
      $("stabilize-land").onclick = actions.stabilize;
    }
    $("world-history").innerHTML =
      w.history
        .slice(0, 18)
        .map(
          (h) =>
            `<li><small>第 ${h.day} 天</small><span>${escape(h.text)}</span></li>`,
        )
        .join("") || "<li>先改变一片地域，再观察邻居的反应。</li>";
    const budgets = model.density?.budgets ?? {};
    $("density-summary").innerHTML = Object.entries(budgets)
      .map(
        ([key, b]: [string, any]) =>
          `<div class="density-row"><span>${{ grass: "草原", forest: "林地", water: "水域", rock: "岩地" }[key]}</span><meter min="0" max="${Math.max(1, b.capacity, b.count)}" value="${b.count}"></meter><b>${b.count} / ${b.capacity}</b></div>`,
      )
      .join("");
    $("clan-list").innerHTML =
      clans
        .map((c) => {
          const h = model.habitats.find((h) => h.id === c.species);
          return `<article class="clan-row"><strong>${escape(c.name)}</strong><span>${BY_ID[c.species].name} · ${c.count} 位 / 配额 ${h?.capacity ?? 0}</span><div><button data-clan-focus="${c.species}">去看看 ↗</button><button data-clan-name="${c.species}">取名 ✎</button></div></article>`;
        })
        .join("") ||
      '<p class="world-caption">一个族群有 6 位同伴时，会拥有自己的名字。</p>';
    panel.querySelectorAll<HTMLButtonElement>("[data-clan-focus]").forEach(
      (b) =>
        (b.onclick = () => {
          const c = clans.find((c) => c.species === b.dataset.clanFocus)!;
          actions.focus(c.x, c.z);
        }),
    );
    panel
      .querySelectorAll<HTMLButtonElement>("[data-clan-name]")
      .forEach((b) => (b.onclick = () => nameClan(b.dataset.clanName!)));
    $("long-goals").innerHTML = goals
      .map(
        (g) =>
          `<article class="goal-row"><strong>${g.done ? "✓ " : ""}${g.name}</strong><p>${g.detail}</p><progress value="${g.done ? g.total : g.value}" max="${g.total}"></progress><small>${g.done ? "已记入手账" : g.value + " / " + g.total}</small></article>`,
      )
      .join("");
  }
  return {
    refresh,
    close() {
      panel.hidden = true;
      open.setAttribute("aria-expanded", "false");
    },
    dispose() {
      binding?.dispose();
      top.dispose();
    },
  };
}
