// 句子内容。content.json 由 tools/build.mjs 从 content/ 目录合并生成。
import content from './generated/content.json';

export const scenes = content.scenes;
export const grammar = content.grammar;

export const sentenceById = new Map();
export const sceneById = new Map();
export const grammarById = new Map(grammar.map(g => [g.id, g]));
export const allSentences = [];

for (const scene of scenes) {
  sceneById.set(scene.id, scene);
  scene.sentences = [];
  scene.groups.forEach((group, gi) => {
    for (const s of group.sentences) {
      s.scene = scene.id;
      s.gi = gi;
      sentenceById.set(s.id, s);
      scene.sentences.push(s);
      allSentences.push(s);
    }
  });
}

export function sentencesWithGrammar(gid) {
  return allSentences.filter(s => s.grammar.includes(gid));
}

export function groupOf(s) {
  return sceneById.get(s.scene).groups[s.gi];
}
