import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { createHash } from 'node:crypto';
import {
  BuiltInRoles,
  PermissionCodes,
  PermissionType,
  FEE_CATEGORY_SEEDS,
  FEE_PARAMETER_LABELS,
  FeeParameterCode,
  PAYMENT_METHOD_SEEDS,
  PERMISSION_GROUPS,
} from '@pms/shared';
import { CompanyEntity, ProjectEntity } from '../entities/org-entities';
import { FeeCategoryEntity, FeeParameterEntity, PaymentMethodEntity } from '../entities/charging-entities';
import { PermissionEntity, RoleEntity, UserEntity } from '../entities/auth-entities';
import { CustomerService } from '../../modules/customer/customer.service';

/** 简单密码哈希（sha256 + 盐） */
export function hashPassword(password: string, salt?: string): string {
  const s = salt ?? 'pms-salt';
  return createHash('sha256').update(`${s}:${password}`).digest('hex') + `:${s}`;
}

/**
 * 种子数据幂等初始化：
 * 公司 / 内置角色 / 权限点 / 费用类别 / 收款方式 / 费用参数默认值 / 初始管理员。
 * 重复启动不产生重复数据。
 */
@Injectable()
export class SeedService implements OnModuleInit {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(CompanyEntity) private readonly companyRepo: Repository<CompanyEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    @InjectRepository(RoleEntity) private readonly roleRepo: Repository<RoleEntity>,
    @InjectRepository(PermissionEntity) private readonly permissionRepo: Repository<PermissionEntity>,
    @InjectRepository(UserEntity) private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(FeeCategoryEntity) private readonly feeCategoryRepo: Repository<FeeCategoryEntity>,
    @InjectRepository(PaymentMethodEntity) private readonly paymentMethodRepo: Repository<PaymentMethodEntity>,
    @InjectRepository(FeeParameterEntity) private readonly feeParameterRepo: Repository<FeeParameterEntity>,
    @Optional() private readonly customerService?: CustomerService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.seed();
  }

  async seed(): Promise<void> {
    // 0. 单据发号表升级：补 project_id，去掉旧的「仅按日前缀」唯一约束，避免多项目同日冲突
    try {
      const cols: { name: string }[] = await this.dataSource.query(`PRAGMA table_info('sequence_daily')`);
      if (cols.length && !cols.some((c) => c.name === 'project_id')) {
        await this.dataSource.query(`ALTER TABLE sequence_daily ADD COLUMN project_id integer NOT NULL DEFAULT 0`);
        this.logger.log('sequence_daily: added project_id');
      }
      // SQLite 无法直接 DROP CONSTRAINT；重建唯一索引到公司+项目+日期
      await this.dataSource.query(`DROP INDEX IF EXISTS IDX_sequence_daily_company_prefix_seq_date`);
      await this.dataSource.query(`DROP INDEX IF EXISTS "IDX_7c0c5e6c2f0e4c0f9e8d7c6b5a"`);
      await this.dataSource.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS IDX_sequence_daily_company_project_date ON sequence_daily (company_id, company_prefix, project_id, seq_date)`,
      );
    } catch (e) {
      this.logger.warn(`sequence_daily migrate skipped: ${String(e)}`);
    }

    // 0.05 客户档案唯一键：同项目同房号允许房屋性质不同（门面一楼/二楼）
    try {
      await this.dataSource.query(
        `UPDATE customer SET property_type = 'COMMERCIAL_L1' WHERE property_type = 'COMMERCIAL'`,
      );
      const indexes: { name: string; unique: number }[] = await this.dataSource.query(`PRAGMA index_list('customer')`);
      for (const idx of indexes) {
        if (!idx.unique) continue;
        const cols: { name: string }[] = await this.dataSource.query(`PRAGMA index_info('${idx.name}')`);
        const names = cols.map((c) => c.name);
        const isOldRoomUnique =
          names.length === 3 &&
          names.includes('company_id') &&
          names.includes('project_id') &&
          names.includes('room_no');
        if (isOldRoomUnique) {
          await this.dataSource.query(`DROP INDEX IF EXISTS "${idx.name}"`);
          this.logger.log(`customer: dropped old unique index ${idx.name}`);
        }
      }
      await this.dataSource.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS IDX_customer_company_project_room_type ON customer (company_id, project_id, room_no, property_type)`,
      );
    } catch (e) {
      this.logger.warn(`customer room unique migrate skipped: ${String(e)}`);
    }

    // 0.1 公司表升级：登录空闲超时（分钟）
    try {
      const companyCols: { name: string }[] = await this.dataSource.query(`PRAGMA table_info('company')`);
      if (companyCols.length && !companyCols.some((c) => c.name === 'session_idle_minutes')) {
        await this.dataSource.query(
          `ALTER TABLE company ADD COLUMN session_idle_minutes integer NOT NULL DEFAULT 120`,
        );
        this.logger.log('company: added session_idle_minutes');
      }
    } catch (e) {
      this.logger.warn(`company.session_idle_minutes migrate skipped: ${String(e)}`);
    }

    // 0.15 项目表：切换日前物业费单价
    try {
      const projectCols: { name: string }[] = await this.dataSource.query(`PRAGMA table_info('project')`);
      const addCol = async (name: string) => {
        if (projectCols.length && !projectCols.some((c) => c.name === name)) {
          await this.dataSource.query(`ALTER TABLE project ADD COLUMN ${name} integer`);
          this.logger.log(`project: added ${name}`);
        }
      };
      await addCol('property_fee_unit_price_before_cutoff');
      await addCol('property_fee_unit_price_commercial_before_cutoff');
      await addCol('property_fee_unit_price_commercial_l2_before_cutoff');
      const addTextCol = async (name: string) => {
        if (projectCols.length && !projectCols.some((c) => c.name === name)) {
          await this.dataSource.query(`ALTER TABLE project ADD COLUMN ${name} text`);
          this.logger.log(`project: added ${name}`);
        }
      };
      await addTextCol('billing_area_rules');
      await addTextCol('billing_price_rules');
    } catch (e) {
      this.logger.warn(`project.before_cutoff price migrate skipped: ${String(e)}`);
    }

    // 0.16 物业费台账：精确到日的起止
    try {
      const ledgerCols: { name: string }[] = await this.dataSource.query(
        `PRAGMA table_info('property_fee_ledger')`,
      );
      const addLedgerDate = async (name: string) => {
        if (ledgerCols.length && !ledgerCols.some((c) => c.name === name)) {
          await this.dataSource.query(`ALTER TABLE property_fee_ledger ADD COLUMN ${name} text`);
          this.logger.log(`property_fee_ledger: added ${name}`);
        }
      };
      await addLedgerDate('start_date');
      await addLedgerDate('end_date');
    } catch (e) {
      this.logger.warn(`property_fee_ledger date migrate skipped: ${String(e)}`);
    }

    // 0.2 驳回理由字段
    try {
      const receiptCols: { name: string }[] = await this.dataSource.query(`PRAGMA table_info('receipt_order')`);
      if (receiptCols.length && !receiptCols.some((c) => c.name === 'void_reject_reason')) {
        await this.dataSource.query(`ALTER TABLE receipt_order ADD COLUMN void_reject_reason text`);
        this.logger.log('receipt_order: added void_reject_reason');
      }
      const payCols: { name: string }[] = await this.dataSource.query(`PRAGMA table_info('payment_record')`);
      if (payCols.length && !payCols.some((c) => c.name === 'reject_reason')) {
        await this.dataSource.query(`ALTER TABLE payment_record ADD COLUMN reject_reason text`);
        this.logger.log('payment_record: added reject_reason');
      }
    } catch (e) {
      this.logger.warn(`reject_reason migrate skipped: ${String(e)}`);
    }

    // 1. 默认物业公司（强制纠正「桌信」错字 →「卓信」；重复公司不阻塞启动）
    const companyName = (process.env.DEFAULT_COMPANY_NAME ?? '株洲卓信物业管理有限责任公司').replace(
      /桌信/g,
      '卓信',
    );
    const legacyCompanyName = '株洲桌信物业管理有限责任公司';
    let company =
      (await this.companyRepo.findOne({ where: { name: companyName } })) ??
      (await this.companyRepo.findOne({ where: { name: legacyCompanyName } })) ??
      (await this.companyRepo.findOne({ where: {} }));
    if (!company) {
      company = await this.companyRepo.save(this.companyRepo.create({ name: companyName, status: 'active' }));
      this.logger.log(`seed company: ${companyName}`);
    } else if (company.name !== companyName) {
      try {
        const from = company.name;
        company.name = companyName;
        await this.companyRepo.save(company);
        this.logger.log(`rename company: ${from} → ${companyName}`);
      } catch (e) {
        this.logger.warn(`rename primary company skipped: ${String(e)}`);
        company = (await this.companyRepo.findOne({ where: { name: companyName } })) ?? company;
      }
    }
    // 删除/改名其它仍含「桌信」的重复公司，避免 UNIQUE 把启动打挂
    try {
      const typoCompanies = await this.companyRepo
        .createQueryBuilder('c')
        .where('c.name LIKE :kw', { kw: '%桌信%' })
        .getMany();
      for (const c of typoCompanies) {
        if (company && c.id === company.id) {
          try {
            c.name = companyName;
            await this.companyRepo.save(c);
          } catch {
            /* already correct name elsewhere */
          }
          continue;
        }
        try {
          await this.companyRepo.delete(c.id);
          this.logger.log(`delete duplicate company #${c.id} (${c.name})`);
        } catch {
          try {
            c.name = `${companyName}-dup-${c.id}`;
            await this.companyRepo.save(c);
          } catch (e2) {
            this.logger.warn(`skip duplicate company #${c.id}: ${String(e2)}`);
          }
        }
      }
    } catch (e) {
      this.logger.warn(`cleanup typo companies skipped: ${String(e)}`);
    }

    // 1b. 纠正项目名中的「桌信」（重名则加后缀，失败不阻塞启动）
    try {
      const typoProjects = await this.projectRepo
        .createQueryBuilder('p')
        .where('p.name LIKE :kw', { kw: '%桌信%' })
        .getMany();
      for (const p of typoProjects) {
        let fixed = p.name.replace(/桌信/g, '卓信');
        try {
          p.name = fixed;
          await this.projectRepo.save(p);
          this.logger.log(`rename project: → ${fixed}`);
        } catch {
          fixed = `${fixed}-${p.id}`;
          try {
            p.name = fixed;
            await this.projectRepo.save(p);
            this.logger.log(`rename project with suffix: → ${fixed}`);
          } catch (e2) {
            this.logger.warn(`rename project #${p.id} skipped: ${String(e2)}`);
          }
        }
      }
    } catch (e) {
      this.logger.warn(`rename projects 桌信→卓信 skipped: ${String(e)}`);
    }

    // 1c. 房屋状态旧值归一：已交房/空置→未装修；装修中/已入住→已装修
    await this.dataSource.query(
      `UPDATE customer SET house_status = 'UNDECORATED' WHERE house_status IN ('DELIVERED', 'VACANT')`,
    );
    await this.dataSource.query(
      `UPDATE customer SET house_status = 'DECORATED' WHERE house_status IN ('DECORATING', 'OCCUPIED')`,
    );

    // 2. 权限点（全量 upsert）
    const allPermissions = PERMISSION_GROUPS.flatMap((g) =>
      g.permissions.map((p, i) => ({
        code: p.code,
        name: p.name,
        type: p.type as 'operation' | 'query_scope',
        groupName: g.group,
        sortOrder: i,
      })),
    );
    for (const p of allPermissions) {
      const exists = await this.permissionRepo.findOne({ where: { code: p.code } });
      if (!exists) {
        await this.permissionRepo.save(this.permissionRepo.create({ ...p, type: p.type as PermissionType }));
      } else if (exists.name !== p.name || exists.groupName !== p.groupName || exists.sortOrder !== p.sortOrder) {
        exists.name = p.name;
        exists.groupName = p.groupName;
        exists.sortOrder = p.sortOrder;
        exists.type = p.type as PermissionType;
        await this.permissionRepo.save(exists);
      }
    }

    // 3. 内置角色（禁删）
    const roleDefs = [
      { code: BuiltInRoles.COMPANY_ADMIN, name: '公司管理员', permissions: allPermissions.map((p) => p.code) },
      {
        code: BuiltInRoles.FINANCE,
        name: '财务',
        // 默认可见：首页/项目/客户/三类缴费/收款单/收款确认/统计；不含权限管理、系统配置
        permissions: [
          'project:view',
          'customer:view',
          'parking:view',
          'charge:delivery:execute',
          'charge:property:execute',
          'charge:other:execute',
          'charge:receipt:view',
          'charge:receipt:void_apply',
          'charge:receipt:void_confirm',
          'payment:record:confirm',
          'statistic:monthly:view',
          'statistic:yearly:view',
          'statistic:category:view',
          'statistic:arrears:view',
          'statistic:receivable:view',
          'statistic:received:view',
          'statistic:discount:view',
          'statistic:deposit:view',
          'statistic:ledger:view',
          'notification:view',
        ],
      },
      {
        code: BuiltInRoles.PROJECT_ADMIN,
        name: '项目管理员',
        permissions: [
          'project:view',
          'project:create',
          'project:update',
          'customer:view',
          'customer:create',
          'customer:update',
          'customer:decorate',
          'parking:view',
          'parking:manage',
          'charge:receipt:view',
          'charge:receipt:void_apply',
          'payment:record:confirm',
          'notification:view',
        ],
      },
      {
        code: BuiltInRoles.CASHIER,
        name: '收费员',
        permissions: [
          'customer:view',
          'customer:create',
          'customer:update',
          'customer:decorate',
          'parking:view',
          'parking:manage',
          'charge:delivery:execute',
          'charge:property:execute',
          'charge:other:execute',
          'charge:receipt:view',
          'charge:receipt:void_apply',
          'payment:record:confirm',
          'notification:view',
        ],
      },
      { code: BuiltInRoles.STAFF, name: '普通员工', permissions: ['customer:view'] },
    ];
    const roleMap = new Map<string, RoleEntity>();
    for (const def of roleDefs) {
      let role = await this.roleRepo.findOne({ where: { companyId: company.id, code: def.code } });
      if (!role) {
        role = await this.roleRepo.save(
          this.roleRepo.create({ companyId: company.id, code: def.code, name: def.name, builtIn: true }),
        );
      }
      roleMap.set(def.code, role);
    }

    // 4. 初始管理员账号（admin / admin123，仅首次创建）
    const permissionMap = new Map<string, PermissionEntity>();
    for (const p of await this.permissionRepo.find()) {
      permissionMap.set(p.code, p);
    }

    // 4.0 内置角色补齐缺失权限点（幂等，便于升级后解锁档案等新权限生效）
    {
      const { RolePermissionEntity } = await import('../entities/auth-entities');
      const rpRepo = this.dataSource.getRepository(RolePermissionEntity);
      for (const def of roleDefs) {
        const role = roleMap.get(def.code);
        if (!role) continue;
        for (const code of def.permissions) {
          const perm = permissionMap.get(code);
          if (!perm) continue;
          const exists = await rpRepo.findOne({ where: { companyId: company.id, roleId: role.id, permissionId: perm.id } });
          if (!exists) {
            await rpRepo.save(rpRepo.create({ companyId: company.id, roleId: role.id, permissionId: perm.id }));
          }
        }
      }
      // 导入默认仅公司管理员；其他内置角色收回导入权限，期初由管理员统一导入
      const importCodes = [
        PermissionCodes.CUSTOMER_IMPORT,
        PermissionCodes.CUSTOMER_DECORATE_IMPORT,
        PermissionCodes.CHARGE_OTHER_IMPORT,
      ];
      const importPermIds = importCodes
        .map((code) => permissionMap.get(code)?.id)
        .filter((id): id is number => typeof id === 'number');
      if (importPermIds.length) {
        for (const def of roleDefs) {
          if (def.code === BuiltInRoles.COMPANY_ADMIN) continue;
          const role = roleMap.get(def.code);
          if (!role) continue;
          await rpRepo
            .createQueryBuilder()
            .delete()
            .where('company_id = :companyId', { companyId: company.id })
            .andWhere('role_id = :roleId', { roleId: role.id })
            .andWhere('permission_id IN (:...ids)', { ids: importPermIds })
            .execute();
        }
      }
    }
    const adminUser = await this.userRepo.findOne({ where: { companyId: company.id, username: 'admin' } });
    if (!adminUser) {
      const admin = await this.userRepo.save(
        this.userRepo.create({
          companyId: company.id,
          username: 'admin',
          passwordHash: hashPassword('admin123'),
          realName: '系统管理员',
          status: 'active',
          allProjectsScope: true,
        }),
      );
      const adminRole = roleMap.get(BuiltInRoles.COMPANY_ADMIN);
      if (adminRole) {
        const { UserRoleEntity, RolePermissionEntity } = await import('../entities/auth-entities');
        await this.dataSource.getRepository(UserRoleEntity).save(
          this.dataSource.getRepository(UserRoleEntity).create({
            companyId: company.id,
            userId: admin.id,
            roleId: adminRole.id,
          }),
        );
        const rpRepo = this.dataSource.getRepository(RolePermissionEntity);
        for (const p of allPermissions) {
          const perm = permissionMap.get(p.code);
          if (!perm) continue;
          const exists = await rpRepo.findOne({
            where: { companyId: company.id, roleId: adminRole.id, permissionId: perm.id },
          });
          if (!exists) {
            await rpRepo.save(
              rpRepo.create({
                companyId: company.id,
                roleId: adminRole.id,
                permissionId: perm.id,
              }),
            );
          }
        }
      }
    }

    // 5. 其他缴费费用类别（含二次加压、环卫费等散费）
    for (const cat of FEE_CATEGORY_SEEDS) {
      const exists = await this.feeCategoryRepo.findOne({ where: { companyId: company.id, code: cat.code } });
      if (!exists) {
        await this.feeCategoryRepo.save(
          this.feeCategoryRepo.create({ companyId: company.id, code: cat.code, name: cat.name, enabled: true }),
        );
      } else if (exists.name !== cat.name || exists.enabled === false) {
        exists.name = cat.name;
        exists.enabled = true;
        await this.feeCategoryRepo.save(exists);
      }
    }
    // 停用已下线类别（历史单据仍可查）：广告费、杂项费用
    for (const code of ['ADVERTISING', 'MISC']) {
      const retired = await this.feeCategoryRepo.findOne({
        where: { companyId: company.id, code },
      });
      if (retired && retired.enabled !== false) {
        retired.enabled = false;
        await this.feeCategoryRepo.save(retired);
      }
    }

    // 6. 五类收款方式
    for (const m of PAYMENT_METHOD_SEEDS) {
      const exists = await this.paymentMethodRepo.findOne({ where: { companyId: company.id, code: m.code } });
      if (!exists) {
        await this.paymentMethodRepo.save(this.paymentMethodRepo.create({ companyId: company.id, ...m }));
      }
    }

    // 7. 费用参数默认值（公司级，整数分口径）
    // 住房装修：面积×90×0.02=1.8；门面装修：面积×0.01×90=0.9
    // 住房物业费默认 1.2；门面一楼×2=2.0；门面二楼×0.7=0.7；垃圾×2.5
    const paramDefaults: { code: FeeParameterCode; value: number }[] = [
      { code: FeeParameterCode.DEPOSIT_DECORATION_AMOUNT, value: 200000 },
      { code: FeeParameterCode.DECORATION_MGMT_RATE, value: 180 },
      { code: FeeParameterCode.DECORATION_MGMT_RATE_COMMERCIAL, value: 90 },
      { code: FeeParameterCode.GARBAGE_TRANSPORT_RATE, value: 250 },
      { code: FeeParameterCode.PROPERTY_FEE_UNIT_PRICE, value: 120 },
      { code: FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL, value: 200 },
      { code: FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2, value: 70 },
    ];
    for (const param of paramDefaults) {
      const exists = await this.feeParameterRepo.findOne({
        where: { companyId: company.id, projectId: undefined as unknown as number | undefined, itemCode: param.code },
      });
      if (!exists) {
        await this.feeParameterRepo.save(
          this.feeParameterRepo.create({
            companyId: company.id,
            projectId: undefined,
            itemCode: param.code,
            value: param.value,
            effectiveAt: new Date().toISOString(),
            operatorId: undefined,
          }),
        );
        this.logger.log(`seed fee parameter ${FEE_PARAMETER_LABELS[param.code]} = ${param.value}`);
      } else if (
        param.code === FeeParameterCode.DECORATION_MGMT_RATE &&
        exists.value === 90 &&
        !exists.projectId
      ) {
        // 历史默认 0.9 元/㎡ → 纠正为面积×90×0.02=1.8 元/㎡（仅公司默认且仍为旧值时）
        await this.feeParameterRepo.save(
          this.feeParameterRepo.create({
            companyId: company.id,
            projectId: undefined,
            itemCode: param.code,
            value: 180,
            effectiveAt: new Date().toISOString(),
            operatorId: undefined,
          }),
        );
        this.logger.log('upgrade decoration mgmt rate 90 → 180 (面积×90×0.02)');
      }
    }

    // 8. 演示项目：仅显式开启时创建（SEED_DEMO_PROJECTS=true）
    // 生产清库后若每次启动都自动种回，会让「清空项目」看起来无效
    if (process.env.SEED_DEMO_PROJECTS === 'true') {
      const demoProjects = [
        { name: '卓信花园', landArea: 52000, address: '湖南省株洲市天元区长江南路 88 号' },
        { name: '滨江壹号', landArea: 38000, address: '湖南省株洲市芦淞区建设中路 168 号' },
        { name: '神农城公馆', landArea: 41000, address: '湖南省株洲市天元区神农大道 66 号' },
        { name: '河东馨苑', landArea: 28600, address: '湖南省株洲市荷塘区新华东路 128 号' },
      ];
      for (const demo of demoProjects) {
        const exists = await this.projectRepo.findOne({ where: { companyId: company.id, name: demo.name } });
        if (!exists) {
          await this.projectRepo.save(
            this.projectRepo.create({
              companyId: company.id,
              name: demo.name,
              landArea: Math.round(demo.landArea * 100),
              address: demo.address,
              status: 'active',
            }),
          );
          this.logger.log(`seed project: ${demo.name}`);
        }
      }
    } else {
      this.logger.log('skip demo projects (set SEED_DEMO_PROJECTS=true to enable)');
    }

    // 8.1 清理历史英文/测试项目名（不自动新建演示项目）
    const renamePool = ['石峰和园', '云龙金谷', '天元雅居', '芦淞翠庭', '荷塘锦绣', '清水塘府'];
    const dirty = (await this.projectRepo.find({ where: { companyId: company.id } })).filter(
      (p) => /^测试项目/.test(p.name) || /^test/i.test(p.name),
    );
    for (let i = 0; i < dirty.length; i++) {
      const p = dirty[i];
      const nextName = renamePool[i % renamePool.length];
      const clash = await this.projectRepo.findOne({ where: { companyId: company.id, name: nextName } });
      p.name = clash ? `${nextName}${i + 1}期` : nextName;
      if (!p.address) {
        p.address = `湖南省株洲市演示小区地址（原测试数据 ${p.id}）`;
      }
      await this.projectRepo.save(p);
      this.logger.log(`renamed demo project #${p.id} -> ${p.name}`);
    }

    // 9. 存量客户回填 person（身份证唯一身份）
    if (this.customerService) {
      const n = await this.customerService.backfillPersons(company.id);
      if (n > 0) this.logger.log(`backfilled person links for ${n} customers`);
    }
  }
}