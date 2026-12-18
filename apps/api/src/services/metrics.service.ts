import { MetricsRepository } from '../repositories/metrics.repository';
import { MetricsSummary, TimeSeriesDataPoint, ServiceDistribution, DetailedMetrics } from '../dto/metrics.dto';

const metricsRepo = new MetricsRepository();

export class MetricsService {
  async getSummary(from?: string, to?: string): Promise<MetricsSummary> {
    return await metricsRepo.getSummary(from, to);
  }

  async getRequestsOverTime(
    interval: 'hour' | 'day' = 'hour',
    from?: string,
    to?: string,
  ): Promise<TimeSeriesDataPoint[]> {
    return await metricsRepo.getRequestsOverTime(interval, from, to);
  }

  async getErrorTrends(from?: string, to?: string): Promise<TimeSeriesDataPoint[]> {
    return await metricsRepo.getErrorTrends(from, to);
  }

  async getServiceDistribution(from?: string, to?: string): Promise<ServiceDistribution[]> {
    return await metricsRepo.getServiceDistribution(from, to);
  }

  async getDetailedMetrics(): Promise<DetailedMetrics> {
    return await metricsRepo.getDetailedMetrics();
  }
}
