// shared/salary.ts — ONE place for the salary formula (v1 assumption, change here only).
// v1: base is paid only if requirement (target points) is met; points always pay pointValue each.
export interface SalaryRule { targetPoints: number; pointValue: number; baseAmount: number }
export interface SalaryResult {
  points: number; targetPoints: number; requirementMet: boolean; progressPct: number;
  base: number; pointsPay: number; total: number;
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeSalary(rule: SalaryRule, points: number): SalaryResult {
  const target = Math.max(1, rule.targetPoints);
  const requirementMet = points >= target;
  return {
    points, targetPoints: target, requirementMet,
    progressPct: Math.min(100, Math.round((points / target) * 100)),
    base: requirementMet ? r2(rule.baseAmount) : 0,
    pointsPay: r2(points * rule.pointValue),
    total: r2((requirementMet ? rule.baseAmount : 0) + points * rule.pointValue),
  };
}

/** The v1 rule used when a role/month has no row yet (PDF 5.2.1). */
export const DEFAULT_SALARY_RULE: Readonly<SalaryRule> = Object.freeze({ targetPoints: 36, pointValue: 100, baseAmount: 4000 });

// Pool scaling (PDF 2.4.4): if total exceeds the pool budget, scale everyone by the same ratio.
export function scaleToBudget(amounts: number[], budget: number): number[] {
  const total = amounts.reduce((a, b) => a + b, 0);
  if (total <= budget || total === 0) return amounts.map(r2);
  const k = budget / total;
  return amounts.map((a) => r2(a * k));
}
