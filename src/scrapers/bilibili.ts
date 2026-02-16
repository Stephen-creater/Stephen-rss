import { createHash } from 'crypto';
import { chromium } from 'playwright';
import type { IScraper, RawContentItem, SourceTarget } from '../types.js';
import { logger } from '../utils/logger.js';
import { retry } from '../utils/retry.js';

// WBI signing mixin table (Bilibili's obfuscation)
const MIXIN_KEY_ENC_TAB = [
  46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,
  33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,
  61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,
  36,20,34,44,52,
];

export class BilibiliScraper implements IScraper {
  platform = 'bilibili';
  private imgKey = '';
  private subKey = '';

  async scrape(targets: SourceTarget[]): Promise<RawContentItem[]> {
    const results: RawContentItem[] = [];
    for (const target of targets) {
      try {
        const items = await this.scrapeWithFallback(target);
        results.push(...items);
      } catch (err) {
        logger.error({ err, handle: target.handle }, 'Bilibili scrape failed');
      }
    }
    return results;
  }

  private async scrapeWithFallback(target: SourceTarget): Promise<RawContentItem[]> {
    try {
      return await retry(() => this.viaAPI(target), {
        retries: 2, delayMs: 2000, label: `bilibili:api:${target.handle}`,
      });
    } catch {
      logger.warn({ handle: target.handle }, 'Bilibili API failed, trying Playwright...');
      return this.viaPlaywright(target);
    }
  }

  // --- WBI key refresh ---
  private async refreshWbiKeys(): Promise<void> {
    if (this.imgKey && this.subKey) return;
    const resp = await fetch('https://api.bilibili.com/x/web-interface/nav', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
    });
    const json = await resp.json() as any;
    const wbiImg = json.data?.wbi_img;
    if (!wbiImg) throw new Error('Failed to get WBI keys');
    this.imgKey = wbiImg.img_url.split('/').pop()!.split('.')[0];
    this.subKey = wbiImg.sub_url.split('/').pop()!.split('.')[0];
  }

  private getMixinKey(): string {
    const raw = this.imgKey + this.subKey;
    return MIXIN_KEY_ENC_TAB.map((i) => raw[i]).join('').slice(0, 32);
  }

  private signParams(params: Record<string, string>): string {
    const mixinKey = this.getMixinKey();
    const wts = Math.floor(Date.now() / 1000).toString();
    params['wts'] = wts;
    const sorted = Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');
    const wrid = createHash('md5').update(sorted + mixinKey).digest('hex');
    return `${sorted}&w_rid=${wrid}`;
  }

  // --- API strategy ---
  private async viaAPI(target: SourceTarget): Promise<RawContentItem[]> {
    await this.refreshWbiKeys();
    const query = this.signParams({ mid: target.handle, ps: '20', pn: '1' });
    const url = `https://api.bilibili.com/x/space/wbi/arc/search?${query}`;
    logger.info({ handle: target.handle }, 'Fetching Bilibili API...');

    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'Referer': 'https://www.bilibili.com/',
      },
      signal: AbortSignal.timeout(15000),
    });
    const json = await resp.json() as any;
    if (json.code !== 0) throw new Error(`Bilibili API error: ${json.message}`);

    const vlist = json.data?.list?.vlist ?? [];
    return vlist.map((v: any) => ({
      id: `bl-${v.bvid}`,
      platform: 'bilibili' as const,
      author: target.name,
      authorHandle: target.handle,
      content: `${v.title}\n\n${v.description ?? ''}`.trim(),
      url: `https://www.bilibili.com/video/${v.bvid}`,
      publishedAt: new Date(v.created * 1000),
      mediaType: 'video' as const,
      engagement: { views: v.play, likes: v.like },
    }));
  }

  // --- Playwright fallback ---
  private async viaPlaywright(target: SourceTarget): Promise<RawContentItem[]> {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(`https://space.bilibili.com/${target.handle}/video`, {
        waitUntil: 'domcontentloaded', timeout: 15000,
      });
      await page.waitForSelector('.small-item', { timeout: 8000 }).catch(() => {});

      const videos = await page.$$eval('.small-item', (items) =>
        items.slice(0, 20).map((el) => ({
          title: el.querySelector('.title')?.textContent?.trim() ?? '',
          href: el.querySelector('a')?.getAttribute('href') ?? '',
          play: el.querySelector('.play-text')?.textContent?.trim() ?? '',
        })),
      );

      return videos.filter((v) => v.title).map((v) => ({
        id: `bl-${v.href.split('/').pop() ?? Date.now()}`,
        platform: 'bilibili' as const,
        author: target.name,
        authorHandle: target.handle,
        content: v.title,
        url: v.href.startsWith('http') ? v.href : `https:${v.href}`,
        publishedAt: new Date(),
        mediaType: 'video' as const,
      }));
    } finally {
      await browser.close();
    }
  }
}
