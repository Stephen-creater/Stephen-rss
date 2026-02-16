import type { FilteredItem, SynthesizedInsight } from '../types.js';
import { getClient } from './client.js';
import { logger } from '../utils/logger.js';

export async function synthesize(
  items: FilteredItem[],
  opts: { model?: string } = {},
): Promise<SynthesizedInsight[]> {
  const { model = 'claude-sonnet-4-5-20250929' } = opts;
  const kept = items.filter((i) => i.kept);
  if (kept.length === 0) return [];

  const client = getClient();

  const itemList = kept.map((item, i) => (
    `[${i + 1}] id="${item.id}" platform=${item.platform} author=@${item.authorHandle} score=${item.qualityScore}\n` +
    `内容: ${item.content.slice(0, 600)}\n` +
    `链接: ${item.url}`
  )).join('\n\n');

  const prompt = `你是一位资深 AI 产品经理/架构师。请分析以下 AI 行业动态，将相关内容聚类后生成 PM 视角的深度洞察。

要求:
1. 将内容按主题聚类 (3-8 个主题)
2. 每个主题生成一条洞察，包含:
   - title: 一句话标题 (不要标题党)
   - summary: 2-3 句话概述发生了什么
   - whyItMatters: 产品/架构影响分析
   - myOpportunity: 具体落地场景
   - sourceIds: 引用的内容 id 列表
   - tags: 3-5 个分类标签

请用 \`\`\`json 代码块包裹你的 JSON 输出。

极其重要的格式要求:
- JSON 字符串值中绝对不要使用双引号 (")，用单引号 (') 代替
- 字符串中的换行用 \\n 表示
- 输出格式为 {"insights": [...]} 对象

待分析内容:

${itemList}`;

  logger.info({ itemCount: kept.length }, 'Synthesizing PM insights...');

  const resp = await client.messages.create({
    model,
    max_tokens: 16384,
    messages: [{ role: 'user', content: prompt }],
  });

  let text = resp.content[0]?.type === 'text' ? resp.content[0].text : '';
  logger.info({ stopReason: resp.stop_reason }, 'Synthesis API response received');

  // If truncated, request continuation
  if (resp.stop_reason === 'max_tokens') {
    logger.warn('Synthesis response truncated, requesting continuation...');
    const contResp = await client.messages.create({
      model,
      max_tokens: 8192,
      messages: [
        { role: 'user', content: prompt },
        { role: 'assistant', content: text },
        { role: 'user', content: '请继续输出，从你上次中断的地方接着写，直到 JSON 数组完整闭合。' },
      ],
    });
    const contText = contResp.content[0]?.type === 'text' ? contResp.content[0].text : '';
    text += contText;
  }

  return parseInsights(text, kept);
}

function parseInsights(text: string, items: FilteredItem[]): SynthesizedInsight[] {
  // Try extracting from ```json code block first
  const codeBlockMatch = text.match(/```json\s*([\s\S]*?)```/);
  const jsonStr = codeBlockMatch?.[1]?.trim() ?? text;

  // Multi-pass parse attempts
  const candidates = [jsonStr, repairJson(jsonStr)];

  for (const candidate of candidates) {
    try {
      let raw: any[];
      const parsed = JSON.parse(candidate);

      // Support both {"insights": [...]} and direct [...]
      if (Array.isArray(parsed)) {
        raw = parsed;
      } else if (parsed.insights && Array.isArray(parsed.insights)) {
        raw = parsed.insights;
      } else {
        continue;
      }

      return raw.map((r: any) => ({
        title: r.title ?? '',
        summary: r.summary ?? '',
        whyItMatters: r.whyItMatters ?? r.why_it_matters ?? '',
        myOpportunity: r.myOpportunity ?? r.my_opportunity ?? '',
        sources: (r.sourceIds ?? r.source_ids ?? [])
          .map((id: string) => items.find((i) => i.id === id))
          .filter((i: any): i is FilteredItem => !!i),
        tags: r.tags ?? [],
      }));
    } catch {
      continue;
    }
  }

  // Fallback: try to find just the array
  const arrayMatch = jsonStr.match(/\[[\s\S]*\]/);
  if (arrayMatch) {
    for (const candidate of [arrayMatch[0], repairJson(arrayMatch[0])]) {
      try {
        const raw = JSON.parse(candidate) as any[];
        return raw.map((r: any) => ({
          title: r.title ?? '',
          summary: r.summary ?? '',
          whyItMatters: r.whyItMatters ?? r.why_it_matters ?? '',
          myOpportunity: r.myOpportunity ?? r.my_opportunity ?? '',
          sources: (r.sourceIds ?? r.source_ids ?? [])
            .map((id: string) => items.find((i) => i.id === id))
            .filter((i: any): i is FilteredItem => !!i),
          tags: r.tags ?? [],
        }));
      } catch {
        continue;
      }
    }
  }

  logger.error('All JSON parse attempts failed');
  logger.info({ preview: jsonStr.slice(0, 300) }, 'JSON preview');
  return [];
}

function repairJson(str: string): string {
  // Fix unescaped double quotes inside JSON string values, line by line
  const lines = str.split('\n');
  const fixed: string[] = [];

  for (const line of lines) {
    // Match pattern: "key": "value..."
    const m = line.match(/^(\s*"[^"]+"\s*:\s*")(.*)$/);
    if (m) {
      const prefix = m[1];
      const rest = m[2];
      // Find the true end: last " followed by optional , or end
      const endMatch = rest.match(/(.*)"(\s*,?\s*)$/);
      if (endMatch) {
        const inner = endMatch[1];
        const suffix = '"' + endMatch[2];
        // Escape any unescaped double quotes in the inner content
        const escapedInner = inner.replace(/(?<!\\)"/g, '\\"');
        fixed.push(prefix + escapedInner + suffix);
        continue;
      }
    }
    fixed.push(line);
  }

  let result = fixed.join('\n');
  // Remove trailing commas
  result = result.replace(/,\s*}/g, '}').replace(/,\s*\]/g, ']');
  return result;
}
