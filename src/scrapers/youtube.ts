import { XMLParser } from 'fast-xml-parser';
import type { IScraper, RawContentItem, SourceTarget } from '../types.js';
import { logger } from '../utils/logger.js';
import { retry } from '../utils/retry.js';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

export class YouTubeScraper implements IScraper {
  platform = 'youtube';

  async scrape(targets: SourceTarget[]): Promise<RawContentItem[]> {
    const results: RawContentItem[] = [];
    for (const target of targets) {
      try {
        const items = await retry(() => this.fetchFeed(target), {
          retries: 2, delayMs: 2000, label: `youtube:${target.handle}`,
        });
        results.push(...items);
      } catch (err) {
        logger.error({ err, handle: target.handle }, 'YouTube scrape failed');
      }
    }
    return results;
  }

  private async fetchFeed(target: SourceTarget): Promise<RawContentItem[]> {
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${target.handle}`;
    logger.info({ handle: target.handle, url: feedUrl }, 'Fetching YouTube RSS...');

    const resp = await fetch(feedUrl, {
      headers: { 'User-Agent': 'ZenFeed/0.1' },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) throw new Error(`YouTube RSS returned ${resp.status}`);

    const xml = await resp.text();
    const parsed = parser.parse(xml);
    const entries = parsed.feed?.entry ?? [];
    const list = Array.isArray(entries) ? entries : [entries];

    return list.map((entry: any) => ({
      id: `yt-${entry['yt:videoId']}`,
      platform: 'youtube' as const,
      author: target.name,
      authorHandle: target.handle,
      content: `${entry.title ?? ''}\n\n${entry['media:group']?.['media:description'] ?? ''}`.trim(),
      url: entry.link?.['@_href'] ?? `https://youtube.com/watch?v=${entry['yt:videoId']}`,
      publishedAt: new Date(entry.published),
      mediaType: 'video' as const,
    }));
  }
}
