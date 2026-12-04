import fs from "node:fs";
fs.mkdirSync(new URL("../work/", import.meta.url), { recursive: true });
