// Vector miniatures add no GPU textures and stay crisp on a phone.
const tile = (top = "#b5d775", side = "#79974e") =>
  `<path d="m7 40 24-12 26 12v7L33 58 7 47Z" fill="${side}"/><path d="m7 40 24-12 26 12-24 13Z" fill="${top}" stroke="#7a8a56" stroke-width="1.2"/><path d="m9 46 24 10 21-11" stroke="#f8efc1" opacity=".4" fill="none"/>`;
const tree = (x: number, y: number, s = 1) =>
  `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-3 8h7v17l-7 1Z" fill="#936c46"/><ellipse cy="4" rx="14" ry="16" fill="url(#leaf)"/><ellipse cx="-7" cy="6" rx="9" ry="12" fill="#689d4a"/><ellipse cx="5" cy="-3" rx="8" ry="10" fill="#a9cf67"/><path d="M-3-7q-6 7-3 11" stroke="#dbeaa1" opacity=".7" stroke-width="2.5" fill="none" stroke-linecap="round"/></g>`;
const bodies: Record<string, string> = {
  mountain: `<path d="m5 48 18-36 11 19 8-12 19 29-27 10Z" fill="#899889"/><path d="m5 48 18-36 11 19-10 20Z" fill="#b0b8a3"/><path d="m17 25 6-13 8 14-7-3-3 5Z" fill="#f8f5df"/><path d="m24 51 10-20 8-12 19 29-27 10Z" fill="#6e8474"/><path d="m37 28 5-9 7 11-7-3Z" fill="#e3e9d3"/>`,
  lower:
    tile("#c5d9a0", "#82926a") +
    `<path d="m18 32 16-10 16 8-15 8Z" fill="#d9cbae"/><path d="m18 32 17 6 15-8v8l-15 9-17-6Z" fill="#afa289"/><path d="M29 6v14m-6-6 6 7 6-7" stroke="#6d8b60" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  snow: `<path d="m5 48 20-37 11 20 8-10 17 27-26 10Z" fill="#acc2c3"/><path d="m10 39 15-28 11 20 8-10 13 20-12-3-7 6-10-7-7 6Z" fill="#f3f7eb"/><path d="m25 11 3 26 8-6Z" fill="#dcebe6"/><path d="M48 6v12m-6-9 12 6m0-6-12 6" stroke="#a7d0d6" stroke-width="1.5"/>`,
  volcano: `<path d="m5 49 15-15 5-19 14-2 7 22 14 14-25 10Z" fill="#827365"/><path d="m5 49 15-15 5-19 10 6-2 38Z" fill="#a49579"/><ellipse cx="32" cy="17" rx="9" ry="4" fill="#594f49"/><ellipse cx="32" cy="18" rx="6" ry="2" fill="#efb35a"/><path d="m34 21-3 10 4 9-4 9" stroke="#df9251" stroke-width="3" fill="none"/><g fill="#c8c9b8"><circle cx="32" cy="9" r="3"/><circle cx="37" cy="4" r="4"/></g>`,
  grass:
    tile() +
    `<g fill="url(#leaf)" stroke="#608540" stroke-width=".9"><path d="M17 42q-9-16-4-24 8 8 8 23M26 44q-7-22 0-31 5 10 4 30M34 44q1-20 10-25 1 12-7 25M40 44q5-11 12-11-2 8-10 13M24 43q-9-4-13-2 2 5 14 6"/></g><circle cx="44" cy="30" r="2" fill="#ffe596"/>`,
  forest:
    tile("#a1c96b", "#6a8b45") +
    tree(21, 27, 0.65) +
    tree(44, 27, 0.68) +
    tree(32, 20, 0.94) +
    `<circle cx="16" cy="44" r="2.6" fill="#e7bb6d"/>`,
  water: `<path d="M9 37q0-6 8-8l15-6 21 9q6 3 3 10L38 55q-5 2-10-1L13 46Z" fill="#589aab"/><path d="M9 35q1-5 8-7l15-6 21 9q6 3 2 7L38 49q-5 3-10 0L13 42Z" fill="url(#water)" stroke="#6cabae"/><path d="m15 36 10-6m15 12 9-5" stroke="#e6ffff" stroke-width="2" stroke-linecap="round"/><ellipse cx="28" cy="40" rx="7" ry="2.5" fill="none" stroke="#d9f7ef"/><path d="M34 8q-9 12-7 17 2 6 8 4 9-2-1-21Z" fill="#baf2ed" stroke="#6dafbe"/><path d="m32 18-1 5" stroke="white" stroke-width="2" stroke-linecap="round"/>`,
  rock: `<ellipse cx="32" cy="50" rx="26" ry="5" fill="#a4977a" opacity=".2"/><path d="m7 40 4-17 15-6 12 12-3 19-18 3Z" fill="#9c9584"/><path d="m11 23 15-6 9 11-15 6-13 6Z" fill="#c5bda8"/><path d="m20 34 15-6 3 1-3 19-15 4Z" fill="#aea38e"/><path d="m31 44 4-15 13-6 11 12-4 16-17 3Z" fill="#afa593"/><path d="m35 29 13-6 11 12-14 4-14 5Z" fill="#ded6c1"/><path d="m11 47 5-10 10 1 4 12-12 5Z" fill="#d5cbb4"/>`,
  path:
    tile("#d6bd92", "#a48c67") +
    `<g fill="#f5e2bb" stroke="#b59a75"><ellipse cx="23" cy="42" rx="7" ry="4"/><ellipse cx="38" cy="41" rx="6" ry="4"/><ellipse cx="31" cy="34" rx="6" ry="3.7"/><ellipse cx="43" cy="34" rx="4" ry="3"/><ellipse cx="34" cy="47" rx="5.8" ry="3"/></g>`,
  bare:
    tile("#ebc58b", "#bd925e") +
    `<path d="m17 39 10-4m12 10 7-3" stroke="#f9e0a7" stroke-width="2" stroke-linecap="round"/><g fill="#cba16c"><circle cx="34" cy="35" r="1.2"/><circle cx="23" cy="45" r="1"/><circle cx="45" cy="39" r="1"/></g>`,
  leaf: `<path d="M15 49Q5 17 48 9q12 39-20 39L15 56" fill="url(#leaf)" stroke="#6e8d46" stroke-width="2"/><path d="m15 49 24-27m-15 8 1 9 11 1" stroke="#e5edb3" stroke-width="2" fill="none"/>`,
  paw: `<g fill="#6f8654"><ellipse cx="33" cy="41" rx="16" ry="12"/><ellipse cx="14" cy="27" rx="6" ry="8" transform="rotate(-30 14 27)"/><ellipse cx="27" cy="16" rx="6" ry="8"/><ellipse cx="42" cy="17" rx="6" ry="8"/><ellipse cx="53" cy="29" rx="6" ry="8" transform="rotate(25 53 29)"/></g>`,
  residents: `<circle cx="32" cy="20" r="11" fill="#8b9d70"/><path d="M13 54v-9q0-15 19-15t19 15v9Z" fill="#6f8654"/>`,
  overview: `<circle cx="28" cy="27" r="17" fill="none" stroke="#73855c" stroke-width="5"/><path d="m41 40 14 14" stroke="#73855c" stroke-width="6" stroke-linecap="round"/><path d="m21 26 6-6 9 8-8 7Z" fill="#b8c995"/>`,
  camera: `<path d="m22 16 4-7h14l4 7h10q4 0 4 5v29H6V21q0-5 5-5Z" fill="#8eaa83" stroke="#58775e" stroke-width="2"/><circle cx="32" cy="34" r="13" fill="#f5efd9"/><circle cx="32" cy="34" r="8" fill="#7ba8aa"/><circle cx="29" cy="31" r="3" fill="#d6f2df"/><path d="M12 22h9" stroke="#e9e9c2" stroke-width="3"/>`,
  book: `<path d="M12 10h36v46H12q-5 0-5-6V16q0-6 5-6Z" fill="#95aa70" stroke="#61774b" stroke-width="2"/><path d="M15 10v46m8-30h17M23 34h12" stroke="#f7efcc" stroke-width="3"/><path d="M40 10h8v19l-4-4-4 4Z" fill="#ddaa67"/>`,
  sun: `<g stroke="#c8a15c" stroke-width="3" stroke-linecap="round"><circle cx="32" cy="32" r="13" fill="#f4cd78"/><path d="M32 5v6m0 42v6M5 32h6m42 0h6M12 12l5 5m30 30 5 5m0-40-5 5M17 47l-5 5"/></g>`,
  sunset: `<path d="M6 44h52M13 51h38" stroke="#b19869" stroke-width="3" stroke-linecap="round"/><path d="M15 39a17 17 0 0 1 34 0Z" fill="#e6a165"/><path d="M32 10v7M9 25l7 3m39-3-7 3" stroke="#d7aa63" stroke-width="3"/>`,
  moon: `<path d="M39 7Q20 27 45 44 24 58 12 37 1 16 25 8Z" fill="#bdc990" stroke="#83946c" stroke-width="1.5"/><path d="m47 13 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#e6be70"/>`,
  cycle: `<path d="M50 24A20 20 0 0 0 14 19L8 28m6 12a20 20 0 0 0 36 5l6-9" stroke="#83976c" stroke-width="4" fill="none" stroke-linecap="round"/><path d="m7 15 1 13 13-2m35 23V36l-13 2" stroke="#83976c" stroke-width="4" fill="none"/>`,
};
export function icon(name: string) {
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="leaf" x2="80%" y2="100%"><stop stop-color="#bfd975"/><stop offset="1" stop-color="#548c47"/></linearGradient><linearGradient id="water" x2="30%" y2="100%"><stop stop-color="#b3ece4"/><stop offset="1" stop-color="#69bbd2"/></linearGradient></defs>${bodies[name] ?? bodies.leaf}</svg>`;
}
export function installIcons() {
  document
    .querySelectorAll<HTMLElement>("[data-icon]")
    .forEach((e) => (e.innerHTML = icon(e.dataset.icon!)));
}
