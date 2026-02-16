import type { RawContentItem, FilteredItem } from '../types.js';
import { getClient } from './client.js';
import { logger } from '../utils/logger.js';

export async function filterContent(
  items: RawContentItem[],
  opts: { model?: string; threshold?: number } = {},
): Promise<FilteredItem[]> {
  const { model = 'claude-sonnet-4-20250514', threshold = 40 } = opts;
  if (items.length === 0) return [];

  const client = getClient();
  const batchSize = 20;
  const results: FilteredItem[] = [];

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const prompt = buildFilterPrompt(batch);

    logger.info({ batch: Math.floor(i / batchSize) + 1, size: batch.length }, 'Filtering batch...');

    const resp = await client.messages.create({
      model,
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = resp.content[0]?.type === 'text' ? resp.content[0].text : '';
    const scores = parseScores(text);

    for (const item of batch) {
      const score = scores.find((s) => s.id === item.id);
      results.push({
        ...item,
        qualityScore: score?.score ?? 50,
        filterReason: score?.reason ?? 'No score returned',
        kept: (score?.score ?? 50) >= threshold,
      });
    }
  }

  const kept = results.filter((r) => r.kept);
  logger.info({ total: results.length, kept: kept.length, dropped: results.length - kept.length }, 'Filtering complete');
  return results;
}

function buildFilterPrompt(items: RawContentItem[]): string {
  const itemList = items.map((item, i) => (
    `[${i + 1}] id="${item.id}" platform=${item.platform} author=@${item.authorHandle}\n` +
    `内容: ${item.content.slice(0, 500)}`
  )).join('\n\n');

  return `你是一个 AI 行业内容质量评估专家。请对以下内容逐条评分 (0-100)。

评分标准:
- 90-100: 重大技术突破、新模型发布、权威人物的深度技术分析
- 70-89: 有价值的技术讨论、工具发布、行业趋势分析
- 40-69: 一般性 AI 新闻、转发评论、简短观点
- 0-39: 点击诱饵、情绪化谩骂、低质量 AI 生成的重复内容、与 AI 无关的内容

请严格以 JSON 数组格式返回，不要包含其他文字:
[{"id": "...", "score": 85, "reason": "..."}]

待评估内容:

${itemList}`;
}

function parseScores(text: string): Array<{ id: string; score: number; reason: string }> {
  try {
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return [];
    return JSON.parse(match[0]);
  } catch {
    logger.warn('Failed to parse filter scores');
    return [];
  }
}
