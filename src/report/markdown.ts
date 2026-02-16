import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { DailyReport } from '../types.js';
import { logger } from '../utils/logger.js';

export function generateMarkdown(report: DailyReport): string {
  const { stats } = report;
  const platformStr = Object.entries(stats.platformBreakdown)
    .map(([k, v]) => `${k} (${v})`)
    .join(', ');

  let md = `# ZenFeed 每日决策内参 — ${report.date}\n\n`;
  md += `> ${stats.totalScraped} 条抓取 | ${stats.afterFilter} 条通过过滤 | ${stats.insightCount} 条洞察\n`;
  md += `> 来源: ${platformStr}\n\n---\n\n`;

  for (let i = 0; i < report.insights.length; i++) {
    const insight = report.insights[i];
    md += `## ${i + 1}. ${insight.title}\n\n`;
    md += `**概要**: ${insight.summary}\n\n`;
    md += `**为什么重要 (产品/架构影响)**:\n${insight.whyItMatters}\n\n`;
    md += `**我的机会 (落地场景)**:\n${insight.myOpportunity}\n\n`;

    if (insight.sources.length > 0) {
      md += `**信息源**:\n`;
      for (const src of insight.sources) {
        const preview = src.content.slice(0, 100).replace(/\n/g, ' ');
        md += `- [@${src.authorHandle}](${src.url}) — "${preview}..."\n`;
      }
      md += '\n';
    }

    md += `**标签**: ${insight.tags.map((t) => `\`${t}\``).join(' ')}\n\n---\n\n`;
  }

  return md;
}

export function saveReport(report: DailyReport, outputDir: string): string {
  mkdirSync(outputDir, { recursive: true });
  const md = generateMarkdown(report);
  const filePath = join(outputDir, `zenfeed-${report.date}.md`);
  writeFileSync(filePath, md, 'utf-8');
  logger.info({ filePath }, '报告已保存');
  return filePath;
}
