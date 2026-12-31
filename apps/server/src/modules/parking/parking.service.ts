import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  ChargingPileBilling,
  ChargingPileStatus,
  ErrorCodes,
  ParkingKind,
  ParkingStatus,
  defaultParkingKind,
  parseParkingKind,
  parseParkingLayout,
  parseParkingStatus,
  yuanToFen,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { TenantService } from '../../common/tenant/tenant.service';
import { CustomerEntity, ProjectEntity } from '../../database/entities/org-entities';
import {
  ChargingPileEntity,
  ParkingSpaceEntity,
  PayerProfileEntity,
} from '../../database/entities/parking-entities';

@Injectable()
export class ParkingService {
  constructor(
    @InjectRepository(ParkingSpaceEntity) private readonly spaceRepo: Repository<ParkingSpaceEntity>,
    @InjectRepository(ChargingPileEntity) private readonly pileRepo: Repository<ChargingPileEntity>,
    @InjectRepository(PayerProfileEntity) private readonly payerRepo: Repository<PayerProfileEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    private readonly tenantService: TenantService,
  ) {}

  async listSpaces(
    companyId: number,
    query: { projectId?: number; keyword?: string; status?: string; page?: number; pageSize?: number },
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const qb = this.spaceRepo
      .createQueryBuilder('s')
      .where('s.companyId = :companyId', { companyId })
      .andWhere('s.deletedAt IS NULL')
      .orderBy('s.code', 'ASC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    this.tenantService.applyProjectScope(qb, 's.projectId', query.projectId);
    if (query.status) qb.andWhere('s.status = :status', { status: query.status });
    if (query.keyword?.trim()) {
      const kw = `%${query.keyword.trim()}%`;
      qb.andWhere('(s.code LIKE :kw OR s.userName LIKE :kw OR s.plateNo LIKE :kw)', { kw });
    }
    const [list, total] = await qb.getManyAndCount();
    const linkedIds = [...new Set(list.map((s) => s.linkedCustomerId).filter((id): id is number => !!id))];
    const customers = linkedIds.length
      ? await this.customerRepo.find({ where: { companyId, id: In(linkedIds) } })
      : [];
    const customerMap = new Map(customers.map((c) => [c.id, c]));
    const projects = await this.projectRepo.find({ where: { companyId } });
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    return {
      list: list.map((s) => this.spaceView(s, projectMap.get(s.projectId), customerMap.get(s.linkedCustomerId ?? 0))),
      total,
      page,
      pageSize,
    };
  }

  async spaceOptions(companyId: number, projectId: number) {
    this.tenantService.assertProjectAccess(projectId);
    const list = await this.spaceRepo.find({
      where: { companyId, projectId },
      order: { code: 'ASC' },
    });
    return list
      .filter((s) => !s.deletedAt)
      .map((s) => ({
        id: s.id,
        code: s.code,
        kind: s.kind,
        userName: s.userName ?? '',
        userPhone: s.userPhone ?? '',
        linkedCustomerId: s.linkedCustomerId ?? null,
        status: s.status,
      }));
  }

  async pileOptions(companyId: number, projectId: number) {
    this.tenantService.assertProjectAccess(projectId);
    const list = await this.pileRepo.find({
      where: { companyId, projectId },
      order: { code: 'ASC' },
    });
    const active = list.filter((p) => !p.deletedAt && p.status === ChargingPileStatus.ACTIVE);
    const spaceIds = [...new Set(active.map((p) => p.parkingSpaceId).filter((id): id is number => !!id))];
    const spaces = spaceIds.length ? await this.spaceRepo.find({ where: { id: In(spaceIds) } }) : [];
    const spaceMap = new Map(spaces.filter((s) => !s.deletedAt).map((s) => [s.id, s]));
    return active.map((p) => {
      const space = spaceMap.get(p.parkingSpaceId ?? 0);
      return {
        id: p.id,
        code: p.code,
        parkingSpaceId: p.parkingSpaceId ?? null,
        parkingCode: space?.code ?? '',
        billingMode: p.billingMode,
        monthlyFeeFen: p.monthlyFeeFen ?? null,
        unitPriceFen: p.unitPriceFen ?? null,
        userName: space?.userName ?? '',
        userPhone: space?.userPhone ?? '',
        linkedCustomerId: space?.linkedCustomerId ?? null,
        status: p.status,
      };
    });
  }

  async createSpace(
    companyId: number,
    input: {
      projectId: number;
      code: string;
      kind?: string;
      area?: number;
      spec?: string;
      status?: string;
      userName?: string;
      userPhone?: string;
      linkedCustomerId?: number | null;
      plateNo?: string;
      remark?: string;
    },
  ) {
    const project = await this.requireProject(companyId, input.projectId);
    const code = String(input.code ?? '').trim();
    if (!code) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '编号必填');
    const exists = await this.spaceRepo.findOne({ where: { companyId, projectId: input.projectId, code } });
    if (exists && !exists.deletedAt) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该编号已存在');
    }
    const linked = await this.resolveLinkedCustomer(companyId, input.projectId, input.linkedCustomerId);
    const userName = String(input.userName ?? '').trim() || linked?.name || null;
    const profile = userName
      ? await this.upsertProfile(companyId, input.projectId, {
          name: userName,
          phone: String(input.userPhone ?? '').trim() || undefined,
          linkedCustomerId: linked?.id ?? null,
        })
      : null;
    const fields = {
      companyId,
      projectId: input.projectId,
      code,
      kind: parseParkingKind(input.kind, defaultParkingKind(project.parkingLayout)),
      areaFen: input.area != null && Number(input.area) > 0 ? yuanToFen(Number(input.area)) : null,
      spec: String(input.spec ?? '').trim() || null,
      status: parseParkingStatus(input.status),
      userName,
      userPhone: String(input.userPhone ?? '').trim() || null,
      linkedCustomerId: linked?.id ?? null,
      payerProfileId: profile?.id ?? null,
      plateNo: String(input.plateNo ?? '').trim() || null,
      remark: String(input.remark ?? '').trim() || null,
      deletedAt: null as string | null,
    };
    const saved = exists
      ? await this.spaceRepo.save({ ...exists, ...fields })
      : await this.spaceRepo.save(this.spaceRepo.create(fields));
    return this.spaceView(saved, project, linked);
  }

  async updateSpace(
    companyId: number,
    id: number,
    patch: {
      code?: string;
      kind?: string;
      area?: number | null;
      spec?: string;
      status?: string;
      userName?: string;
      userPhone?: string;
      linkedCustomerId?: number | null;
      plateNo?: string;
      remark?: string;
    },
  ) {
    const space = await this.getSpace(companyId, id);
    if (patch.code != null) {
      const code = String(patch.code).trim();
      if (!code) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '编号必填');
      if (code !== space.code) {
        const exists = await this.spaceRepo.findOne({
          where: { companyId, projectId: space.projectId, code },
        });
        if (exists && exists.id !== space.id) {
          if (!exists.deletedAt) {
            throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该编号已存在');
          }
          await this.releaseDeletedSpaceCode(exists);
        }
        space.code = code;
      }
    }
    if (patch.kind) space.kind = parseParkingKind(patch.kind, space.kind as ParkingKind);
    if (patch.area !== undefined) {
      space.areaFen = patch.area != null && Number(patch.area) > 0 ? yuanToFen(Number(patch.area)) : null;
    }
    if (patch.spec !== undefined) space.spec = String(patch.spec).trim() || null;
    if (patch.status) space.status = parseParkingStatus(patch.status);
    if (patch.userName !== undefined) space.userName = String(patch.userName).trim() || null;
    if (patch.userPhone !== undefined) space.userPhone = String(patch.userPhone).trim() || null;
    if (patch.plateNo !== undefined) space.plateNo = String(patch.plateNo).trim() || null;
    if (patch.remark !== undefined) space.remark = String(patch.remark).trim() || null;
    if (patch.linkedCustomerId !== undefined) {
      const linked = await this.resolveLinkedCustomer(companyId, space.projectId, patch.linkedCustomerId);
      space.linkedCustomerId = linked?.id ?? null;
    }
    if (space.userName) {
      const profile = await this.upsertProfile(companyId, space.projectId, {
        name: space.userName,
        phone: space.userPhone ?? undefined,
        linkedCustomerId: space.linkedCustomerId ?? null,
      });
      space.payerProfileId = profile.id;
    }
    const saved = await this.spaceRepo.save(space);
    const project = await this.projectRepo.findOne({ where: { id: saved.projectId, companyId } });
    const linked = saved.linkedCustomerId
      ? await this.customerRepo.findOne({ where: { id: saved.linkedCustomerId, companyId } })
      : null;
    return this.spaceView(saved, project, linked);
  }

  async removeSpace(companyId: number, id: number) {
    const space = await this.getSpace(companyId, id);
    space.deletedAt = new Date().toISOString();
    await this.spaceRepo.save(space);
    return { id };
  }

  async importSpaces(companyId: number, projectId: number, rows: Record<string, unknown>[]) {
    this.tenantService.assertProjectAccess(projectId);
    const project = await this.requireProject(companyId, projectId);
    const failed: { row: number; code?: string; reason: string }[] = [];
    let successCount = 0;
    const get = (row: Record<string, unknown>, ...keys: string[]) => {
      for (const k of keys) {
        if (row[k] != null && String(row[k]).trim() !== '') return row[k];
      }
      return undefined;
    };
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] ?? {};
      const code = String(get(row, '编号', '车库编号', '车位号', 'code') ?? '').trim();
      try {
        if (!code) throw new Error('编号必填');
        const linkedRoomNo = String(get(row, '关联房号', 'linkedRoomNo') ?? '').trim();
        let linkedCustomerId: number | null = null;
        if (linkedRoomNo) {
          const linked = await this.customerRepo.findOne({
            where: { companyId, projectId, roomNo: linkedRoomNo },
          });
          if (!linked || linked.deletedAt) throw new Error(`关联房号不存在：${linkedRoomNo}`);
          linkedCustomerId = linked.id;
        }
        const existing = await this.spaceRepo.findOne({ where: { companyId, projectId, code } });
        const payload = {
          projectId,
          code,
          kind: String(get(row, '类型', 'kind') ?? defaultParkingKind(project.parkingLayout)),
          area: get(row, '面积', 'area') != null ? Number(get(row, '面积', 'area')) : undefined,
          spec: String(get(row, '规格', 'spec') ?? ''),
          status: String(get(row, '状态', 'status') ?? '空置'),
          userName: String(get(row, '使用人', '客户名称', 'userName') ?? ''),
          userPhone: String(get(row, '电话', '手机号', 'userPhone') ?? ''),
          linkedCustomerId,
          plateNo: String(get(row, '车牌', 'plateNo') ?? ''),
          remark: String(get(row, '备注', 'remark') ?? ''),
        };
        if (existing && !existing.deletedAt) {
          await this.updateSpace(companyId, existing.id, payload);
        } else {
          if (existing?.deletedAt) {
            existing.deletedAt = null;
            await this.spaceRepo.save(existing);
            await this.updateSpace(companyId, existing.id, payload);
          } else {
            await this.createSpace(companyId, payload);
          }
        }
        successCount += 1;
      } catch (e: unknown) {
        failed.push({
          row: i + 2,
          code: code || undefined,
          reason: e instanceof Error ? e.message : '导入失败',
        });
      }
    }
    return { total: rows.length, successCount, failedCount: failed.length, failed };
  }

  async listPiles(
    companyId: number,
    query: { projectId?: number; keyword?: string; page?: number; pageSize?: number },
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const qb = this.pileRepo
      .createQueryBuilder('p')
      .where('p.companyId = :companyId', { companyId })
      .andWhere('p.deletedAt IS NULL')
      .orderBy('p.code', 'ASC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    this.tenantService.applyProjectScope(qb, 'p.projectId', query.projectId);
    if (query.keyword?.trim()) {
      qb.andWhere('p.code LIKE :kw', { kw: `%${query.keyword.trim()}%` });
    }
    const [list, total] = await qb.getManyAndCount();
    const spaceIds = [...new Set(list.map((p) => p.parkingSpaceId).filter((id): id is number => !!id))];
    const spaces = spaceIds.length ? await this.spaceRepo.find({ where: { id: In(spaceIds) } }) : [];
    const spaceMap = new Map(spaces.map((s) => [s.id, s]));
    return {
      list: list.map((p) => this.pileView(p, spaceMap.get(p.parkingSpaceId ?? 0))),
      total,
      page,
      pageSize,
    };
  }

  async createPile(
    companyId: number,
    input: {
      projectId: number;
      code: string;
      parkingSpaceId?: number | null;
      status?: string;
      billingMode?: string;
      monthlyFeeYuan?: number | null;
      unitPriceYuan?: number | null;
      remark?: string;
    },
  ) {
    await this.requireProject(companyId, input.projectId);
    const code = String(input.code ?? '').trim();
    if (!code) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '桩编号必填');
    const exists = await this.pileRepo.findOne({ where: { companyId, projectId: input.projectId, code } });
    if (exists && !exists.deletedAt) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该桩编号已存在');
    }
    if (input.parkingSpaceId) await this.getSpace(companyId, input.parkingSpaceId);
    const fields = {
      companyId,
      projectId: input.projectId,
      code,
      parkingSpaceId: input.parkingSpaceId ?? null,
      status: this.parsePileStatus(input.status),
      billingMode:
        input.billingMode === ChargingPileBilling.MONTHLY ? ChargingPileBilling.MONTHLY : ChargingPileBilling.METER,
      monthlyFeeFen:
        input.monthlyFeeYuan != null && Number(input.monthlyFeeYuan) > 0
          ? yuanToFen(Number(input.monthlyFeeYuan))
          : null,
      unitPriceFen:
        input.unitPriceYuan != null && Number(input.unitPriceYuan) > 0
          ? yuanToFen(Number(input.unitPriceYuan))
          : null,
      remark: String(input.remark ?? '').trim() || null,
      deletedAt: null as string | null,
    };
    const saved = exists
      ? await this.pileRepo.save({ ...exists, ...fields })
      : await this.pileRepo.save(this.pileRepo.create(fields));
    const space = saved.parkingSpaceId ? await this.spaceRepo.findOne({ where: { id: saved.parkingSpaceId } }) : null;
    return this.pileView(saved, space);
  }

  async updatePile(
    companyId: number,
    id: number,
    patch: {
      code?: string;
      parkingSpaceId?: number | null;
      status?: string;
      billingMode?: string;
      monthlyFeeYuan?: number | null;
      unitPriceYuan?: number | null;
      remark?: string;
    },
  ) {
    const pile = await this.getPile(companyId, id);
    if (patch.code != null) {
      const code = String(patch.code).trim();
      if (!code) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '桩编号必填');
      pile.code = code;
    }
    if (patch.parkingSpaceId !== undefined) {
      if (patch.parkingSpaceId) await this.getSpace(companyId, patch.parkingSpaceId);
      pile.parkingSpaceId = patch.parkingSpaceId ?? null;
    }
    if (patch.status) pile.status = this.parsePileStatus(patch.status);
    if (patch.billingMode) {
      pile.billingMode =
        patch.billingMode === ChargingPileBilling.MONTHLY ? ChargingPileBilling.MONTHLY : ChargingPileBilling.METER;
    }
    if (patch.monthlyFeeYuan !== undefined) {
      pile.monthlyFeeFen =
        patch.monthlyFeeYuan != null && Number(patch.monthlyFeeYuan) > 0 ? yuanToFen(Number(patch.monthlyFeeYuan)) : null;
    }
    if (patch.unitPriceYuan !== undefined) {
      pile.unitPriceFen =
        patch.unitPriceYuan != null && Number(patch.unitPriceYuan) > 0 ? yuanToFen(Number(patch.unitPriceYuan)) : null;
    }
    if (patch.remark !== undefined) pile.remark = String(patch.remark).trim() || null;
    const saved = await this.pileRepo.save(pile);
    const space = saved.parkingSpaceId ? await this.spaceRepo.findOne({ where: { id: saved.parkingSpaceId } }) : null;
    return this.pileView(saved, space);
  }

  async removePile(companyId: number, id: number) {
    const pile = await this.getPile(companyId, id);
    pile.deletedAt = new Date().toISOString();
    await this.pileRepo.save(pile);
    return { id };
  }

  async listProfiles(companyId: number, projectId: number, keyword?: string) {
    this.tenantService.assertProjectAccess(projectId);
    const qb = this.payerRepo
      .createQueryBuilder('p')
      .where('p.companyId = :companyId', { companyId })
      .andWhere('p.projectId = :projectId', { projectId })
      .andWhere('p.deletedAt IS NULL')
      .orderBy('p.updatedAt', 'DESC')
      .take(50);
    if (keyword?.trim()) {
      qb.andWhere('(p.name LIKE :kw OR p.phone LIKE :kw)', { kw: `%${keyword.trim()}%` });
    }
    const list = await qb.getMany();
    return list.map((p) => ({
      id: p.id,
      name: p.name,
      phone: p.phone ?? '',
      linkedCustomerId: p.linkedCustomerId ?? null,
    }));
  }

  private async requireProject(companyId: number, projectId: number) {
    this.tenantService.assertProjectAccess(projectId);
    const project = await this.projectRepo.findOne({ where: { id: projectId, companyId } });
    if (!project) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在');
    return project;
  }

  private async getSpace(companyId: number, id: number) {
    const space = await this.spaceRepo.findOne({ where: { id, companyId } });
    if (!space || space.deletedAt) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '车库/车位不存在');
    this.tenantService.assertProjectAccess(space.projectId);
    return space;
  }

  private async getPile(companyId: number, id: number) {
    const pile = await this.pileRepo.findOne({ where: { id, companyId } });
    if (!pile || pile.deletedAt) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '充电桩不存在');
    this.tenantService.assertProjectAccess(pile.projectId);
    return pile;
  }

  /** 软删记录仍占用唯一编号；改号前先腾出已删编号，避免撞唯一索引 */
  private async releaseDeletedSpaceCode(space: ParkingSpaceEntity) {
    space.code = `${space.code}#deleted-${space.id}`;
    await this.spaceRepo.save(space);
  }

  private async resolveLinkedCustomer(companyId: number, projectId: number, linkedCustomerId?: number | null) {
    if (!linkedCustomerId) return null;
    const customer = await this.customerRepo.findOne({ where: { id: linkedCustomerId, companyId, projectId } });
    if (!customer || customer.deletedAt) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '关联的业主/租户不存在');
    }
    return customer;
  }

  private async upsertProfile(
    companyId: number,
    projectId: number,
    input: { name: string; phone?: string; linkedCustomerId?: number | null },
  ) {
    const candidates = await this.payerRepo.find({ where: { companyId, projectId, name: input.name } });
    const existing = candidates.find((p) => !p.deletedAt && String(p.phone ?? '') === String(input.phone ?? ''));
    if (existing) {
      existing.linkedCustomerId = input.linkedCustomerId ?? existing.linkedCustomerId;
      return this.payerRepo.save(existing);
    }
    return this.payerRepo.save(
      this.payerRepo.create({
        companyId,
        projectId,
        name: input.name,
        phone: input.phone ?? null,
        linkedCustomerId: input.linkedCustomerId ?? null,
      }),
    );
  }

  private parsePileStatus(raw?: string) {
    if (raw === ChargingPileStatus.DISABLED || raw === '停用') return ChargingPileStatus.DISABLED;
    if (raw === ChargingPileStatus.FAULT || raw === '故障') return ChargingPileStatus.FAULT;
    return ChargingPileStatus.ACTIVE;
  }

  private spaceView(s: ParkingSpaceEntity, project?: ProjectEntity | null, linked?: CustomerEntity | null) {
    return {
      id: s.id,
      projectId: s.projectId,
      projectName: project?.name ?? '',
      parkingLayout: parseParkingLayout(project?.parkingLayout),
      code: s.code,
      kind: s.kind,
      areaFen: s.areaFen ?? null,
      spec: s.spec ?? '',
      status: s.status,
      userName: s.userName ?? '',
      userPhone: s.userPhone ?? '',
      linkedCustomerId: s.linkedCustomerId ?? null,
      linkedCustomerName: linked?.name ?? '',
      linkedRoomNo: linked?.roomNo ?? '',
      plateNo: s.plateNo ?? '',
      remark: s.remark ?? '',
    };
  }

  private pileView(p: ChargingPileEntity, space?: ParkingSpaceEntity | null) {
    return {
      id: p.id,
      projectId: p.projectId,
      code: p.code,
      parkingSpaceId: p.parkingSpaceId ?? null,
      parkingCode: space?.code ?? '',
      status: p.status,
      billingMode: p.billingMode,
      monthlyFeeFen: p.monthlyFeeFen ?? null,
      unitPriceFen: p.unitPriceFen ?? null,
      remark: p.remark ?? '',
    };
  }
}
