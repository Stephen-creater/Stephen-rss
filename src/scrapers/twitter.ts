import * as cheerio from 'cheerio';
import { chromium, type Browser } from 'playwright';
import type { IScraper, RawContentItem, SourceTarget } from '../types.js';
import { logger } from '../utils/logger.js';
import { retry } from '../utils/retry.js';

// 默认只保留最近 30 天的推文
const DEFAULT_MAX_AGE_DAYS = 30;

export class TwitterScraper implements IScraper {
  platform = 'twitter';
  private maxAgeDays: number;

  constructor(opts: { maxAgeDays?: number } = {}) {
    this.maxAgeDays = opts.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  }

  async scrape(targets: SourceTarget[]): Promise<RawContentItem[]> {
    const results: RawContentItem[] = [];
    for (const target of targets) {
      const items = await this.scrapeWithFallback(target);
      results.push(...items);
    }
    return results;
  }

  private async scrapeWithFallback(target: SourceTarget): Promise<RawContentItem[]> {
    const strategies: Array<{ name: string; fn: () => Promise<RawContentItem[]> }> = [
      { name: 'playwright', fn: () => this.viaPlaywright(target) },
      { name: 'rss-bridge', fn: () => this.viaRSSBridge(target) },
    ];

    for (const strategy of strategies) {
      try {
        logger.info({ handle: target.handle, strategy: strategy.name }, 'Trying strategy...');
        const items = await retry(() => strategy.fn(), {
          retries: 2, delayMs: 2000, label: `twitter:${strategy.name}:${target.handle}`,
        });
        if (items.length > 0) {
          logger.info({ handle: target.handle, strategy: strategy.name, count: items.length }, 'Strategy succeeded');
          return items;
        }
      } catch (err) {
        logger.warn({ err, handle: target.handle, strategy: strategy.name }, 'Strategy failed');
      }
    }

    logger.error({ handle: target.handle }, 'All Twitter strategies failed');
    return [];
  }

  // 过滤掉超过 maxAgeDays 的旧推文（置顶推文等）
  private filterRecent(items: RawContentItem[]): RawContentItem[] {
    const cutoff = Date.now() - this.maxAgeDays * 24 * 60 * 60 * 1000;
    if (items.length > 0) {
      const dates = items.map((i) => i.publishedAt.getTime()).sort((a, b) => b - a);
      const newest = new Date(dates[0]).toISOString().slice(0, 10);
      const oldest = new Date(dates[dates.length - 1]).toISOString().slice(0, 10);
      logger.info({ newest, oldest, count: items.length }, 'Tweet date range');
    }
    const recent = items.filter((item) => item.publishedAt.getTime() > cutoff);
    if (recent.length < items.length) {
      logger.info({ total: items.length, recent: recent.length, maxAgeDays: this.maxAgeDays }, 'Filtered old tweets');
    }
    return recent;
  }

  // --- Strategy 1: Playwright DOM extraction (primary) ---
  private async viaPlaywright(target: SourceTarget): Promise<RawContentItem[]> {
    let browser: Browser | null = null;
    try {
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        viewport: { width: 1280, height: 900 },
      });
      const page = await context.newPage();

      // PLAYWRIGHT_BODY
      await page.goto(`https://x.com/${target.handle}`, { waitUntil: 'domcontentloaded', timeout: 20000 });

      // Wait for tweet articles to render
      await page.waitForSelector('article[data-testid="tweet"]', { timeout: 10000 }).catch(() => {});

      // Dismiss login wall / cookie banners if present
      await page.evaluate(() => {
        // Remove overlay layers that block scrolling
        document.querySelectorAll('[role="dialog"]').forEach((el) => (el as HTMLElement).remove());
        document.querySelectorAll('[data-testid="sheetDialog"]').forEach((el) => (el as HTMLElement).remove());
        // Re-enable scrolling on body
        document.body.style.overflow = 'auto';
        document.documentElement.style.overflow = 'auto';
      });

      // Scroll down multiple times to load more tweets beyond pinned ones
      for (let i = 0; i < 5; i++) {
        await page.evaluate(() => window.scrollBy(0, 1000));
        await page.waitForTimeout(800);
      }

      const tweets = await page.$$eval('article[data-testid="tweet"]', (articles) => {
        return articles.slice(0, 15).map((article) => {
          const textEl = article.querySelector('[data-testid="tweetText"]');
          const text = textEl?.textContent?.trim() ?? '';
          const timeEl = article.querySelector('time');
          const datetime = timeEl?.getAttribute('datetime') ?? '';
          const linkEl = timeEl?.closest('a');
          const href = linkEl?.getAttribute('href') ?? '';
          return { text, datetime, href };
        });
      });

      const items: RawContentItem[] = [];
      for (const tw of tweets) {
        if (!tw.text) continue;
        const statusMatch = tw.href.match(/\/status\/(\d+)/);
        const tweetId = statusMatch?.[1] ?? Date.now().toString();
        items.push({
          id: `tw-${tweetId}`,
          platform: 'twitter' as const,
          author: target.name,
          authorHandle: target.handle,
          content: tw.text,
          url: `https://x.com${tw.href}`,
          publishedAt: tw.datetime ? new Date(tw.datetime) : new Date(),
          mediaType: 'text' as const,
        });
      }
      return this.filterRecent(items);
    } finally {
      await browser?.close();
    }
  }

  // --- Strategy 2: RSS Bridge (fallback) ---
  private async viaRSSBridge(target: SourceTarget): Promise<RawContentItem[]> {
    const bridges = [
      `https://rsshub.app/twitter/user/${target.handle}`,
      `https://nitter.privacydev.net/${target.handle}/rss`,
    ];

    for (const bridgeUrl of bridges) {
      try {
        const resp = await fetch(bridgeUrl, {
          headers: { 'User-Agent': 'ZenFeed/0.1' },
          signal: AbortSignal.timeout(10000),
        });
        if (!resp.ok) continue;
        const text = await resp.text();
        const items = this.parseRSSFeed(text, target);
        if (items.length > 0) return this.filterRecent(items);
      } catch {
        continue;
      }
    }
    return [];
  }

  private parseRSSFeed(xml: string, target: SourceTarget): RawContentItem[] {
    const $ = cheerio.load(xml, { xmlMode: true });
    const items: RawContentItem[] = [];

    $('item').each((_, el) => {
      const title = $(el).find('title').text().trim();
      const link = $(el).find('link').text().trim();
      const description = $(el).find('description').text().trim();
      const pubDate = $(el).find('pubDate').text().trim();
      const content = description || title;
      if (!content) return;

      const statusMatch = link.match(/\/status\/(\d+)/);
      const tweetId = statusMatch?.[1] ?? Date.now().toString();

      items.push({
        id: `tw-${tweetId}`,
        platform: 'twitter',
        author: target.name,
        authorHandle: target.handle,
        content: this.parseTweetText(content),
        url: link || `https://x.com/${target.handle}`,
        publishedAt: pubDate ? new Date(pubDate) : new Date(),
        mediaType: 'text',
      });
    });

    return items;
  }

  private parseTweetText(html: string): string {
    const $ = cheerio.load(html);
    return $.text().trim();
  }
}
