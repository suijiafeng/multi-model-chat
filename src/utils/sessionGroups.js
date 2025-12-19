const GROUP_ORDER = ['pinned', 'today', 'yesterday', 'last7Days', 'earlier'];

/**
 * 按置顶状态与本地日历时间将有序会话列表聚合为「置顶 / 今天 / 昨天 / 近 7 天 / 更早」。
 * 不改变各组内部的原有相对顺序，仅返回非空分组。
 */
export function groupSessionsByTime(sessions = [], now = new Date()) {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  const last7DaysStart = todayStart - 7 * 24 * 60 * 60 * 1000;

  const buckets = {
    pinned: [],
    today: [],
    yesterday: [],
    last7Days: [],
    earlier: [],
  };

  for (const session of sessions) {
    if (!session) continue;
    if (session.pinned === true) {
      buckets.pinned.push(session);
      continue;
    }
    const ts = new Date(session.updatedAt || session.createdAt || 0).getTime();
    if (!Number.isFinite(ts) || ts <= 0) {
      buckets.earlier.push(session);
    } else if (ts >= todayStart) {
      buckets.today.push(session);
    } else if (ts >= yesterdayStart) {
      buckets.yesterday.push(session);
    } else if (ts >= last7DaysStart) {
      buckets.last7Days.push(session);
    } else {
      buckets.earlier.push(session);
    }
  }

  return GROUP_ORDER
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, sessions: buckets[key] }));
}
