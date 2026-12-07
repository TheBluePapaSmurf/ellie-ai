/**
 * Who may use Daily Drops: admins and customers on a custom plan. The one rule behind the API
 * guard, the menu item and the worker (which skips schedules of users who lost access).
 */
export function mayUseDailyDrops(user: { role: 'user' | 'admin'; onCustomPlan: boolean }): boolean {
  return user.role === 'admin' || user.onCustomPlan;
}
