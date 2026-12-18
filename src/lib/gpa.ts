import type { GradeItem } from '../types';

/** Convert numeric 0-100 score to USC 5.0 grade point. */
export function scoreToGradePoint(score: number): number {
  if (!Number.isFinite(score) || score < 60) {
    return 0;
  }
  const clamped = Math.min(100, score);
  return Number((1.0 + (clamped - 60) / 10).toFixed(4));
}

/** Calculate credit-weighted GPA using USC official 5.0 formula. */
export function calculateGPA(grades: GradeItem[]): {
  gpa: number;
  totalCredits: number;
  weightedSum: number;
} {
  let totalCredits = 0;
  let weightedSum = 0;

  for (const item of grades) {
    if (!Number.isFinite(item.credit) || item.credit <= 0) continue;
    const gp = scoreToGradePoint(item.score);
    totalCredits += item.credit;
    weightedSum += item.credit * gp;
  }

  const roundedCredits = Number(totalCredits.toFixed(4));
  const roundedWeighted = Number(weightedSum.toFixed(4));
  const gpa =
    roundedCredits > 0 ? Number((roundedWeighted / roundedCredits).toFixed(4)) : 0;

  return {
    gpa,
    totalCredits: roundedCredits,
    weightedSum: roundedWeighted,
  };
}
