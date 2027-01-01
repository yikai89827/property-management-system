import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

jest.setTimeout(30000);

const PORT = 3010;
const BASE = `http://127.0.0.1:${PORT}/api/v1`;

type ApiBody<T> = { code: number; message: string; data: T };

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function waitHealth(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await sleep(500);
  }
  throw new Error('功能测试服务启动超时');
}

async function api<T>(
  method: string,
  url: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; json: ApiBody<T> }> {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as ApiBody<T>;
  return { status: res.status, json };
}

function killTree(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

describe('功能测试 / 冒烟测试', () => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'pms-func-'));
  const dbPath = path.join(workDir, 'pms.db');
  const backupDir = path.join(workDir, 'backup');
  let child: ChildProcess | undefined;
  let token = '';
  let projectId = 0;
  let customerId = 0;

  beforeAll(async () => {
    const serverRoot = path.resolve(__dirname, '..');
    child = spawn(
      process.execPath,
      ['-r', 'ts-node/register', '-r', 'tsconfig-paths/register', 'src/main.ts'],
      {
        cwd: serverRoot,
        env: {
          ...process.env,
          PORT: String(PORT),
          HOST: '127.0.0.1',
          DATABASE_PATH: dbPath,
          BACKUP_DIR: backupDir,
          LICENSE_ENFORCE: '0',
          NODE_ENV: 'test',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    child.stdout?.on('data', () => undefined);
    child.stderr?.on('data', () => undefined);
    await waitHealth();
  }, 90000);

  afterAll(() => {
    if (child) killTree(child);
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('健康检查可用', async () => {
    const { status, json } = await api<{ status: string }>('GET', '/health');
    expect(status).toBe(200);
    expect(json.data.status).toBe('up');
  });

  it('管理员可登录', async () => {
    const { json } = await api<{ accessToken: string }>('POST', '/auth/login', undefined, {
      username: 'admin',
      password: 'admin123',
    });
    expect(json.code).toBe(0);
    expect(json.data.accessToken).toBeTruthy();
    token = json.data.accessToken;
  });

  it('可创建项目和客户，并按房号检索', async () => {
    const project = await api<{ id: number }>('POST', '/projects', token, {
      name: '冒烟测试小区',
      landArea: 1000,
      address: '测试路 1 号',
    });
    expect(project.json.code).toBe(0);
    projectId = project.json.data.id;

    const customer = await api<{ id: number }>('POST', '/customers', token, {
      projectId,
      name: '冒烟业主',
      phone: '13800138000',
      roomNo: '1-101',
      houseArea: 100,
      immovableArea: 100,
      feeStartDate: '2026-01-01',
      houseStatus: 'UNDELIVERED',
    });
    expect(customer.json.code).toBe(0);
    customerId = customer.json.data.id;

    const byRoom = await api<{ list: { id: number; roomNo: string }[] }>(
      'GET',
      `/customers?projectId=${projectId}&keyword=1-101&page=1&pageSize=20`,
      token,
    );
    expect(byRoom.json.data.list.some((c) => c.id === customerId && c.roomNo === '1-101')).toBe(true);

    const byName = await api<{ list: { id: number }[] }>(
      'GET',
      `/customers?projectId=${projectId}&keyword=${encodeURIComponent('冒烟')}&page=1&pageSize=20`,
      token,
    );
    expect(byName.json.data.list.some((c) => c.id === customerId)).toBe(true);

    const patched = await api<{ id: number }>('PATCH', `/customers/${customerId}`, token, {
      paidMonths: 6,
    });
    expect(patched.json.code).toBe(0);
    const fee = await api<{
      paidMonths: number;
      billableFromDate?: string;
      paidLedgers?: { startDate?: string; endDate?: string }[];
    }>('GET', `/fees/fee-status?customerId=${customerId}`, token);
    expect(fee.json.data.paidMonths).toBe(6);
    expect(fee.json.data.billableFromDate).toBe('2026-01-01');
    expect(fee.json.data.paidLedgers?.[0]?.startDate).toBe('2026-01-01');
    expect(fee.json.data.paidLedgers?.[0]?.endDate).toBe('2026-06-30');

    const patchedThrough = await api<{ id: number }>('PATCH', `/customers/${customerId}`, token, {
      paidThroughDate: '2026-08-15',
    });
    expect(patchedThrough.json.code).toBe(0);
    const feeThrough = await api<{
      paidLedgers?: { startDate?: string; endDate?: string }[];
    }>('GET', `/fees/fee-status?customerId=${customerId}`, token);
    expect(feeThrough.json.data.paidLedgers?.[0]?.startDate).toBe('2026-01-01');
    expect(feeThrough.json.data.paidLedgers?.[0]?.endDate).toBe('2026-08-15');

    const preview = await api<{ billingInfo: { feeStartDate: string; feeEndDate: string; calcBasis: string } }>(
      'POST',
      '/fees/preview/property',
      token,
      {
        projectId: String(projectId),
        roomNo: '1-101',
        customerId,
        startDate: '2026-08-16',
        endDate: '2026-12-31',
      },
    );
    expect(preview.json.code).toBe(0);
    expect(preview.json.data.billingInfo.feeStartDate).toBe('2026-08-16');
    expect(preview.json.data.billingInfo.feeEndDate).toBe('2026-12-31');
  });

  it('软删后可用同一编号重建车库和充电桩', async () => {
    const created = await api<{ id: number; code: string }>('POST', '/parking/spaces', token, {
      projectId,
      code: 'A-01',
      userName: '车主甲',
    });
    expect(created.json.code).toBe(0);
    const spaceId = created.json.data.id;

    const del = await api('DELETE', `/parking/spaces/${spaceId}`, token);
    expect(del.json.code).toBe(0);

    const recreated = await api<{ id: number; code: string }>('POST', '/parking/spaces', token, {
      projectId,
      code: 'A-01',
      userName: '车主乙',
    });
    expect(recreated.json.code).toBe(0);
    expect(recreated.json.data.code).toBe('A-01');

    const pile = await api<{ id: number }>('POST', '/parking/piles', token, {
      projectId,
      code: 'P-01',
      parkingSpaceId: recreated.json.data.id,
    });
    expect(pile.json.code).toBe(0);
    await api('DELETE', `/parking/piles/${pile.json.data.id}`, token);
    const pileAgain = await api<{ id: number; code: string }>('POST', '/parking/piles', token, {
      projectId,
      code: 'P-01',
    });
    expect(pileAgain.json.code).toBe(0);
    expect(pileAgain.json.data.code).toBe('P-01');

    const pileOptions = await api<{ id: number; code: string }[]>(
      'GET',
      `/parking/piles/options?projectId=${projectId}`,
      token,
    );
    expect(pileOptions.json.code).toBe(0);
    expect(pileOptions.json.data.some((p) => p.code === 'P-01')).toBe(true);

    const pileCharge = await api<{ orderNo: string; payerSnapshot?: { roomNo?: string; subjectLabel?: string } }>(
      'POST',
      '/charges/other',
      token,
      {
        projectId: String(projectId),
        feeCategoryCode: 'ELECTRICITY',
        amount: 7000,
        paymentMethodCode: 'CASH',
        payerKind: 'PARKING',
        chargingPileId: pileAgain.json.data.id,
        payerName: '桩主甲',
        calcNote: '充电桩 P-01 抄表计费',
      },
    );
    expect(pileCharge.json.code).toBe(0);
    expect(pileCharge.json.data.orderNo).toBeTruthy();
  });

  it('客户导入识别台账列名且大体量请求不被拒', async () => {
    const imported = await api<{
      successCount: number;
      failedCount: number;
      failed: { reason: string }[];
    }>('POST', '/customers/import', token, {
      defaultProjectId: projectId,
      confirmProfile: true,
      rows: [
        {
          房号: '2-201',
          姓名: '台账户',
          手机号: '13900001111',
          '身份证号（选填）': '',
          '房屋性质\n（住房/门面一楼/门面二楼）': '住房',
          房屋合同面积: 88.5,
          不动产权面积: 87.2,
          物业费起始日期: '2017-02-28T15:59:17.000Z',
          已缴月数: 0,
          交房时间: '2017-02-28T15:59:17.000Z',
          '房屋状态\n（未装修/已装修）': '已装修',
          '住户类型（业主/租户）': '业主',
        },
      ],
    });
    expect(imported.status).toBe(201);
    expect(imported.json.code).toBe(0);
    expect(imported.json.data.failed).toEqual([]);
    expect(imported.json.data.successCount).toBe(1);

    const listed = await api<{ list: { id: number; roomNo: string; deliveryDate?: string | null }[] }>(
      'GET',
      `/customers?projectId=${projectId}&keyword=2-201&page=1&pageSize=20`,
      token,
    );
    const row = listed.json.data.list.find((c) => c.roomNo === '2-201');
    expect(row).toBeTruthy();
    expect(row?.deliveryDate).toBe('2017-03-01');
    const detail = await api<{ feeStartDate?: string; houseAreaFen?: number }>(
      'GET',
      `/customers/${row!.id}`,
      token,
    );
    expect(detail.json.data.feeStartDate).toBe('2017-03-01');
    expect(detail.json.data.houseAreaFen).toBe(8850);

    const bulkyRows = Array.from({ length: 430 }, (_, i) => ({
      项目编号: projectId,
      项目名称: '冒烟测试小区',
      房号: `9-${i + 1}`,
      姓名: `大体量${i + 1}`,
      手机号: `139${String(10000000 + i).padStart(8, '0')}`,
      '身份证号（选填）': '',
      '房屋性质\n（住房/门面一楼/门面二楼）': '住房',
      房屋合同面积: 80.12,
      不动产权面积: 79.56,
      物业费起始日期: '2018-01-01',
      已缴月数: 0,
      交房时间: '2017-12-20',
      装修押金余额: 0,
      '房屋状态\n（未装修/已装修）': '已装修',
      '住户类型（业主/租户）': '业主',
      合同日期: '2016-12-15',
      装修日期: '2018-03-01',
    }));
    expect(JSON.stringify({ defaultProjectId: projectId, rows: bulkyRows }).length).toBeGreaterThan(100_000);
    const bulky = await api<{ successCount: number; failedCount: number }>('POST', '/customers/import', token, {
      defaultProjectId: projectId,
      rows: bulkyRows,
    });
    expect(bulky.status).not.toBe(413);
    expect(bulky.json.code).toBe(0);
    expect(bulky.json.data.successCount).toBe(430);
  }, 60000);

  it('同一人同电话可分别导入门面一楼与二楼', async () => {
    const imported = await api<{
      successCount: number;
      failedCount: number;
      failed: { reason: string }[];
    }>('POST', '/customers/import', token, {
      defaultProjectId: projectId,
      rows: [
        {
          房号: 'MD-01',
          姓名: '门面业主',
          手机号: '13700001111',
          房屋性质: '门面一楼',
          房屋合同面积: 40,
          不动产权面积: 40,
          物业费起始日期: '2020-01-01',
        },
        {
          房号: 'MD-01',
          姓名: '门面业主',
          手机号: '13700001111',
          房屋性质: '门面二楼',
          房屋合同面积: 40,
          不动产权面积: 40,
          物业费起始日期: '2020-01-01',
        },
      ],
    });
    expect(imported.json.code).toBe(0);
    expect(imported.json.data.failed).toEqual([]);
    expect(imported.json.data.successCount).toBe(2);

    const listed = await api<{ list: { id: number; roomNo: string; propertyType?: string }[] }>(
      'GET',
      `/customers?projectId=${projectId}&keyword=MD-01&page=1&pageSize=20`,
      token,
    );
    const floors = listed.json.data.list.filter((c) => c.roomNo === 'MD-01');
    expect(floors).toHaveLength(2);
    expect(new Set(floors.map((c) => c.propertyType))).toEqual(new Set(['COMMERCIAL_L1', 'COMMERCIAL_L2']));

    const ambiguous = await api<{ candidates?: { id: number }[] }>(
      'POST',
      '/fees/preview/property',
      token,
      { projectId: String(projectId), roomNo: 'MD-01' },
    );
    expect(ambiguous.json.code).not.toBe(0);
    expect(ambiguous.json.data?.candidates?.length).toBe(2);

    const picked = await api<{ customer: { id: number; propertyType: string } }>(
      'POST',
      '/fees/preview/property',
      token,
      { projectId: String(projectId), roomNo: 'MD-01', customerId: floors[0].id },
    );
    expect(picked.json.code).toBe(0);
    expect(picked.json.data.customer.id).toBe(floors[0].id);
  });

  it('其他缴费导入无法识别的收款方式会失败', async () => {
    const imported = await api<{ successCount: number; failed: { reason: string }[] }>(
      'POST',
      '/charges/other/import',
      token,
      {
        projectId,
        feeCategoryCode: 'WATER',
        rows: [
          {
            房号: '1-101',
            费用金额: 10,
            收款方式: '不存在的方式',
          },
        ],
      },
    );
    expect(imported.json.code).toBe(0);
    expect(imported.json.data.successCount).toBe(0);
    expect(imported.json.data.failed[0]?.reason).toContain('收款方式无法识别');
  });

  it('费用类别不含杂项费用', async () => {
    const cats = await api<{ code: string; name: string; enabled?: boolean }[]>('GET', '/fee-categories', token);
    const list = Array.isArray(cats.json.data) ? cats.json.data : [];
    expect(list.some((c) => (c.code === 'MISC' || c.name === '杂项费用') && c.enabled !== false)).toBe(false);
    expect(list.some((c) => c.code === 'LEASE')).toBe(true);
  });

  it('手动备份会生成库文件和模块 Excel', async () => {
    const backup = await api<{ id: number; status: string; dirPath?: string; errorMessage?: string }>(
      'POST',
      '/backup/run',
      token,
    );
    expect(backup.json.data.status).toBe('success');
    const dirPath = backup.json.data.dirPath || '';
    expect(existsSync(path.join(dirPath, 'pms.db'))).toBe(true);
    expect(existsSync(path.join(dirPath, 'excel', '02-客户档案.xlsx'))).toBe(true);
    expect(existsSync(path.join(dirPath, 'excel', '09-收费流水.xlsx'))).toBe(true);
    const excelArchive = readdirSync(dirPath).some((n) => n === 'excel.zip' || n === 'excel.tar.gz');
    expect(excelArchive).toBe(true);
  }, 60000);
});
