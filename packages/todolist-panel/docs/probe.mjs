import { createRequire } from "node:module";
import path from "node:path";
const profile = path.join(process.env.USERPROFILE, ".dsh", "profiles", "desktop");
const require = createRequire(path.join(profile, "package.json"));
const { chromium } = require("playwright");
const browser = await chromium.launch({ executablePath: path.join(process.env.USERPROFILE, "AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe") });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
await page.goto("file:///D:/BD_work/TODOLIST/design/todolist-panel/mockup.html");
const r = await page.evaluate(() => {
  const chat = document.querySelector("#s3 .chat");
  const cs = getComputedStyle(chat);
  return {
    chatH: chat.getBoundingClientRect().height,
    display: cs.display, dir: cs.flexDirection, gap: cs.gap, justify: cs.justifyContent, align: cs.alignItems,
    kids: [...chat.children].map(k => ({ cls: k.className, h: Math.round(k.getBoundingClientRect().height), top: Math.round(k.getBoundingClientRect().top) })),
  };
});
console.log(JSON.stringify(r, null, 1));
await browser.close();
