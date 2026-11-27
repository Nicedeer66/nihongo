import { SYSTEM_PROMPT, userPrompt, parseGrade } from './grading.mjs';

// —— AI 批改 ——
// 返回 { grade, usage }。grade 为 null 表示 AI 的回答格式不对。
// 只用标准的 fetch，Node 服务器、Cloudflare Worker 和 tools/ai-check.mjs 共用。
// config：{ aiBase, aiKey, aiModel, aiExtra }
export async function gradeWithAi(config, sentence, answer) {
  let extra = {};
  try {
    extra = config.aiExtra ? JSON.parse(config.aiExtra) : {};
  } catch {
    extra = {};
  }
  const request = jsonMode => fetch(`${config.aiBase}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.aiKey}` },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: config.aiModel,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt(sentence.zh, sentence.ja, answer) },
      ],
      temperature: 0.2,
      max_tokens: 2000,
      stream: false,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...extra,
    }),
  });
  let res = await request(true);
  if (res.status === 400 || res.status === 422) res = await request(false); // 有的模型不支持 JSON 模式，去掉再试一次
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`AI 接口返回 ${res.status}：${detail}`);
  }
  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return { grade: parseGrade(String(text || '')), usage: data.usage || null };
}
