import { revenueByMonth, totalRevenue } from '../repositories/analyticsRepository.js';

// Aggregated revenue figures for the dashboard.
export async function revenueSummary() {
  return {
    totalRevenue: totalRevenue(),
    monthly: revenueByMonth(),
  };
}
