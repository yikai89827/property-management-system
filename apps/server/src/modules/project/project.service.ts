import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  BillingAreaRule,
  BillingPriceRule,
  CommonStatus,
  ErrorCodes,
  FeeParameterCode,
  normalizeAreaRules,
  normalizePriceRules,
  parseParkingLayout,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { CustomerEntity, ProjectEntity } from '../../database/entities/org-entities';
import { ReceiptOrderEntity } from '../../database/entities/charging-entities';
import { UserProjectScopeEntity } from '../../database/entities/auth-entities';
import { FeeParameterService } from '../fee-parameter/fee-parameter.service';
import { TenantService } from '../../common/tenant/tenant.service';

@Injectable()
export class ProjectService {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    @InjectRepository(ReceiptOrderEntity) private readonly receiptRepo: Repository<ReceiptOrderEntity>,
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    private readonly feeParameterService: FeeParameterService,
    private readonly tenantService: TenantService,
  ) {}

  /** 项目创建：名称≤50、占地面积>0；同公司重名拒绝（PMS-2001） */
  async create(
    companyId: number,
    name: string,
    landArea: number,
    address?: string,
    areaCutoffDate?: string | null,
    beforeCutoffPrices?: {
      propertyFeeUnitPriceBeforeCutoff?: number | null;
      propertyFeeUnitPriceCommercialBeforeCutoff?: number | null;
      propertyFeeUnitPriceCommercialL2BeforeCutoff?: number | null;
    },
    billingRules?: {
      billingAreaRules?: unknown;
      billingPriceRules?: unknown;
      parkingLayout?: string | null;
    },
  ) {
    if (!name || name.length > 50) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目名称必填且不超过 50 字符');
    }
    if (!landArea || landArea <= 0) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '占地面积必须大于 0');
    }
    const exists = await this.projectRepo.findOne({ where: { companyId, name } });
    if (exists) {
      throw new BusinessException(ErrorCodes.PROJECT_NAME_DUP);
    }
    const saved = await this.projectRepo.save(
      this.projectRepo.create({
        companyId,
        name,
        landArea: Math.round(landArea * 100),
        address: address?.trim() || undefined,
        areaCutoffDate: this.normalizeCutoff(areaCutoffDate),
        propertyFeeUnitPriceBeforeCutoff: this.normalizeUnitPriceYuan(
          beforeCutoffPrices?.propertyFeeUnitPriceBeforeCutoff,
          '切换日前住房物业费单价',
        ),
        propertyFeeUnitPriceCommercialBeforeCutoff: this.normalizeUnitPriceYuan(
          beforeCutoffPrices?.propertyFeeUnitPriceCommercialBeforeCutoff,
          '切换日前门面一楼物业费单价',
        ),
        propertyFeeUnitPriceCommercialL2BeforeCutoff: this.normalizeUnitPriceYuan(
          beforeCutoffPrices?.propertyFeeUnitPriceCommercialL2BeforeCutoff,
          '切换日前门面二楼物业费单价',
        ),
        billingAreaRules: this.serializeAreaRules(billingRules?.billingAreaRules),
        billingPriceRules: this.serializePriceRules(billingRules?.billingPriceRules),
        parkingLayout: parseParkingLayout(billingRules?.parkingLayout),
        status: CommonStatus.ACTIVE,
      }),
    );
    const created = this.toView(saved);
    const tenant = this.tenantService.get();
    if (tenant?.userId && !tenant.allProjectsScope) {
      const scopeRepo = this.projectRepo.manager.getRepository(UserProjectScopeEntity);
      await scopeRepo.save(scopeRepo.create({ companyId, userId: tenant.userId, projectId: saved.id }));
      tenant.projectScopes = [...new Set([...(tenant.projectScopes ?? []), saved.id])];
    }
    return created;
  }

  async list(companyId: number, page = 1, pageSize = 20) {
    const allowed = this.tenantService.allowedProjectIds();
    if (allowed && allowed.length === 0) {
      return { list: [], total: 0, page, pageSize };
    }
    const [list, total] = await this.projectRepo.findAndCount({
      where: allowed ? { companyId, id: In(allowed) } : { companyId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const withStats = await Promise.all(
      list.map(async (p) => {
        const customerCount = await this.customerRepo
          .createQueryBuilder('c')
          .where('c.companyId = :companyId', { companyId })
          .andWhere('c.projectId = :projectId', { projectId: p.id })
          .andWhere('c.deletedAt IS NULL')
          .getCount();
        const feeItems = await this.feeParameterService.currentWithSource(companyId, p.id);
        const unit = feeItems.find((i) => i.itemCode === FeeParameterCode.PROPERTY_FEE_UNIT_PRICE);
        const unitL1 = feeItems.find(
          (i) => i.itemCode === FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL,
        );
        const unitL2 = feeItems.find(
          (i) => i.itemCode === FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2,
        );
        return {
          ...this.toView(p),
          customerCount,
          propertyFeeUnitPrice: unit?.value ?? 0,
          propertyFeeSource: unit?.source ?? 'company',
          propertyFeeUnitPriceCommercial: unitL1?.value ?? 200,
          propertyFeeCommercialSource: unitL1?.source ?? 'company',
          propertyFeeUnitPriceCommercialL2: unitL2?.value ?? 70,
          propertyFeeCommercialL2Source: unitL2?.source ?? 'company',
        };
      }),
    );
    return { list: withStats, total, page, pageSize };
  }

  /** 项目费用参数（含来源） */
  async feeParameters(companyId: number, projectId: number) {
    await this.detail(companyId, projectId);
    return this.feeParameterService.currentWithSource(companyId, projectId);
  }

  /** 调整项目级费用参数（新增版本，仅影响新单） */
  async updateFeeParameter(
    companyId: number,
    userId: number,
    projectId: number,
    itemCode: FeeParameterCode,
    value: number,
  ) {
    await this.detail(companyId, projectId);
    return this.feeParameterService.update(companyId, userId, { itemCode, projectId, value });
  }

  async detail(companyId: number, id: number) {
    const project = await this.projectRepo.findOne({ where: { id, companyId } });
    if (!project) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在');
    this.tenantService.assertProjectAccess(id);
    return this.toView(project);
  }

  /** 项目修改（历史收款单快照不回溯） */
  async update(
    companyId: number,
    id: number,
    patch: {
      name?: string;
      landArea?: number;
      address?: string;
      status?: string;
      areaCutoffDate?: string | null;
      propertyFeeUnitPriceBeforeCutoff?: number | null;
      propertyFeeUnitPriceCommercialBeforeCutoff?: number | null;
      propertyFeeUnitPriceCommercialL2BeforeCutoff?: number | null;
      billingAreaRules?: unknown;
      billingPriceRules?: unknown;
      parkingLayout?: string | null;
    },
  ) {
    const project = await this.projectRepo.findOne({ where: { id, companyId } });
    if (!project) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在');
    this.tenantService.assertProjectAccess(id);
    if (patch.name) {
      if (patch.name.length > 50) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目名称不超过 50 字符');
      }
      if (patch.name !== project.name) {
        const exists = await this.projectRepo.findOne({ where: { companyId, name: patch.name } });
        if (exists) throw new BusinessException(ErrorCodes.PROJECT_NAME_DUP);
        project.name = patch.name;
      }
    }
    if (patch.landArea !== undefined) {
      if (patch.landArea <= 0) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '占地面积必须大于 0');
      project.landArea = Math.round(patch.landArea * 100);
    }
    if (patch.address !== undefined) {
      project.address = patch.address.trim() || undefined;
    }
    if (patch.areaCutoffDate !== undefined) {
      project.areaCutoffDate = this.normalizeCutoff(patch.areaCutoffDate);
    }
    if (patch.propertyFeeUnitPriceBeforeCutoff !== undefined) {
      project.propertyFeeUnitPriceBeforeCutoff = this.normalizeUnitPriceYuan(
        patch.propertyFeeUnitPriceBeforeCutoff,
        '切换日前住房物业费单价',
      );
    }
    if (patch.propertyFeeUnitPriceCommercialBeforeCutoff !== undefined) {
      project.propertyFeeUnitPriceCommercialBeforeCutoff = this.normalizeUnitPriceYuan(
        patch.propertyFeeUnitPriceCommercialBeforeCutoff,
        '切换日前门面一楼物业费单价',
      );
    }
    if (patch.propertyFeeUnitPriceCommercialL2BeforeCutoff !== undefined) {
      project.propertyFeeUnitPriceCommercialL2BeforeCutoff = this.normalizeUnitPriceYuan(
        patch.propertyFeeUnitPriceCommercialL2BeforeCutoff,
        '切换日前门面二楼物业费单价',
      );
    }
    if (patch.billingAreaRules !== undefined) {
      project.billingAreaRules = this.serializeAreaRules(patch.billingAreaRules);
      project.areaCutoffDate = null;
    }
    if (patch.billingPriceRules !== undefined) {
      project.billingPriceRules = this.serializePriceRules(patch.billingPriceRules);
      project.propertyFeeUnitPriceBeforeCutoff = null;
      project.propertyFeeUnitPriceCommercialBeforeCutoff = null;
      project.propertyFeeUnitPriceCommercialL2BeforeCutoff = null;
    }
    if (patch.parkingLayout !== undefined) {
      project.parkingLayout = parseParkingLayout(patch.parkingLayout);
    }
    if (patch.status && Object.values(CommonStatus).includes(patch.status as CommonStatus)) {
      project.status = patch.status;
    }
    const saved = await this.projectRepo.save(project);
    const hasReceipts = await this.receiptRepo.findOne({ where: { companyId, projectId: id } });
    return { ...this.toView(saved), hasReceipts: !!hasReceipts };
  }

  async findAllInScope(companyId: number): Promise<ProjectEntity[]> {
    const allowed = this.tenantService.allowedProjectIds();
    if (allowed && allowed.length === 0) return [];
    return this.projectRepo.find({
      where: allowed
        ? { companyId, status: CommonStatus.ACTIVE, id: In(allowed) }
        : { companyId, status: CommonStatus.ACTIVE },
      order: { name: 'ASC' },
    });
  }

  /** 下拉选项（轻量，供全局项目切换器） */
  async options(companyId: number) {
    const list = await this.findAllInScope(companyId);
    return list.map((p) => ({
      id: p.id,
      name: p.name,
      address: p.address ?? '',
      landArea: p.landArea / 100,
      parkingLayout: parseParkingLayout(p.parkingLayout),
    }));
  }

  private normalizeCutoff(value?: string | null): string | null {
    if (value == null || String(value).trim() === '') return null;
    const s = String(value).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '面积口径切换日格式须为 YYYY-MM-DD');
    }
    return s;
  }

  /** 前端按元传入；空值表示沿用现行单价。入库为分。 */
  private normalizeUnitPriceYuan(value: number | null | undefined, label: string): number | null {
    if (value == null || value === ('' as unknown)) return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, `${label}必须大于 0`);
    }
    return Math.round(n * 100);
  }

  private fenToYuanOrNull(value?: number | null): number | null {
    if (value == null || !(Number(value) > 0)) return null;
    return Number(value) / 100;
  }

  private serializeAreaRules(raw: unknown): string | null {
    const rules = normalizeAreaRules(raw);
    return rules.length ? JSON.stringify(rules) : null;
  }

  private serializePriceRules(raw: unknown): string | null {
    const incoming = Array.isArray(raw) ? raw : [];
    const asFen = incoming.map((item) => {
      const rec = (item ?? {}) as Record<string, unknown>;
      return {
        effectiveFrom: rec.effectiveFrom,
        residential: this.yuanToFenOrNull(rec.residential, '住房物业费单价'),
        commercialL1: this.yuanToFenOrNull(rec.commercialL1, '门面一楼物业费单价'),
        commercialL2: this.yuanToFenOrNull(rec.commercialL2, '门面二楼物业费单价'),
      };
    });
    const rules = normalizePriceRules(asFen);
    return rules.length ? JSON.stringify(rules) : null;
  }

  private yuanToFenOrNull(value: unknown, label: string): number | null {
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, `${label}必须大于 0`);
    }
    return Math.round(n * 100);
  }

  private areaRulesView(p: ProjectEntity): BillingAreaRule[] {
    const rules = normalizeAreaRules(p.billingAreaRules);
    if (rules.length) return rules;
    const cut = p.areaCutoffDate?.slice(0, 10);
    return cut ? [{ effectiveFrom: cut, areaKind: 'immovable' }] : [];
  }

  private priceRulesView(p: ProjectEntity): Array<BillingPriceRule & { residentialYuan?: number | null }> {
    return normalizePriceRules(p.billingPriceRules).map((rule) => ({
      effectiveFrom: rule.effectiveFrom,
      residential: this.fenToYuanOrNull(rule.residential),
      commercialL1: this.fenToYuanOrNull(rule.commercialL1),
      commercialL2: this.fenToYuanOrNull(rule.commercialL2),
    }));
  }

  private toView(p: ProjectEntity) {
    return {
      id: p.id,
      companyId: p.companyId,
      name: p.name,
      address: p.address ?? '',
      landArea: p.landArea / 100,
      areaCutoffDate: p.areaCutoffDate ?? null,
      propertyFeeUnitPriceBeforeCutoff: this.fenToYuanOrNull(p.propertyFeeUnitPriceBeforeCutoff),
      propertyFeeUnitPriceCommercialBeforeCutoff: this.fenToYuanOrNull(p.propertyFeeUnitPriceCommercialBeforeCutoff),
      propertyFeeUnitPriceCommercialL2BeforeCutoff: this.fenToYuanOrNull(
        p.propertyFeeUnitPriceCommercialL2BeforeCutoff,
      ),
      billingAreaRules: this.areaRulesView(p),
      billingPriceRules: this.priceRulesView(p),
      parkingLayout: parseParkingLayout(p.parkingLayout),
      status: p.status,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }
}
