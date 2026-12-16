import { dateKey } from './calendar';
import type { Note } from './types';

export const checklistLine = /^(\s*)[-*+] \[([ xX])\] /;

export function checklistProgress(content: string) {
  let total = 0, completed = 0;
  for (const line of content.split('\n')) {
    const match = checklistLine.exec(line);
    if (match) { total++; if (match[2] !== ' ') completed++; }
  }
  return { total, completed };
}

export const noteTemplates = [
  { id: 'daily', name: '每日计划', title: () => `${dateKey()} 每日计划`, color: 'butter', content: '# 今日重点\n- [ ] 最重要的一件事\n- [ ] 下一步行动\n\n# 随手记录\n\n# 今日复盘\n' },
  { id: 'meeting', name: '会议记录', title: () => '会议记录', color: 'lavender', content: '# 会议信息\n日期：\n参与人：\n\n# 讨论与结论\n- \n\n# 行动项\n- [ ] 负责人 / 事项 / 截止日期\n' },
  { id: 'shopping', name: '购物清单', title: () => '购物清单', color: 'mint', content: '- [ ] 蔬菜水果\n- [ ] 日常用品\n- [ ] 其他\n' },
  { id: 'project', name: '项目计划', title: () => '项目计划', color: 'sky', content: '# 目标\n\n# 执行步骤\n- [ ] 明确需求\n- [ ] 完成第一版\n- [ ] 验证与交付\n\n# 参考资料\n' },
] satisfies { id: string; name: string; title(): string; color: Note['color']; content: string }[];

export function parseNoteTags(text: string): string[] {
  return [...new Set(text.split(/[,，\n]/).map(tag => tag.trim()).filter(Boolean))];
}

export function validNoteDetails(note: Record<string, unknown>): boolean {
  return (note.archived === undefined || typeof note.archived === 'boolean') && !(note.archived && note.pinned) &&
    (note.tags === undefined || Array.isArray(note.tags) && note.tags.length <= 12 && new Set(note.tags).size === note.tags.length && note.tags.every(tag => typeof tag === 'string' && !!tag.trim() && tag === tag.trim() && tag.length <= 30));
}
