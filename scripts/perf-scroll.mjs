import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const landingUrl = process.env.PERF_BASE_URL || 'http://localhost:5173/';

async function measureScroll(page, cpuRate) {
  await page.goto(landingUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.locator('.dh-story__beat').first().waitFor();
  await page.mouse.move(700, 450);
  await page.waitForTimeout(1500);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
  const metrics = await page.evaluate(async () => {
    const frameIntervals = [];
    const longTasks = [];
    let previousFrame;
    let recording = true;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push(entry.duration);
    });
    observer.observe({ type: 'longtask' });
    document.documentElement.style.scrollBehavior = 'auto';

    const recordFrame = (time) => {
      if (!recording) return;
      if (previousFrame !== undefined) frameIntervals.push(time - previousFrame);
      previousFrame = time;
      window.requestAnimationFrame(recordFrame);
    };
    window.requestAnimationFrame(recordFrame);

    const scrollStartedAt = performance.now();
    for (let step = 1; step <= 120; step += 1) {
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo(0, maxScroll * step / 120);
      const delay = Math.max(0, scrollStartedAt + step * 50 - performance.now());
      if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, maxScroll);
    const scrollDurationMs = performance.now() - scrollStartedAt;

    recording = false;
    observer.disconnect();
    frameIntervals.sort((left, right) => left - right);
    const p95Index = Math.max(0, Math.ceil(frameIntervals.length * 0.95) - 1);
    return {
      frameCount: frameIntervals.length,
      p95FrameIntervalMs: frameIntervals[p95Index] || 0,
      droppedFramePercent: frameIntervals.length
        ? frameIntervals.filter((interval) => interval > 24).length / frameIntervals.length * 100
        : 0,
      longestTaskMs: Math.max(0, ...longTasks),
      longTaskCount: longTasks.length,
      reachedBottom: Math.abs(maxScroll - window.scrollY) < 2,
      scrollDurationMs,
    };
  });
  await cdp.detach();

  assert.ok(metrics.frameCount > 0, `No animation frames recorded at ${cpuRate}× CPU`);
  assert.ok(metrics.reachedBottom, `Scroll did not reach the bottom at ${cpuRate}× CPU`);
  assert.ok(Math.abs(metrics.scrollDurationMs - 6000) <= 250, `Scroll duration was not six seconds at ${cpuRate}× CPU`);
  assert.ok(metrics.longestTaskMs <= 100, `Long task exceeded 100 ms at ${cpuRate}× CPU`);
  assert.ok(metrics.p95FrameIntervalMs <= (cpuRate === 4 ? 24 : 17), `p95 frame interval too high at ${cpuRate}× CPU`);
  if (cpuRate === 4) {
    assert.ok(metrics.droppedFramePercent <= 5, 'More than 5% of throttled frames were dropped');
  }
  return metrics;
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const throttled = await measureScroll(page, 4);
  const unthrottled = await measureScroll(page, 1);
  console.log(JSON.stringify({ throttled, unthrottled }, null, 2));
  await context.close();
} finally {
  await browser.close();
}
