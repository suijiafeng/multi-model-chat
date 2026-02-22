import { describe, it, expect } from 'vitest';
import { groupSessionsByTime } from './sessionGroups';

import type { ChatSession } from '../types';

describe('groupSessionsByTime', () => {
  const now = new Date(2025, 11, 18, 17, 30, 0); // 2025-12-18 17:30 local

  it('按置顶 / 今天 / 昨天 / 近 7 天 / 更早正确聚合，且跳过空分组', () => {
    const sessions: ChatSession[] = [
      { id: 'p1', title: 'p1', pinned: true, updatedAt: new Date(2025, 10, 1).toISOString() },
      { id: 't1', title: 't1', updatedAt: new Date(2025, 11, 18, 9, 0, 0).toISOString() },
      { id: 'y1', title: 'y1', updatedAt: new Date(2025, 11, 17, 23, 59, 0).toISOString() },
      { id: 'w1', title: 'w1', updatedAt: new Date(2025, 11, 12, 12, 0, 0).toISOString() },
      { id: 'e1', title: 'e1', createdAt: new Date(2025, 11, 1, 12, 0, 0).toISOString() },
      { id: 'e2', title: 'e2' },
    ];

    const groups = groupSessionsByTime(sessions, now);
    expect(groups.map((g) => [g.key, g.sessions.map((s) => s.id)])).toEqual([
      ['pinned', ['p1']],
      ['today', ['t1']],
      ['yesterday', ['y1']],
      ['last7Days', ['w1']],
      ['earlier', ['e1', 'e2']],
    ]);
  });

  it('空列表返回空数组', () => {
    expect(groupSessionsByTime([], now)).toEqual([]);
  });
});
