import { Command } from 'commander';
import { loadConfig } from './config.js';
import { TwitterScraper } from './scrapers/twitter.js';
import { YouTubeScraper } from './scrapers/youtube.js';
import { BilibiliScraper } from './scrapers/bilibili.js';
import { SeenStore } from './store/seen.js';
import { filterContent } from './ai/filter.js';
import { synthesize } from './ai/synthesize.js';
import { saveReport } from './report/markdown.js';
import { logger } from './utils/logger.js';
import type { SourceTarget, RawContentItem, DailyReport } from './types.js';

const program = new Command();

program
  .name('zenfeed')
  .description('ZenFeed Agent — AI 行业深度洞察聚合器')
  .version('0.1.0');

program
  .command('test-source <platform> <handle>')
  .description('测试抓取单个信息源')
  .action(async (platform: string, handle: string) => {
    const target: SourceTarget = { platform, name: handle, handle, priority: 'high' };
    logger.info({ platform, handle }, '开始测试抓取...');

    const scraper = getScraper(platform);
    if (!scraper) { logger.error(`不支持的平台: ${platform}`); process.exit(1); }

    const items = await scraper.scrape([target]);
    if (items.length === 0) {
      logger.warn('未抓取到任何内容');
    } else {
      logger.info(`成功抓取 ${items.length} 条内容:\n`);
      for (const item of items.slice(0, 10)) {
        console.log(`--- [${item.publishedAt.toISOString()}] ---`);
        console.log(`内容: ${item.content.slice(0, 200)}${item.content.length > 200 ? '...' : ''}`);
        console.log(`链接: ${item.url}`);
        console.log();
      }
    }
  });

program
  .command('run')
  .description('执行完整管线: 抓取 → 过滤 → 合成 → 报告')
  .option('--platforms <platforms>', '逗号分隔的平台列表', 'twitter,youtube,bilibili')
  .option('--dry-run', '仅抓取和过滤，跳过合成')
  .option('--quality-threshold <n>', '最低质量分 (0-100)', '40')
  .action(async (opts) => {
    const config = loadConfig();
    const platforms = (opts.platforms as string).split(',').map((s: string) => s.trim());
    const threshold = Number(opts.qualityThreshold);
    const today = new Date().toISOString().slice(0, 10);

    logger.info({ platforms, threshold, date: today }, 'ZenFeed Agent 启动');

    // Step 1: Scrape
    const allItems: RawContentItem[] = [];
    for (const platform of platforms) {
      const scraper = getScraper(platform);
      if (!scraper) { logger.warn(`跳过不支持的平台: ${platform}`); continue; }
      const sources = (config.sources as any)[platform] as SourceTarget[] ?? [];
      if (sources.length === 0) { logger.warn(`${platform} 无配置源`); continue; }
      logger.info({ platform, sources: sources.length }, '开始抓取...');
      const items = await scraper.scrape(sources);
      allItems.push(...items);
    }
    logger.info({ total: allItems.length }, '抓取完成');

    // Step 2: Dedup
    const store = new SeenStore();
    const newItems = store.filterNew(allItems);
    store.persist();
    logger.info({ new: newItems.length, deduped: allItems.length - newItems.length }, '去重完成');

    if (newItems.length === 0) { logger.info('无新内容，退出'); return; }

    // Step 3: AI Filter
    const filtered = await filterContent(newItems, { model: config.settings.filterModel, threshold });
    const kept = filtered.filter((i) => i.kept);
    logger.info({ kept: kept.length, dropped: filtered.length - kept.length }, '过滤完成');

    if (opts.dryRun) {
      console.log('\n=== Dry Run 结果 ===\n');
      for (const item of kept) {
        console.log(`[${item.qualityScore}] @${item.authorHandle}: ${item.content.slice(0, 120)}...`);
      }
      return;
    }

    // Step 4: Synthesize
    const insights = await synthesize(filtered, { model: config.settings.synthesisModel });
    logger.info({ insights: insights.length }, '合成完成');

    // Step 5: Report
    const platformBreakdown: Record<string, number> = {};
    for (const item of allItems) {
      platformBreakdown[item.platform] = (platformBreakdown[item.platform] ?? 0) + 1;
    }
    const report: DailyReport = {
      date: today,
      generatedAt: new Date(),
      insights,
      stats: {
        totalScraped: allItems.length,
        afterFilter: kept.length,
        insightCount: insights.length,
        platformBreakdown,
      },
    };
    const filePath = saveReport(report, config.settings.outputDir);
    console.log(`\n✅ 报告已生成: ${filePath}`);
  });

program.parse();

function getScraper(platform: string) {
  switch (platform) {
    case 'twitter': return new TwitterScraper();
    case 'youtube': return new YouTubeScraper();
    case 'bilibili': return new BilibiliScraper();
    default: return null;
  }
}
