export function goalProgress(goal: any, ctx: { accounts: any[]; txs: any[]; rates: any[] }, today: string): {
  current: number; pct: number; rate: number | null; monthsToGo: number | null; projectedDate: string | null; neededPerMonth: number | null; onTrack: boolean; reached: boolean;
};
