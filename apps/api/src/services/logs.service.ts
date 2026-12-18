import { LogsRepository } from '../repositories/logs.repository';
import { LogsQueryParams } from '../dto/logs.dto';

const logsRepo = new LogsRepository();

export class LogsService {
  async getLogs(params: LogsQueryParams) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.max(1, params.limit || 10);

    return await logsRepo.findAll({
      ...params,
      page,
      limit,
    });
  }

  async getLogById(id: string) {
    return await logsRepo.findById(id);
  }
}
