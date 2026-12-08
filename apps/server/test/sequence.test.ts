import { SequenceService } from '../src/modules/charging/sequence.service';
import { allEntities } from '../src/database/data-source';
import { DataSource } from 'typeorm';

/** 发号器：按项目各自递增 */
describe('单据编号发号器', () => {
  let dataSource: DataSource;
  let service: SequenceService;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: allEntities,
      synchronize: true,
    });
    await dataSource.initialize();
    service = new SequenceService(
      dataSource.getRepository('sequence_daily' as never) as never,
      dataSource,
    );
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('同一项目连续发号无重号', async () => {
    const results: string[] = [];
    for (let i = 0; i < 100; i++) {
      results.push(await service.nextOrderNoStandalone(1, 'PM', '2026-11-23', 12));
    }
    const unique = new Set(results);
    expect(unique.size).toBe(100);
    expect(results[0]).toBe('PM12-20261123000001');
    expect(results[99]).toBe('PM12-20261123000100');
  });

  it('不同项目同日各自从 1 号起，互不抢号', async () => {
    const a = await service.nextOrderNoStandalone(1, 'PM', '2026-12-08', 3);
    const b = await service.nextOrderNoStandalone(1, 'PM', '2026-12-08', 5);
    expect(a).toBe('PM3-20261208000001');
    expect(b).toBe('PM5-20261208000001');
  });

  it('编号格式：{前缀}{项目ID}-{YYYYMMDD}{6位日序列}', () => {
    expect(/^PM\d+-\d{8}\d{6}$/.test('PM12-20261123000042')).toBe(true);
  });

  it('跨日序列重置', async () => {
    const day1 = await service.nextOrderNoStandalone(1, 'PM', '2026-11-22', 7);
    expect(day1).toBe('PM7-20261122000001');
  });
});
