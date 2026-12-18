import { db } from '../config/database';
import { ApiLog } from '../types';
import { LogsPageResponse, LogsQueryParams, LogResponse } from '../dto/logs.dto';
import { AppError } from '../middleware/errorHandler';

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeLogDateRange(from?: string, to?: string) {
  if (!from || !to) {
    return undefined;
  }

  const fromIsDateOnly = dateOnlyPattern.test(from);
  const toIsDateOnly = dateOnlyPattern.test(to);
  const start = new Date(fromIsDateOnly ? `${from}T00:00:00.000Z` : from);
  const end = new Date(toIsDateOnly ? `${to}T00:00:00.000Z` : to);

  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    (fromIsDateOnly && start.toISOString().slice(0, 10) !== from) ||
    (toIsDateOnly && end.toISOString().slice(0, 10) !== to)
  ) {
    throw new AppError(400, 'Invalid date range');
  }

  if (toIsDateOnly) {
    end.setUTCDate(end.getUTCDate() + 1);
  }

  if (start > end) {
    throw new AppError(400, 'Invalid date range');
  }

  return {
    from: start.toISOString(),
    to: end.toISOString(),
    toExclusive: toIsDateOnly,
  };
}

export function buildLogsQuery(params: LogsQueryParams) {
  const { service, statusCode, from, to, search } = params;
  let query = db('api_logs')
    .leftJoin('services', 'api_logs.service_id', 'services.id')
    .select('api_logs.*', 'services.name as service_name');

  if (service) {
    query = query.where('services.slug', service);
  }

  if (statusCode !== undefined) {
    if (Number.isInteger(statusCode) && statusCode >= 1 && statusCode <= 5) {
      query = query.whereBetween('api_logs.status_code', [statusCode * 100, statusCode * 100 + 99]);
    } else {
      query = query.where('api_logs.status_code', statusCode);
    }
  }

  const dateRange = normalizeLogDateRange(from, to);
  if (dateRange) {
    query = query.where('api_logs.created_at', '>=', dateRange.from);
    query = dateRange.toExclusive
      ? query.where('api_logs.created_at', '<', dateRange.to)
      : query.where('api_logs.created_at', '<=', dateRange.to);
  }

  if (search) {
    query = query.where('api_logs.endpoint', 'like', `%${search}%`);
  }

  return query;
}

export class LogsRepository {
  async findAll(
    params: LogsQueryParams & { page: number; limit: number },
  ): Promise<LogsPageResponse> {
    const { page, limit } = params;
    const query = buildLogsQuery(params);

    const total = await query.clone()
      .clearSelect()
      .count('api_logs.id as count')
      .first() as { count: string | number };
    const offset = (page - 1) * limit;

    const logs = await query
      .orderBy('api_logs.created_at', 'desc')
      .orderBy('api_logs.id', 'desc')
      .limit(limit)
      .offset(offset);

    return {
      logs: logs as LogResponse[],
      meta: {
        page,
        limit,
        total: Number(total.count),
        pages: Math.ceil(Number(total.count) / limit),
      },
    };
  }

  async findById(id: string): Promise<ApiLog | null> {
    return await db('api_logs').where('id', id).first();
  }
}
