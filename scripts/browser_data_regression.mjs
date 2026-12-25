import { writeFileSync, readFileSync } from 'node:fs';
import { browserDataRegression } from './lib/browser-data-regression.mjs';
import { prepareDataFiles, cleanupDataFiles, validateDataTarget } from './lib/browser-data-files.mjs';

if (process.argv.includes('--print-suite')) {
  console.log(`(${browserDataRegression.toString()})`);
} else if (process.argv.includes('--prepare-files')) {
  console.log(JSON.stringify(prepareDataFiles(JSON.parse(readFileSync(process.argv.at(-1), 'utf8')))));
} else if (process.argv.includes('--cleanup-files')) {
  cleanupDataFiles(JSON.parse(readFileSync(process.argv.at(-1), 'utf8')));
} else {
  let browser, pages = [], files;
  try {
    const url = validateDataTarget(process.env.DSH_URL || '');
    const endpoint = process.env.BROWSER_CDP_URL || 'http://127.0.0.1:9222';
    validateDataTarget(endpoint.endsWith('/') ? endpoint : endpoint + '/');
    let chromium;
    try { ({ chromium } = await import('playwright')); }
    catch { throw new Error('当前环境未提供 playwright。可在已有 Playwright 环境运行，或用 --print-suite 在内置浏览器执行；脚本不会安装软件或另启 DSH。'); }
    browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    if (!context) throw new Error('CDP 未提供浏览器上下文');
    // Create new pages only; never commandeer or clear an existing user page.
    const page = await context.newPage(), second = await context.newPage(); pages = [page, second];
    await page.goto(url); await second.goto(url);
    const sessions = new Map();
    for (const tab of pages) sessions.set(tab, await context.newCDPSession(tab));
    const evaluate = async (tab, fn, arg) => {
      const result = await sessions.get(tab).send('Runtime.evaluate', { expression: `(${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})`, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const reload = async tab => {
      await sessions.get(tab).send('Runtime.evaluate', { expression: '(getEventListeners(window).beforeunload||[]).forEach(x=>window.removeEventListener("beforeunload",x.listener,x.useCapture))', includeCommandLineAPI: true });
      await tab.reload();
    };
    const wrap = tab => ({ playwright: tab });
    const a = wrap(page), b = wrap(second);
    const run = browserDataRegression({ page: a, second: b,
      evaluate: (tab, fn, arg) => evaluate(tab.playwright, fn, arg), reload: tab => reload(tab.playwright) });
    let step = await run.next();
    while (!step.done) {
      if (step.value.type === 'files') {
        try { const disk = prepareDataFiles(step.value); files = disk.files; step = await run.next(disk); }
        catch (error) { step = await run.throw(error); }
      }
      else if (step.value.type === 'cleanup-files') {
        try { cleanupDataFiles(files); files = null; step = await run.next(); }
        catch (error) { await run.next(); throw error; }
      }
      else throw new Error('未知验收检查点');
    }
    writeFileSync(process.env.BROWSER_DATA_REPORT || 'browser-data-regression-snapshot.json', JSON.stringify(step.value, null, 2));
    console.log(JSON.stringify(step.value, null, 2));
    if (!step.value.ok) process.exitCode = 1;
  } catch (error) { console.error('数据浏览器回归未通过：' + error.message); process.exitCode = 1; }
  finally {
    if (files) { try { cleanupDataFiles(files); } catch (error) { console.error(error.message); process.exitCode = 1; } }
    for (const page of pages) await page.close().catch(() => {});
    await browser?.close();
  }
}
