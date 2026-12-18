import { ApiLog } from '../types';
import { PaginationMeta } from './pagination.dto';

export interface LogsQueryParams {
  page?: number;
  limit?: number;
  service?: string;
  statusCode?: number;
  from?: string;
  to?: string;
  search?: string;
}

export interface LogResponse extends ApiLog {
  service_name?: string;
}

export interface LogsPageResponse {
  logs: LogResponse[];
  meta: PaginationMeta;
}
