import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  AdminInboxType,
  BuiltInRoles,
  ErrorCodes,
  FeeParameterCode,
  HouseStatus,
  HouseStatusTransitionMatrix,
  isRoomNoMatch,
  isVacantDiscountEligible,
  LedgerStatus,
  normalizeHouseStatus,
  normalizeRoomNo,
  PropertyType,
  PROPERTY_TYPE_LABELS,
  normalizePropertyType,
  ResidentType,
  roomNoLookupCandidates,
  yuanToFen,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { CryptoService, isValidIdCard, isValidPhone, isValidPlateNo } from '../../common/crypto/crypto.service';
import {
  excelInstantToYmd,
  excelSerialToYmd,
  extractImportPhone,
  pickImportValue,
} from './customer-import.util';
import { TenantService } from '../../common/tenant/tenant.service';
import {
  CustomerChangeLogEntity,
  CustomerEntity,
  DecorateFilingEntity,
  OwnershipHistoryEntity,
  PersonEntity,
  ProjectEntity,
  VehiclePlateEntity,
} from '../../database/entities/org-entities';
import { ExtKeyRegistryEntity, RoleEntity, UserEntity, UserRoleEntity } from '../../database/entities/auth-entities';
import { PropertyFeeLedgerEntity, ReceiptOrderEntity } from '../../database/entities/charging-entities';
import { FeeParameterService } from '../fee-parameter/fee-parameter.service';
import { FeeCalculationService } from '../fee-calculation/fee-calculation.service';
import { AdminInboxService } from '../admin-inbox/admin-inbox.service';

const SENSITIVE_FIELDS = new Set(['phone', 'idCard']);
/** 档案确认后需解锁才能改的核心字段 */
/** 核心档案字段（变更会写变更历史；有 customer:update 即可改） */
const PROTECTED_PROFILE_FIELDS = new Set([
  'name',
  'phone',
  'idCard',
  'roomNo',
  'houseArea',
  'immovableArea',
  'feeStartDate',
  'contractDate',
  'decorateDate',
  'deliveryDate',
  'depositBalanceYuan',
  'residentType',
  'propertyType',
  'projectId',
]);
const PROFILE_UNLOCK_TTL_MS = 30 * 60 * 1000;

function normalizeChangeLogText(value: unknown): string {
  if (value == null) return '';
  return String(value).trim();
}

/** 变更留痕只记录真正改过的值；空串/空值视为相同，面积等数字按数值比较 */
function isSameChangeLogValue(oldValue: unknown, newValue: unknown): boolean {
  const a = normalizeChangeLogText(oldValue);
  const b = normalizeChangeLogText(newValue);
  if (a === b) return true;
  if (a === '' || b === '') return false;
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

@Injectable()
export class CustomerService {
  private readonly crypto = new CryptoService();

  constructor(
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    @InjectRepository(PersonEntity) private readonly personRepo: Repository<PersonEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    @InjectRepository(VehiclePlateEntity) private readonly plateRepo: Repository<VehiclePlateEntity>,
    @InjectRepository(CustomerChangeLogEntity) private readonly changeLogRepo: Repository<CustomerChangeLogEntity>,
    @InjectRepository(OwnershipHistoryEntity) private readonly ownershipRepo: Repository<OwnershipHistoryEntity>,
    @InjectRepository(DecorateFilingEntity) private readonly decorateRepo: Repository<DecorateFilingEntity>,
    @InjectRepository(ReceiptOrderEntity) private readonly receiptRepo: Repository<ReceiptOrderEntity>,
    @InjectRepository(PropertyFeeLedgerEntity) private readonly ledgerRepo: Repository<PropertyFeeLedgerEntity>,
    @InjectRepository(ExtKeyRegistryEntity) private readonly extKeyRepo: Repository<ExtKeyRegistryEntity>,
    @InjectRepository(UserEntity) private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(UserRoleEntity) private readonly userRoleRepo: Repository<UserRoleEntity>,
    @InjectRepository(RoleEntity) private readonly roleRepo: Repository<RoleEntity>,
    private readonly tenantService: TenantService,
    private readonly feeParameterService: FeeParameterService,
    private readonly adminInboxService: AdminInboxService,
  ) {}

  isProfileLocked(customer: CustomerEntity): boolean {
    if (!customer.profileConfirmedAt) return false;
    if (customer.profileUnlockUntil && new Date(customer.profileUnlockUntil).getTime() > Date.now()) {
      return false;
    }
    return true;
  }

  /**
   * 自然人 upsert：
   * - 有身份证：仍按身份证唯一；
   * - 无身份证（历史台账常见）：按手机号唯一，姓名须一致。
   * 同一人可绑定多个项目/房号。
   */
  async ensurePerson(
    companyId: number,
    input: { name: string; phone: string; idCard?: string },
  ): Promise<PersonEntity> {
    if (!isValidPhone(input.phone)) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '电话须为国内手机号格式');
    }
    const phoneBlind = this.crypto.blindIndex(input.phone);
    const idCard = input.idCard?.trim().toUpperCase() || '';

    if (idCard) {
      if (!isValidIdCard(idCard)) throw new BusinessException(ErrorCodes.ID_CARD_INVALID);
      const blind = this.crypto.blindIndex(idCard);
      let person = await this.personRepo.findOne({ where: { companyId, idCardBlindIndex: blind } });
      if (!person) {
        // 同手机号已存在无证档案时，补录身份证
        person = await this.personRepo.findOne({ where: { companyId, phoneBlindIndex: phoneBlind } });
        if (person) {
          if (person.name !== input.name) {
            throw new BusinessException(ErrorCodes.ID_CARD_PERSON_MISMATCH, '该手机号已绑定其他姓名');
          }
          person.idCardEncrypted = this.crypto.encrypt(idCard);
          person.idCardBlindIndex = blind;
          return this.personRepo.save(person);
        }
        return this.personRepo.save(
          this.personRepo.create({
            companyId,
            name: input.name,
            phoneEncrypted: this.crypto.encrypt(input.phone),
            phoneBlindIndex: phoneBlind,
            idCardEncrypted: this.crypto.encrypt(idCard),
            idCardBlindIndex: blind,
          }),
        );
      }
      if (person.name !== input.name) {
        throw new BusinessException(ErrorCodes.ID_CARD_PERSON_MISMATCH);
      }
      if (person.phoneBlindIndex !== phoneBlind) {
        person.phoneEncrypted = this.crypto.encrypt(input.phone);
        person.phoneBlindIndex = phoneBlind;
        person = await this.personRepo.save(person);
      }
      return person;
    }

    // 无身份证：手机号为主键
    let person = await this.personRepo.findOne({ where: { companyId, phoneBlindIndex: phoneBlind } });
    if (!person) {
      return this.personRepo.save(
        this.personRepo.create({
          companyId,
          name: input.name,
          phoneEncrypted: this.crypto.encrypt(input.phone),
          phoneBlindIndex: phoneBlind,
          idCardEncrypted: undefined,
          idCardBlindIndex: undefined,
        }),
      );
    }
    if (person.name !== input.name) {
      throw new BusinessException(
        ErrorCodes.VALIDATION_FAILED,
        '该手机号已登记为其他姓名，请核对（手机号+姓名需一致）',
      );
    }
    return person;
  }

  /** 客户档案创建（手机号 → 自然人主识别；身份证可选；同项目房号唯一；跨项目可同人多房） */
  async create(input: {
    projectId: number;
    name: string;
    phone: string;
    roomNo: string;
    idCard?: string;
    houseArea: number;
    /** 不动产权证面积（㎡），与合同面积一并维护，便于项目切换日切换口径 */
    immovableArea: number;
    contractDate?: string;
    feeStartDate: string;
    decorateDate?: string;
    deliveryDate?: string;
    houseStatus: HouseStatus;
    residentType?: ResidentType;
    propertyType?: PropertyType;
    /** 期初已缴月数（导入用，写入台账） */
    paidMonths?: number;
    /** 期初装修押金余额（元），写入 depositBalanceFen */
    depositBalanceYuan?: number;
    ext?: Record<string, unknown>;
  }) {
    const companyId = this.tenantService.requireCompanyId();
    if (
      !input.name ||
      !input.phone ||
      !input.roomNo ||
      !input.houseArea ||
      input.immovableArea == null ||
      !input.feeStartDate
    ) {
      throw new BusinessException(
        ErrorCodes.VALIDATION_FAILED,
        '姓名/手机号/房号/合同面积/不动产权证面积/物业费起始时间为必填项（身份证可选）',
      );
    }
    const project = await this.projectRepo.findOne({ where: { id: input.projectId, companyId } });
    if (!project) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '所属项目不存在');
    }
    this.tenantService.assertProjectAccess(input.projectId);

    const houseAreaFen = yuanToFen(input.houseArea);
    if (houseAreaFen <= 0 || !Number.isFinite(input.houseArea)) {
      throw new BusinessException(ErrorCodes.HOUSE_AREA_INVALID, '合同面积必须大于 0');
    }
    const immovableAreaFen = yuanToFen(Number(input.immovableArea));
    if (immovableAreaFen <= 0 || !Number.isFinite(Number(input.immovableArea))) {
      throw new BusinessException(ErrorCodes.HOUSE_AREA_INVALID, '不动产权证面积必须大于 0');
    }

    const roomNo = this.sanitizeRoomNo(input.roomNo);
    const propertyType = normalizePropertyType(input.propertyType);
    await this.assertRoomTypeAvailable(companyId, input.projectId, roomNo, propertyType);

    const person = await this.ensurePerson(companyId, {
      name: input.name,
      phone: input.phone,
      idCard: input.idCard,
    });
    const extJson = input.ext ? await this.validateExt(companyId, input.ext) : undefined;
    const residentType = input.residentType ?? ResidentType.OWNER;

    const depositBalanceFen =
      input.depositBalanceYuan != null && Number.isFinite(input.depositBalanceYuan)
        ? Math.max(0, yuanToFen(Number(input.depositBalanceYuan)))
        : 0;
    const customer = await this.customerRepo.save(
      this.customerRepo.create({
        companyId,
        projectId: input.projectId,
        personId: person.id,
        residentType,
        propertyType,
        name: person.name,
        phoneEncrypted: person.phoneEncrypted,
        phoneBlindIndex: person.phoneBlindIndex,
        roomNo,
        idCardEncrypted: person.idCardEncrypted,
        idCardBlindIndex: person.idCardBlindIndex,
        houseArea: houseAreaFen,
        immovableArea: immovableAreaFen,
        contractDate: input.contractDate,
        feeStartDate: input.feeStartDate,
        decorateDate: input.decorateDate,
        deliveryDate: input.deliveryDate,
        depositBalanceFen,
        houseStatus: input.houseStatus,
        ext: extJson ? JSON.stringify(extJson) : undefined,
      }),
    );
    if (input.paidMonths && input.paidMonths > 0) {
      await this.writeOpeningPaidMonths(companyId, customer, input.paidMonths);
    }
    return this.toView(customer, project.name);
  }

  /**
   * 同项目下「规范化房号 + 房屋性质」才算重复。
   * 姓名、电话相同不拦；同一人可分别建门面一楼、门面二楼档案。
   */
  private async assertRoomTypeAvailable(
    companyId: number,
    projectId: number,
    roomNo: string,
    propertyType: PropertyType | string | undefined,
    excludeId?: number,
  ) {
    const type = normalizePropertyType(propertyType);
    const norm = normalizeRoomNo(roomNo);
    const sameProject = await this.customerRepo.find({ where: { companyId, projectId } });
    const hit = sameProject.find(
      (c) =>
        !c.deletedAt &&
        c.id !== excludeId &&
        normalizeRoomNo(c.roomNo) === norm &&
        normalizePropertyType(c.propertyType) === type,
    );
    if (hit) {
      const label = PROPERTY_TYPE_LABELS[type] ?? type;
      throw new BusinessException(
        ErrorCodes.ROOM_NO_DUP,
        `该房号下已存在「${label}」档案（${hit.roomNo}）`,
      );
    }
  }

  private async userHasAdminRole(companyId: number, userId: number): Promise<boolean> {
    const links = await this.userRoleRepo.find({ where: { companyId, userId } });
    if (!links.length) return false;
    const roles = await this.roleRepo.find({ where: { id: In(links.map((l) => l.roleId)) } });
    return roles.some((r) => r.code === BuiltInRoles.COMPANY_ADMIN || r.code === BuiltInRoles.PROJECT_ADMIN);
  }

  private paidMonthsOf(ledgers: PropertyFeeLedgerEntity[]): number {
    return ledgers
      .filter((l) => l.status === LedgerStatus.EFFECTIVE || l.status === LedgerStatus.PENDING)
      .reduce((sum, l) => sum + l.months, 0);
  }

  private ledgerRangeOf(customer: CustomerEntity, ledger: PropertyFeeLedgerEntity) {
    return FeeCalculationService.ledgerDateRange(
      ledger.startMonth,
      ledger.endMonth,
      customer.feeStartDate,
      ledger.startDate,
      ledger.endDate,
      ledger.months,
    );
  }

  /** 管理员纠正已缴区间：只调整无收款单的期初台账，不能早于收款单已覆盖截止日期 */
  private async applyAdminPaidCoverage(
    companyId: number,
    userId: number,
    customer: CustomerEntity,
    input: { paidMonths?: unknown; paidThroughDate?: unknown },
    trackable: Record<string, unknown>,
    opts?: { skipAdminCheck?: boolean },
  ) {
    if (!opts?.skipAdminCheck && !(await this.userHasAdminRole(companyId, userId))) {
      throw new BusinessException(ErrorCodes.FORBIDDEN, '仅管理员可修改已缴月份', 403);
    }
    const feeStart = String(customer.feeStartDate || '').slice(0, 10);
    if (!FeeCalculationService.isYmd(feeStart)) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '物业费起始日期无效');
    }
    let paidThrough: string | null = null;
    const rawDate = input.paidThroughDate == null ? '' : String(input.paidThroughDate).trim();
    if (rawDate) {
      if (!FeeCalculationService.isYmd(rawDate)) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '已缴截止日期须为 YYYY-MM-DD');
      }
      paidThrough = rawDate.slice(0, 10);
      if (paidThrough < feeStart) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '已缴截止日期不能早于物业费起始日');
      }
    } else if (input.paidMonths !== undefined) {
      const paidMonths = Math.floor(Number(input.paidMonths));
      if (!Number.isFinite(paidMonths) || paidMonths < 0) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '已缴月数须为 ≥0 的整数');
      }
      paidThrough = paidMonths > 0 ? FeeCalculationService.periodEndAfterMonths(feeStart, paidMonths) : null;
    } else {
      return;
    }

    const ledgers = await this.ledgerRepo.find({ where: { companyId, customerId: customer.id } });
    const active = ledgers.filter((l) => l.status === LedgerStatus.EFFECTIVE || l.status === LedgerStatus.PENDING);
    const receipts = active.filter((l) => l.receiptOrderId != null);
    const receiptPaidThrough = FeeCalculationService.paidThroughDate(feeStart, receipts);
    if (receiptPaidThrough && (!paidThrough || paidThrough < receiptPaidThrough)) {
      throw new BusinessException(
        ErrorCodes.VALIDATION_FAILED,
        `已缴截止日期不能早于收款单已覆盖的 ${receiptPaidThrough}，请先作废对应收款单`,
      );
    }
    const currentPaidThrough = FeeCalculationService.paidThroughDate(feeStart, active);
    if ((paidThrough ?? '') === (currentPaidThrough ?? '') && !trackable['feeStartDate']) {
      trackable['paidMonths'] = this.paidMonthsOf(active);
      if (paidThrough) trackable['paidThroughDate'] = paidThrough;
      return;
    }

    const opening = active.filter((l) => l.receiptOrderId == null);
    for (const row of opening) {
      row.status = LedgerStatus.VOID;
      await this.ledgerRepo.save(row);
    }

    if (paidThrough) {
      if (!receipts.length) {
        await this.writeOpeningPaidRange(companyId, customer, feeStart, paidThrough);
      } else {
        const receiptRanges = receipts.map((l) => this.ledgerRangeOf(customer, l));
        const firstReceiptStart = receiptRanges.map((r) => r.startDate).sort()[0];
        const lastReceiptEnd = receiptRanges.map((r) => r.endDate).sort().at(-1)!;
        if (firstReceiptStart > feeStart) {
          const prefixEnd =
            paidThrough < FeeCalculationService.addDays(firstReceiptStart, -1)
              ? paidThrough
              : FeeCalculationService.addDays(firstReceiptStart, -1);
          if (prefixEnd >= feeStart) {
            await this.writeOpeningPaidRange(companyId, customer, feeStart, prefixEnd);
          }
        }
        if (paidThrough > lastReceiptEnd) {
          await this.writeOpeningPaidRange(
            companyId,
            customer,
            FeeCalculationService.addDays(lastReceiptEnd, 1),
            paidThrough,
          );
        }
      }
    }

    const nextLedgers = await this.ledgerRepo.find({ where: { companyId, customerId: customer.id } });
    trackable['paidMonths'] = this.paidMonthsOf(nextLedgers);
    trackable['paidThroughDate'] = paidThrough ?? '';
  }

  /** 物业费起始日变更后，按原已缴月数重写期初台账日期 */
  private async rewriteOpeningPaidAfterFeeStartChange(
    companyId: number,
    userId: number,
    customer: CustomerEntity,
    trackable: Record<string, unknown>,
  ) {
    const ledgers = await this.ledgerRepo.find({ where: { companyId, customerId: customer.id } });
    const paidMonths = this.paidMonthsOf(ledgers);
    await this.applyAdminPaidCoverage(companyId, userId, customer, { paidMonths }, trackable, {
      skipAdminCheck: true,
    });
  }

  /** 期初已缴月数：从物业费起始月起写一条 effective 台账（无收款单） */
  private async writeOpeningPaidMonths(companyId: number, customer: CustomerEntity, paidMonths: number) {
    const feeStart = String(customer.feeStartDate || '').slice(0, 10);
    const endDate = FeeCalculationService.periodEndAfterMonths(feeStart, paidMonths);
    await this.writeOpeningPaidRange(companyId, customer, feeStart, endDate);
  }

  private async writeOpeningPaidRange(
    companyId: number,
    customer: CustomerEntity,
    startDate: string,
    endDate: string,
  ) {
    const covered = FeeCalculationService.monthsFromDateRange(startDate, endDate);
    const pt = normalizePropertyType(customer.propertyType);
    const unitCode =
      pt === PropertyType.COMMERCIAL_L2
        ? FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2
        : pt === PropertyType.COMMERCIAL_L1
          ? FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL
          : FeeParameterCode.PROPERTY_FEE_UNIT_PRICE;
    let unitPrice: number;
    try {
      unitPrice = await this.feeParameterService.resolveOne(companyId, unitCode, customer.projectId);
    } catch {
      unitPrice = await this.feeParameterService.resolveOne(
        companyId,
        FeeParameterCode.PROPERTY_FEE_UNIT_PRICE,
        customer.projectId,
      );
    }
    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        companyId,
        customerId: customer.id,
        receiptOrderId: null,
        startMonth: covered.startMonth,
        endMonth: covered.endMonth,
        startDate,
        endDate,
        months: Math.max(1, covered.months),
        unitPriceSnapshot: unitPrice,
        areaSnapshot: customer.houseArea,
        status: LedgerStatus.EFFECTIVE,
      }),
    );
  }

  /**
   * Excel 批量导入客户（期初数据）：
   * 支持项目编号/项目名称、房号、姓名、手机、身份证、面积、物业费起始日、已缴月数等。
   */
  async importBatch(
    companyId: number,
    input: {
      defaultProjectId?: number;
      confirmProfile?: boolean;
      rows: Array<Record<string, unknown>>;
    },
  ) {
    const projects = await this.projectRepo.find({ where: { companyId } });
    const byId = new Map(projects.map((p) => [p.id, p]));
    const byName = new Map(projects.map((p) => [p.name.trim(), p]));

    const success: { row: number; roomNo: string; customerId: number }[] = [];
    const failed: { row: number; roomNo?: string; reason: string }[] = [];

    for (let i = 0; i < input.rows.length; i++) {
      const raw = input.rows[i];
      const rowNo = i + 2; // 模板含表头，Excel 行号从 2 起
      try {
        const mapped = this.mapImportRow(raw);
        if (!mapped.roomNo && !mapped.name && !mapped.phone) continue; // 空行跳过

        let projectId = mapped.projectId ?? input.defaultProjectId;
        if (!projectId && mapped.projectName) {
          projectId = byName.get(mapped.projectName.trim())?.id;
        }
        if (!projectId || !byId.has(projectId)) {
          throw new Error('项目不存在，请填写项目编号或准确的项目名称');
        }

        const created = await this.create({
          projectId,
          name: mapped.name,
          phone: mapped.phone,
          roomNo: mapped.roomNo,
          idCard: mapped.idCard,
          houseArea: mapped.houseArea,
          immovableArea: mapped.immovableArea,
          feeStartDate: mapped.feeStartDate,
          contractDate: mapped.contractDate,
          decorateDate: mapped.decorateDate,
          deliveryDate: mapped.deliveryDate,
          houseStatus: mapped.houseStatus,
          residentType: mapped.residentType,
          propertyType: mapped.propertyType,
          paidMonths: mapped.paidMonths,
          depositBalanceYuan: mapped.depositBalanceYuan,
        });

        if (input.confirmProfile && created.id) {
          const customer = await this.customerRepo.findOne({ where: { id: created.id, companyId } });
          if (customer && !customer.profileConfirmedAt) {
            customer.profileConfirmedAt = new Date().toISOString();
            await this.customerRepo.save(customer);
          }
        }

        success.push({ row: rowNo, roomNo: mapped.roomNo, customerId: created.id });
      } catch (e: unknown) {
        let reason = '导入失败';
        if (e instanceof BusinessException) {
          const body = e.getResponse();
          reason =
            typeof body === 'object' && body && 'message' in body
              ? String((body as { message: string }).message)
              : e.message;
        } else if (e instanceof Error) {
          reason = e.message;
        }
        failed.push({
          row: rowNo,
          roomNo: String(pickImportValue(raw, '房号', 'roomNo') ?? ''),
          reason,
        });
      }
    }

    return {
      total: input.rows.length,
      successCount: success.length,
      failedCount: failed.length,
      success,
      failed,
    };
  }

  private mapImportRow(raw: Record<string, unknown>) {
    const get = (...keys: string[]) => pickImportValue(raw, ...keys);

    const projectIdRaw = get('项目编号', '项目ID', 'projectId');
    const projectName = String(get('项目名称', 'projectName') ?? '').trim();
    const roomNo = this.sanitizeRoomNo(String(get('房号', 'roomNo') ?? ''));
    const name = String(get('姓名', 'name') ?? '').trim();
    const phoneRaw = get('手机号', '电话', 'phone');
    const phone = extractImportPhone(phoneRaw);
    const idCardRaw = String(get('身份证号', '身份证', '身份证号（选填）', 'idCard') ?? '')
      .trim()
      .toUpperCase();
    const idCard = idCardRaw || undefined;
    const houseArea = Number(get('房屋合同面积', '房屋面积', '合同面积', '面积', 'houseArea') ?? 0);
    const immovableRaw = get('不动产权面积', '不动产权证面积', '不动产面积', 'immovableArea');
    const immovableArea =
      immovableRaw !== undefined && String(immovableRaw).trim() !== ''
        ? Number(immovableRaw)
        : houseArea;
    const feeStartRaw = get('物业费起始日期', '物业费起始时间', 'feeStartDate');
    const feeStartDate = feeStartRaw === undefined ? undefined : this.normalizeImportDate(feeStartRaw);
    const paidMonths = Number(get('已缴月数', '期初已缴月数', 'paidMonths') ?? 0);
    const contractDate = this.normalizeImportDate(get('合同日期', '合同签约时间', 'contractDate'), true);
    const decorateDate = this.normalizeImportDate(get('装修日期', '装修时间', 'decorateDate'), true);
    const deliveryDate = this.normalizeImportDate(get('交房时间', '交房日期', 'deliveryDate'), true);
    const depositBalanceYuan = this.parseImportMoneyYuan(
      get('装修押金余额', '押金余额', 'depositBalance'),
      '装修押金余额',
    );

    const statusRaw = get('房屋状态', 'houseStatus');
    // 默认未交房：交房时间只作档案信息，不代表已在本系统交房缴费；交房缴费成功后才改为未装修
    let houseStatus = statusRaw
      ? this.parseHouseStatus(String(statusRaw))
      : decorateDate
        ? HouseStatus.DECORATED
        : HouseStatus.UNDELIVERED;
    if (decorateDate) houseStatus = HouseStatus.DECORATED;

    const residentType = this.parseResidentType(String(get('住户类型', '身份', 'residentType') ?? '业主'));
    const propertyType = this.parsePropertyType(String(get('房屋性质', '物业类型', 'propertyType') ?? '住房'));

    const missing: string[] = [];
    if (!roomNo) missing.push('房号');
    if (!name) missing.push('姓名');
    if (!phone) missing.push('手机号');
    if (!houseArea) missing.push('合同面积');
    if (!feeStartDate) missing.push('物业费起始日期');
    if (missing.length) {
      throw new Error(`必填项不完整：${missing.join('、')}（身份证、不动产权证面积可选；权证面积空则按合同面积）`);
    }
    if (!isValidPhone(phone)) {
      throw new Error(`手机号格式不正确：${String(phoneRaw ?? phone)}`);
    }
    if (paidMonths < 0 || !Number.isFinite(paidMonths)) {
      throw new Error('已缴月数须为 ≥0 的整数');
    }
    if (!Number.isFinite(houseArea) || houseArea <= 0) {
      throw new Error('合同面积须大于 0');
    }
    if (!Number.isFinite(immovableArea) || immovableArea <= 0) {
      throw new Error('不动产权证面积须大于 0（可留空，空则按合同面积）');
    }

    return {
      projectId: projectIdRaw ? Number(projectIdRaw) : undefined,
      projectName: projectName || undefined,
      roomNo,
      name,
      phone,
      idCard,
      houseArea,
      immovableArea,
      feeStartDate: feeStartDate as string,
      paidMonths: Math.floor(paidMonths),
      contractDate,
      decorateDate,
      deliveryDate,
      depositBalanceYuan,
      houseStatus,
      residentType,
      propertyType,
    };
  }

  /**
   * 导入金额（元）：允许 0（存量已清零）；空则 undefined。
   * 兼容 "0" / "0.00" / "2,096" / "2096元"。
   */
  private parseImportMoneyYuan(v: unknown, fieldLabel: string): number | undefined {
    if (v === undefined || v === null) return undefined;
    if (typeof v === 'number') {
      if (!Number.isFinite(v) || v < 0) throw new Error(`${fieldLabel}须为 ≥0 的数字（元），允许为 0`);
      return v;
    }
    const s = String(v).trim();
    if (s === '') return undefined;
    const n = Number(s.replace(/[,，\s]/g, '').replace(/元$/u, ''));
    if (!Number.isFinite(n) || n < 0) {
      throw new Error(`${fieldLabel}须为 ≥0 的数字（元），允许为 0`);
    }
    return n;
  }

  /**
   * 导入日期统一为 YYYY-MM-DD（东八区日历日）。
   * 注意：前端 XLSX cellDates 后经 JSON 会变成如 2022-12-31T16:00:00.000Z（实为北京时间 2023-01-01），
   * 不可直接截取字符串前 10 位。
   */
  private normalizeImportDate(v: unknown, optional = false): string | undefined {
    if (v === undefined || v === null || String(v).trim() === '') {
      if (optional) return undefined;
      throw new Error('日期不能为空');
    }
    if (v instanceof Date && !Number.isNaN(v.getTime())) {
      return excelInstantToYmd(v);
    }
    // Excel 序列日（含数字字符串 "44927"）
    const asNum = typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v.trim()) : NaN;
    if (Number.isFinite(asNum) && asNum > 20000 && asNum < 80000) {
      return excelSerialToYmd(asNum);
    }
    const raw = String(v).trim();
    // 中文日期 2023年1月1日
    const cn = raw.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if (cn) {
      return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`;
    }
    // 先识别 ISO，避免把 2017-02-28T15:59:17.000Z 里的小数点替换掉
    if (/^\d{4}-\d{1,2}-\d{1,2}[T\s]/.test(raw)) {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) return excelInstantToYmd(d);
    }
    const s = raw.replace(/\//g, '-').replace(/\./g, '-');
    // 纯日期 2023-1-1 / 2023-01-01（无时分秒）→ 按字面日历日，禁止再按 UTC 截断
    const plain = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (plain) {
      return `${plain[1]}-${plain[2].padStart(2, '0')}-${plain[3].padStart(2, '0')}`;
    }
    // 仅年月
    const ym = s.match(/^(\d{4})-(\d{1,2})$/);
    if (ym) {
      return `${ym[1]}-${ym[2].padStart(2, '0')}-01`;
    }
    throw new Error(`无法识别的日期：${raw}`);
  }

  private parseHouseStatus(label: string): HouseStatus {
    const map: Record<string, HouseStatus> = {
      未交房: HouseStatus.UNDELIVERED,
      UNDELIVERED: HouseStatus.UNDELIVERED,
      未装修: HouseStatus.UNDECORATED,
      UNDECORATED: HouseStatus.UNDECORATED,
      已装修: HouseStatus.DECORATED,
      DECORATED: HouseStatus.DECORATED,
      已交房: HouseStatus.UNDECORATED,
      DELIVERED: HouseStatus.UNDECORATED,
      装修中: HouseStatus.DECORATED,
      DECORATING: HouseStatus.DECORATED,
      入住: HouseStatus.DECORATED,
      已入住: HouseStatus.DECORATED,
      OCCUPIED: HouseStatus.DECORATED,
      空置: HouseStatus.UNDECORATED,
      VACANT: HouseStatus.UNDECORATED,
    };
    return normalizeHouseStatus(map[label.trim()] ?? HouseStatus.UNDELIVERED);
  }

  private parseResidentType(label: string): ResidentType {
    const map: Record<string, ResidentType> = {
      业主: ResidentType.OWNER,
      OWNER: ResidentType.OWNER,
      租户: ResidentType.TENANT,
      TENANT: ResidentType.TENANT,
    };
    return map[label.trim()] ?? ResidentType.OWNER;
  }

  private parsePropertyType(label: string): PropertyType {
    const map: Record<string, PropertyType> = {
      住房: PropertyType.RESIDENTIAL,
      住宅: PropertyType.RESIDENTIAL,
      RESIDENTIAL: PropertyType.RESIDENTIAL,
      商户: PropertyType.COMMERCIAL_L1,
      门面: PropertyType.COMMERCIAL_L1,
      商铺: PropertyType.COMMERCIAL_L1,
      门面一楼: PropertyType.COMMERCIAL_L1,
      一楼门面: PropertyType.COMMERCIAL_L1,
      一楼: PropertyType.COMMERCIAL_L1,
      COMMERCIAL: PropertyType.COMMERCIAL_L1,
      COMMERCIAL_L1: PropertyType.COMMERCIAL_L1,
      门面二楼: PropertyType.COMMERCIAL_L2,
      二楼门面: PropertyType.COMMERCIAL_L2,
      二楼: PropertyType.COMMERCIAL_L2,
      COMMERCIAL_L2: PropertyType.COMMERCIAL_L2,
    };
    return normalizePropertyType(map[label.trim()] ?? PropertyType.RESIDENTIAL);
  }

  /** 分页查询：项目/房号/姓名/手机/身份证盲索引 */
  async list(
    companyId: number,
    query: {
      projectId?: number;
      roomNo?: string;
      name?: string;
      keyword?: string;
      phone?: string;
      idCard?: string;
      residentType?: string;
      propertyType?: string;
      page?: number;
      pageSize?: number;
    },
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const qb = this.customerRepo
      .createQueryBuilder('c')
      .where('c.companyId = :companyId', { companyId })
      .andWhere('c.deletedAt IS NULL')
      .orderBy('c.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    this.tenantService.applyProjectScope(qb, 'c.projectId', query.projectId);
    if (query.roomNo) {
      const keyword = String(query.roomNo).trim();
      const candidates = roomNoLookupCandidates(keyword);
      // 模糊：房号含关键字，或等于常见写法变体（门面连号/栋号）
      qb.andWhere(
        '(c.roomNo LIKE :roomLike OR c.roomNo IN (:...roomCandidates))',
        {
          roomLike: `%${keyword}%`,
          roomCandidates: candidates.length ? candidates : [keyword],
        },
      );
    }
    if (query.name) qb.andWhere('c.name LIKE :name', { name: `%${query.name}%` });
    if (query.keyword?.trim()) {
      const keyword = query.keyword.trim();
      const candidates = roomNoLookupCandidates(keyword);
      qb.andWhere(
        '(c.name LIKE :kwLike OR c.roomNo LIKE :kwLike OR c.roomNo IN (:...kwRoomCandidates))',
        {
          kwLike: `%${keyword}%`,
          kwRoomCandidates: candidates.length ? candidates : [keyword],
        },
      );
    }
    if (query.phone) qb.andWhere('c.phoneBlindIndex = :phoneIdx', { phoneIdx: this.crypto.blindIndex(query.phone) });
    if (query.idCard) {
      qb.andWhere('c.idCardBlindIndex = :idCardIdx', {
        idCardIdx: this.crypto.blindIndex(query.idCard.trim().toUpperCase()),
      });
    }
    if (query.residentType) qb.andWhere('c.residentType = :residentType', { residentType: query.residentType });
    if (query.propertyType) qb.andWhere('c.propertyType = :propertyType', { propertyType: query.propertyType });
    const [list, total] = await qb.getManyAndCount();
    const projectIds = [...new Set(list.map((c) => c.projectId))];
    const projects = projectIds.length ? await this.projectRepo.find({ where: { id: In(projectIds) } }) : [];
    const projectNameMap = new Map(projects.map((p) => [p.id, p.name]));
    return {
      list: list.map((c) => this.toSummary(c, projectNameMap.get(c.projectId))),
      total,
      page,
      pageSize,
    };
  }

  /** 按身份证查询该人在公司下全部房源（跨项目） */
  async listByIdCard(companyId: number, idCard: string) {
    if (!isValidIdCard(idCard.trim().toUpperCase())) {
      throw new BusinessException(ErrorCodes.ID_CARD_INVALID);
    }
    const blind = this.crypto.blindIndex(idCard.trim().toUpperCase());
    const person = await this.personRepo.findOne({ where: { companyId, idCardBlindIndex: blind } });
    if (!person) {
      return { person: null, properties: [] as ReturnType<CustomerService['toSummary']>[] };
    }
    const customers = await this.customerRepo.find({
      where: { companyId, personId: person.id },
      order: { projectId: 'ASC', roomNo: 'ASC' },
    });
    const active = customers.filter((c) => !c.deletedAt && this.tenantService.canAccessProject(c.projectId));
    const projectIdList = [...new Set(active.map((c) => c.projectId))];
    const projects = projectIdList.length ? await this.projectRepo.find({ where: { id: In(projectIdList) } }) : [];
    const projectNameMap = new Map(projects.map((p) => [p.id, p.name]));
    return {
      person: {
        id: person.id,
        name: person.name,
        phoneMasked: this.crypto.decrypt(person.phoneEncrypted),
        idCardMasked: person.idCardEncrypted
          ? CryptoService.maskIdCard(this.crypto.decrypt(person.idCardEncrypted))
          : '',
      },
      properties: active.map((c) => this.toSummary(c, projectNameMap.get(c.projectId))),
    };
  }

  async detail(companyId: number, id: number) {
    const customer = await this.getOrThrow(companyId, id);
    const plates = await this.plateRepo.find({ where: { customerId: id } });
    const project = await this.projectRepo.findOne({ where: { id: customer.projectId, companyId } });
    const siblings =
      customer.personId != null
        ? (
            await this.customerRepo.find({
              where: { companyId, personId: customer.personId },
            })
          ).filter((c) => !c.deletedAt && c.id !== customer.id && this.tenantService.canAccessProject(c.projectId))
        : [];
    const siblingProjectIds = [...new Set(siblings.map((c) => c.projectId))];
    const siblingProjects = siblingProjectIds.length
      ? await this.projectRepo.find({ where: { id: In(siblingProjectIds) } })
      : [];
    const siblingProjectMap = new Map(siblingProjects.map((p) => [p.id, p.name]));
    const ownershipHistory = await this.ownershipRepo.find({
      where: { companyId, customerId: id },
      order: { transferredAt: 'DESC' },
    });
    const decorateFilings = await this.decorateRepo.find({
      where: { companyId, customerId: id },
      order: { createdAt: 'DESC' },
    });
    const activeFiling = decorateFilings.find((f) => f.status === 'active');
    const view = this.toView(customer, project?.name);
    return {
      ...view,
      plates: plates.map((p) => p.plateNo),
      relatedProperties: siblings.map((c) => this.toSummary(c, siblingProjectMap.get(c.projectId))),
      ownershipHistory,
      decorateFilings,
      activeDecorateFiling: activeFiling ?? null,
      vacantEligible: isVacantDiscountEligible(customer.houseStatus),
      // 有装修日期即视为已报备，允许押金抵扣（空置优惠仍按 decorateDate / 房屋状态原规则）
      depositDeductAllowed: !!String(customer.decorateDate ?? '').trim(),
    };
  }

  async confirmProfile(companyId: number, userId: number, id: number) {
    const customer = await this.getOrThrow(companyId, id);
    if (customer.profileConfirmedAt) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该客户档案已确认');
    }
    customer.profileConfirmedAt = new Date().toISOString();
    customer.profileUnlockUntil = undefined;
    await this.customerRepo.save(customer);
    await this.changeLogRepo.save(
      this.changeLogRepo.create({
        companyId,
        customerId: id,
        operatorId: userId,
        fieldName: '档案确认',
        oldValue: '',
        newValue: customer.profileConfirmedAt,
        changedAt: customer.profileConfirmedAt,
      }),
    );
    const project = await this.projectRepo.findOne({ where: { id: customer.projectId } });
    return this.toView(customer, project?.name);
  }

  async unlockProfile(companyId: number, userId: number, id: number) {
    const customer = await this.getOrThrow(companyId, id);
    if (!customer.profileConfirmedAt) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '档案尚未确认，无需解锁');
    }
    const until = new Date(Date.now() + PROFILE_UNLOCK_TTL_MS).toISOString();
    customer.profileUnlockUntil = until;
    await this.customerRepo.save(customer);
    await this.changeLogRepo.save(
      this.changeLogRepo.create({
        companyId,
        customerId: id,
        operatorId: userId,
        fieldName: '档案解锁',
        oldValue: '',
        newValue: until,
        changedAt: new Date().toISOString(),
      }),
    );
    const project = await this.projectRepo.findOne({ where: { id: customer.projectId } });
    const operator = await this.userRepo.findOne({ where: { id: userId } });
    await this.adminInboxService.create({
      companyId,
      projectId: customer.projectId,
      type: AdminInboxType.CUSTOMER_PROFILE_UNLOCK,
      title: '客户档案已解锁',
      content: `${project?.name ?? ''} ${customer.roomNo} ${customer.name} 档案已临时解锁，可修改核心字段（操作人 ${operator?.realName ?? userId}）`,
      linkPath: `/customers/${customer.id}`,
      bizRef: `customer:${customer.id}`,
    });
    return this.toView(customer, project?.name);
  }

  /**
   * 房屋转售：仅换绑业主身份（姓名/手机/证件），台账/收据仍挂本房源 customerId。
   * 不改变房屋状态、交房日期、物业费起算；未交房也可更正业主信息，但不会因此变成已交房。
   */
  async resale(
    companyId: number,
    userId: number,
    id: number,
    input: {
      name: string;
      phone: string;
      idCard?: string;
      residentType?: ResidentType;
      contractDate?: string;
      remark?: string;
    },
  ) {
    const customer = await this.getOrThrow(companyId, id);
    const fromName = customer.name;
    const fromIdCardMasked = this.maskIdCardSafe(customer.idCardEncrypted);
    const fromPersonId = customer.personId;
    const person = await this.ensurePerson(companyId, {
      name: input.name,
      phone: input.phone,
      idCard: input.idCard,
    });
    const toIdCardMasked = this.maskIdCardSafe(person.idCardEncrypted);
    await this.ownershipRepo.save(
      this.ownershipRepo.create({
        companyId,
        customerId: id,
        fromPersonId,
        toPersonId: person.id,
        fromName,
        fromIdCardMasked,
        toName: person.name,
        toIdCardMasked,
        transferredAt: new Date().toISOString(),
        operatorId: userId,
        remark: input.remark,
      }),
    );
    customer.personId = person.id;
    customer.name = person.name;
    customer.phoneEncrypted = person.phoneEncrypted;
    customer.phoneBlindIndex = person.phoneBlindIndex;
    customer.idCardEncrypted = person.idCardEncrypted;
    customer.idCardBlindIndex = person.idCardBlindIndex;
    if (input.residentType) customer.residentType = input.residentType;
    if (input.contractDate !== undefined) customer.contractDate = input.contractDate;
    // 新业主需重新确认档案
    customer.profileConfirmedAt = undefined;
    customer.profileUnlockUntil = undefined;
    await this.customerRepo.save(customer);
    await this.changeLogRepo.save(
      this.changeLogRepo.create({
        companyId,
        customerId: id,
        operatorId: userId,
        fieldName: '房屋转售',
        oldValue: fromName,
        newValue: person.name,
        changedAt: new Date().toISOString(),
      }),
    );
    const project = await this.projectRepo.findOne({ where: { id: customer.projectId } });
    const operator = await this.userRepo.findOne({ where: { id: userId } });
    await this.adminInboxService.create({
      companyId,
      projectId: customer.projectId,
      type: AdminInboxType.CUSTOMER_RESALE,
      title: '房屋转售已登记',
      content: `${project?.name ?? ''} ${customer.roomNo} 业主由「${fromName}」变更为「${person.name}」（操作人 ${operator?.realName ?? userId}）`,
      linkPath: `/customers/${customer.id}`,
      bizRef: `customer:${customer.id}`,
    });
    return this.toView(customer, project?.name);
  }

  async listDecorateFilings(companyId: number, customerId: number) {
    await this.getOrThrow(companyId, customerId);
    return this.decorateRepo.find({
      where: { companyId, customerId },
      order: { createdAt: 'DESC' },
    });
  }

  async createDecorateFiling(
    companyId: number,
    userId: number,
    customerId: number,
    input: { startDate: string; endDate?: string; remark?: string },
    options?: { skipInbox?: boolean; autoMarkDelivered?: boolean },
  ) {
    const customer = await this.getOrThrow(companyId, customerId);
    if (!input.startDate) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '装修开始日期必填');
    }
    // 关闭既有 active
    const actives = await this.decorateRepo.find({ where: { companyId, customerId, status: 'active' } });
    for (const a of actives) {
      a.status = 'closed';
      if (!a.endDate) a.endDate = input.startDate;
      await this.decorateRepo.save(a);
    }
    const filing = await this.decorateRepo.save(
      this.decorateRepo.create({
        companyId,
        customerId,
        startDate: input.startDate,
        endDate: input.endDate,
        status: 'active',
        remark: input.remark,
        createdBy: userId,
      }),
    );
    customer.decorateDate = input.startDate;
    // 完成装修报备后房屋状态即为已装修（期初/业务口径）
    const before = normalizeHouseStatus(customer.houseStatus);
    if (before !== HouseStatus.DECORATED) {
      if (before === HouseStatus.UNDELIVERED) {
        if (!options?.autoMarkDelivered) {
          throw new BusinessException(
            ErrorCodes.VALIDATION_FAILED,
            '未交房不可直接装修报备；请先完成交房缴费或在档案中填写交房时间',
          );
        }
        // 期初批量导入：未交房先记交房日=报备开始日，再记已装修
        const fromUndelivered = customer.houseStatus;
        customer.deliveryDate = customer.deliveryDate || input.startDate;
        customer.houseStatus = HouseStatus.DECORATED;
        await this.changeLogRepo.save(
          this.changeLogRepo.create({
            companyId,
            customerId,
            operatorId: userId,
            fieldName: '房屋状态',
            oldValue: fromUndelivered,
            newValue: HouseStatus.DECORATED,
            changedAt: new Date().toISOString(),
          }),
        );
      } else {
        const from = customer.houseStatus;
        customer.houseStatus = HouseStatus.DECORATED;
        await this.changeLogRepo.save(
          this.changeLogRepo.create({
            companyId,
            customerId,
            operatorId: userId,
            fieldName: '房屋状态',
            oldValue: from,
            newValue: HouseStatus.DECORATED,
            changedAt: new Date().toISOString(),
          }),
        );
      }
    }
    await this.customerRepo.save(customer);

    if (!options?.skipInbox) {
      const project = await this.projectRepo.findOne({ where: { id: customer.projectId } });
      const operator = await this.userRepo.findOne({ where: { id: userId } });
      await this.adminInboxService.create({
        companyId,
        projectId: customer.projectId,
        type: AdminInboxType.CUSTOMER_DECORATE,
        title: '装修报备已登记',
        content: `${project?.name ?? ''} ${customer.roomNo} ${customer.name} 装修报备自 ${input.startDate}${
          input.endDate ? ` 至 ${input.endDate}` : ''
        }（操作人 ${operator?.realName ?? userId}）`,
        linkPath: `/customers/${customer.id}`,
        bizRef: `customer:${customer.id}:decorate:${filing.id}`,
      });
    }

    return filing;
  }

  /**
   * Excel 批量导入装修报备（期初存量）：按项目+房号匹配客户，写入报备并允许押金抵扣。
   * 列：项目编号/项目名称、房号、装修开始日期（或装修时间/报备开始）、结束日期、备注。
   */
  async importDecorateFilingsBatch(
    companyId: number,
    userId: number,
    input: {
      defaultProjectId?: number;
      /** 未交房客户是否自动记交房并报备（期初导入用） */
      autoMarkDelivered?: boolean;
      rows: Array<Record<string, unknown>>;
    },
  ) {
    const projects = await this.projectRepo.find({ where: { companyId } });
    const byId = new Map(projects.map((p) => [p.id, p]));
    const byName = new Map(projects.map((p) => [p.name.trim(), p]));

    const success: { row: number; roomNo: string; customerId: number }[] = [];
    const failed: { row: number; roomNo?: string; reason: string }[] = [];

    for (let i = 0; i < input.rows.length; i++) {
      const raw = input.rows[i];
      const rowNo = i + 2;
      try {
        const get = (...keys: string[]) => {
          for (const k of keys) {
            const hit = Object.keys(raw).find((h) => h.trim() === k || h.replace(/\s/g, '') === k.replace(/\s/g, ''));
            if (hit != null && raw[hit] !== undefined && raw[hit] !== null && String(raw[hit]).trim() !== '') {
              return raw[hit];
            }
          }
          // 模糊列名
          for (const k of keys) {
            const hit = Object.keys(raw).find((h) => h.includes(k));
            if (hit != null && raw[hit] !== undefined && raw[hit] !== null && String(raw[hit]).trim() !== '') {
              return raw[hit];
            }
          }
          return undefined;
        };

        const roomNo = String(get('房号', 'roomNo') ?? '').trim();
        const startRaw = get('装修开始日期', '报备开始', '装修时间', '装修日期', 'startDate', 'decorateDate');
        const endRaw = get('装修结束日期', '报备结束', '结束日期', 'endDate');
        const remark = String(get('备注', 'remark') ?? '').trim() || undefined;
        const projectIdRaw = get('项目编号', 'projectId');
        const projectName = String(get('项目名称', 'projectName') ?? '').trim();

        if (!roomNo && !startRaw) continue; // 空行

        let projectId =
          projectIdRaw != null && String(projectIdRaw).trim() !== ''
            ? Number(projectIdRaw)
            : input.defaultProjectId;
        if ((!projectId || !byId.has(projectId)) && projectName) {
          projectId = byName.get(projectName)?.id;
        }
        if (!projectId || !byId.has(projectId)) {
          throw new Error('项目不存在，请填写项目编号/名称或选择默认项目');
        }
        if (!roomNo) throw new Error('房号必填');

        const startDate = this.normalizeImportDate(startRaw, true);
        if (!startDate) throw new Error('装修开始日期必填（可用原「装修时间」列）');
        const endDate = endRaw != null && String(endRaw).trim() !== '' ? this.normalizeImportDate(endRaw, true) : undefined;

        const propertyTypeRaw = String(get('房屋性质', '物业类型', 'propertyType') ?? '').trim();
        const customer = await this.getByRoomNo(companyId, projectId, roomNo, {
          propertyType: propertyTypeRaw || undefined,
        });

        await this.createDecorateFiling(
          companyId,
          userId,
          customer.id,
          { startDate, endDate: endDate || undefined, remark },
          { skipInbox: true, autoMarkDelivered: !!input.autoMarkDelivered },
        );
        success.push({ row: rowNo, roomNo, customerId: customer.id });
      } catch (e) {
        let reason = e instanceof Error ? e.message : String(e);
        if (e instanceof BusinessException) {
          const body = e.getResponse();
          if (body && typeof body === 'object' && 'message' in body) {
            reason = String((body as { message?: string }).message || reason);
          }
        }
        const rawRow = input.rows[i] as Record<string, unknown>;
        const roomHint =
          Object.entries(rawRow).find(([k]) => k.includes('房号') || k === 'roomNo')?.[1] ?? '';
        failed.push({
          row: rowNo,
          roomNo: String(roomHint || ''),
          reason,
        });
      }
    }

    return {
      total: success.length + failed.length,
      successCount: success.length,
      failedCount: failed.length,
      success,
      failed,
    };
  }

  async closeDecorateFiling(companyId: number, customerId: number, filingId: number, endDate?: string) {
    await this.getOrThrow(companyId, customerId);
    const filing = await this.decorateRepo.findOne({ where: { id: filingId, companyId, customerId } });
    if (!filing) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '装修报备不存在');
    filing.status = 'closed';
    filing.endDate = endDate ?? new Date().toISOString().slice(0, 10);
    return this.decorateRepo.save(filing);
  }

  /** 是否存在有效装修报备记录（状态机等用；押金抵扣改看 decorateDate） */
  async hasActiveDecorateFiling(companyId: number, customerId: number): Promise<boolean> {
    const n = await this.decorateRepo.count({ where: { companyId, customerId, status: 'active' } });
    return n > 0;
  }

  /**
   * 客户修改（自动留痕）。
   * 有 customer:update 权限即可改核心资料（导入纠错等）；变更写入变更历史与审计。
   * 装修报备导致的「已装修」状态不可由此回退——仍走状态机/报备流程。
   */
  async update(companyId: number, userId: number, id: number, patch: Record<string, unknown>) {
    const customer = await this.getOrThrow(companyId, id);
    const trackable: Record<string, unknown> = {};
    const allowedFields: { [k: string]: (v: unknown) => void } = {
      name: (v) => {
        const name = String(v);
        if (name === customer.name) return;
        trackable['name'] = name;
        customer.name = name;
      },
      phone: (v) => {
        const phone = String(v);
        if (!isValidPhone(phone)) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '电话须为国内手机号格式');
        if (phone === this.crypto.decrypt(customer.phoneEncrypted)) return;
        trackable['phone'] = phone;
        customer.phoneEncrypted = this.crypto.encrypt(phone);
        customer.phoneBlindIndex = this.crypto.blindIndex(phone);
      },
      idCard: (v) => {
        const idCard = String(v ?? '').trim().toUpperCase();
        const current = customer.idCardEncrypted ? this.crypto.decrypt(customer.idCardEncrypted) : '';
        if (!idCard) {
          if (!current) return;
          trackable['idCard'] = '';
          customer.idCardEncrypted = undefined;
          customer.idCardBlindIndex = undefined;
          return;
        }
        if (!isValidIdCard(idCard)) throw new BusinessException(ErrorCodes.ID_CARD_INVALID);
        if (idCard === current) return;
        trackable['idCard'] = idCard;
        customer.idCardEncrypted = this.crypto.encrypt(idCard);
        customer.idCardBlindIndex = this.crypto.blindIndex(idCard);
      },
      residentType: (v) => {
        const type = String(v);
        if (!Object.values(ResidentType).includes(type as ResidentType)) {
          throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '住户类型须为 OWNER 或 TENANT');
        }
        if (type === (customer.residentType ?? ResidentType.OWNER)) return;
        trackable['residentType'] = type;
        customer.residentType = type;
      },
      propertyType: (v) => {
        const type = normalizePropertyType(String(v));
        if (type === normalizePropertyType(customer.propertyType)) return;
        trackable['propertyType'] = type;
        customer.propertyType = type;
      },
      houseArea: (v) => {
        const area = Number(v);
        // 面积按三位小数 ×1000 再落到百分位存储，避免 *100 浮点误差
        const areaFen = yuanToFen(area);
        if (areaFen <= 0) throw new BusinessException(ErrorCodes.HOUSE_AREA_INVALID);
        if (areaFen === customer.houseArea) return;
        trackable['houseArea'] = area;
        customer.houseArea = areaFen;
      },
      immovableArea: (v) => {
        if (v == null || String(v).trim() === '') {
          throw new BusinessException(ErrorCodes.HOUSE_AREA_INVALID, '不动产权证面积必填且必须大于 0');
        }
        const area = Number(v);
        const areaFen = yuanToFen(area);
        if (areaFen <= 0) {
          throw new BusinessException(ErrorCodes.HOUSE_AREA_INVALID, '不动产权证面积必须大于 0');
        }
        if (customer.immovableArea != null && areaFen === customer.immovableArea) return;
        trackable['immovableArea'] = area;
        customer.immovableArea = areaFen;
      },
      contractDate: (v) => {
        const next = normalizeChangeLogText(v);
        if (isSameChangeLogValue(customer.contractDate, next)) return;
        trackable['contractDate'] = next;
        customer.contractDate = next;
      },
      feeStartDate: (v) => {
        const next = normalizeChangeLogText(v);
        if (isSameChangeLogValue(customer.feeStartDate, next)) return;
        trackable['feeStartDate'] = next;
        customer.feeStartDate = next;
      },
      // 装修时间仅由「装修报备」写入，档案编辑忽略此字段，避免无报备却有装修时间导致业务口径混乱
      decorateDate: () => {
        /* ignored */
      },
      deliveryDate: (v) => {
        const next = v ? normalizeChangeLogText(v) : '';
        if (isSameChangeLogValue(customer.deliveryDate, next)) return;
        trackable['deliveryDate'] = next;
        customer.deliveryDate = next || undefined;
      },
      depositBalanceYuan: (v) => {
        const yuan = Number(v);
        if (!Number.isFinite(yuan) || yuan < 0) {
          throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '装修押金余额须为 ≥0 的数字（元），允许为 0');
        }
        const fen = yuanToFen(yuan);
        if (fen === (customer.depositBalanceFen ?? 0)) return;
        trackable['depositBalanceYuan'] = yuan;
        customer.depositBalanceFen = fen;
      },
    };
    const oldSnapshot: Record<string, unknown> = {
      name: customer.name,
      phone: this.crypto.decrypt(customer.phoneEncrypted),
      idCard: this.maskIdCardSafe(customer.idCardEncrypted),
      residentType: customer.residentType,
      propertyType: normalizePropertyType(customer.propertyType),
      roomNo: customer.roomNo,
      houseArea: customer.houseArea / 100,
      immovableArea: customer.immovableArea != null ? customer.immovableArea / 100 : null,
      contractDate: customer.contractDate,
      feeStartDate: customer.feeStartDate,
      decorateDate: customer.decorateDate,
      deliveryDate: customer.deliveryDate,
      depositBalanceYuan: (customer.depositBalanceFen ?? 0) / 100,
      houseStatus: customer.houseStatus,
      paidMonths: this.paidMonthsOf(
        await this.ledgerRepo.find({ where: { companyId, customerId: customer.id } }),
      ),
    };
    let requestedStatus: HouseStatus | undefined;
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (key === 'houseStatus') {
        if (value != null && String(value).trim() !== '') {
          requestedStatus = normalizeHouseStatus(String(value));
        }
        continue;
      }
      if (key === 'ext' || key === 'roomNo' || key === 'paidMonths' || key === 'paidThroughDate') continue;
      const handler = allowedFields[key];
      if (handler) handler(value);
    }
    if (patch.roomNo != null && String(patch.roomNo).trim() !== '') {
      const roomNo = this.sanitizeRoomNo(String(patch.roomNo));
      if (!roomNo) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '房号不能为空');
      }
      if (roomNo !== customer.roomNo) {
        trackable['roomNo'] = roomNo;
        customer.roomNo = roomNo;
      }
    }
    await this.assertRoomTypeAvailable(
      companyId,
      customer.projectId,
      customer.roomNo,
      customer.propertyType,
      customer.id,
    );

    const beforeStatus = customer.houseStatus as HouseStatus;
    let nextStatus = requestedStatus ?? normalizeHouseStatus(beforeStatus);
    // 填写交房时间后，未交房自动变为未装修；已装修不因交房时间回退
    if (customer.deliveryDate && nextStatus === HouseStatus.UNDELIVERED) {
      nextStatus = HouseStatus.UNDECORATED;
    }
    if (normalizeHouseStatus(beforeStatus) === HouseStatus.DECORATED && nextStatus !== HouseStatus.DECORATED) {
      const activeFilings = await this.decorateRepo.count({
        where: { companyId, customerId: id, status: 'active' },
      });
      if (activeFilings > 0) {
        throw new BusinessException(
          ErrorCodes.STATUS_TRANSITION_INVALID,
          '已有有效装修报备，房屋状态不可从已装修回退',
        );
      }
    }
    if (nextStatus !== beforeStatus) {
      customer.houseStatus = nextStatus;
      trackable['houseStatus'] = nextStatus;
    }

    // 身份信息变更时重建/关联自然人（以手机号为主键）
    if (trackable['idCard'] !== undefined || trackable['name'] || trackable['phone'] || trackable['propertyType']) {
      const plainIdCard = customer.idCardEncrypted ? this.crypto.decrypt(customer.idCardEncrypted) : undefined;
      const plainPhone = this.crypto.decrypt(customer.phoneEncrypted);
      const person = await this.ensurePerson(companyId, {
        name: customer.name,
        phone: plainPhone,
        idCard: plainIdCard,
      });
      customer.personId = person.id;
      customer.idCardEncrypted = person.idCardEncrypted;
      customer.idCardBlindIndex = person.idCardBlindIndex;
      customer.phoneEncrypted = person.phoneEncrypted;
      customer.phoneBlindIndex = person.phoneBlindIndex;
      customer.name = person.name;
    }

    await this.customerRepo.save(customer);

    if (patch.paidThroughDate !== undefined || patch.paidMonths !== undefined) {
      await this.applyAdminPaidCoverage(
        companyId,
        userId,
        customer,
        { paidMonths: patch.paidMonths, paidThroughDate: patch.paidThroughDate },
        trackable,
      );
    } else if (trackable['feeStartDate']) {
      await this.rewriteOpeningPaidAfterFeeStartChange(companyId, userId, customer, trackable);
    }

    const newSnapshot: Record<string, unknown> = {
      name: customer.name,
      phone: this.crypto.decrypt(customer.phoneEncrypted),
      idCard: this.maskIdCardSafe(customer.idCardEncrypted),
      residentType: customer.residentType,
      propertyType: normalizePropertyType(customer.propertyType),
      roomNo: customer.roomNo,
      houseArea: customer.houseArea / 100,
      immovableArea: customer.immovableArea != null ? customer.immovableArea / 100 : null,
      contractDate: customer.contractDate,
      feeStartDate: customer.feeStartDate,
      decorateDate: customer.decorateDate,
      deliveryDate: customer.deliveryDate,
      depositBalanceYuan: (customer.depositBalanceFen ?? 0) / 100,
      paidMonths: trackable['paidMonths'],
      paidThroughDate: trackable['paidThroughDate'],
    };
    const changedAt = new Date().toISOString();
    for (const key of Object.keys(trackable)) {
      const oldValue = String(oldSnapshot[key] ?? '');
      const newValue = SENSITIVE_FIELDS.has(key) ? String(newSnapshot[key] ?? '') : String(trackable[key] ?? '');
      if (isSameChangeLogValue(oldValue, newValue)) continue;
      await this.changeLogRepo.save(
        this.changeLogRepo.create({
          companyId,
          customerId: id,
          operatorId: userId,
          fieldName: key,
          oldValue,
          newValue,
          changedAt,
        }),
      );
    }
    const project = await this.projectRepo.findOne({ where: { id: customer.projectId } });
    return this.toView(customer, project?.name);
  }

  async transitionStatus(
    companyId: number,
    userId: number,
    customerId: number,
    target: HouseStatus,
  ): Promise<CustomerEntity> {
    const customer = await this.getOrThrow(companyId, customerId);
    const current = customer.houseStatus as HouseStatus;
    const normalized = normalizeHouseStatus(current);
    const normalizedTarget = normalizeHouseStatus(target);
    if (normalized === HouseStatus.UNDELIVERED) {
      throw new BusinessException(
        ErrorCodes.STATUS_TRANSITION_INVALID,
        '未交房状态仅能通过交房缴费变更为未装修',
      );
    }
    if (normalizedTarget === HouseStatus.UNDELIVERED) {
      throw new BusinessException(ErrorCodes.STATUS_TRANSITION_INVALID, '不可手工改回未交房');
    }
    const allowed = (HouseStatusTransitionMatrix[normalized] ?? []).map(normalizeHouseStatus);
    if (!allowed.includes(normalizedTarget)) {
      throw new BusinessException(ErrorCodes.STATUS_TRANSITION_INVALID);
    }
    customer.houseStatus = normalizedTarget;
    await this.customerRepo.save(customer);
    await this.changeLogRepo.save(
      this.changeLogRepo.create({
        companyId,
        customerId,
        operatorId: userId,
        fieldName: '房屋状态',
        oldValue: current,
        newValue: target,
        changedAt: new Date().toISOString(),
      }),
    );
    return customer;
  }

  async addPlate(companyId: number, customerId: number, plateNo: string) {
    await this.getOrThrow(companyId, customerId);
    if (!isValidPlateNo(plateNo)) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '车牌号格式不正确');
    }
    const exists = await this.plateRepo.findOne({ where: { customerId, plateNo } });
    if (exists) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该车牌已登记');
    }
    return this.plateRepo.save(this.plateRepo.create({ companyId, customerId, plateNo }));
  }

  async delete(companyId: number, id: number) {
    const customer = await this.getOrThrow(companyId, id);
    const receipt = await this.receiptRepo.findOne({ where: { companyId, customerId: id } });
    if (receipt) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该客户已有缴费记录，禁止删除');
    }
    customer.deletedAt = new Date().toISOString();
    await this.customerRepo.save(customer);
  }

  async changeLogs(companyId: number, customerId: number, page = 1, pageSize = 20) {
    await this.getOrThrow(companyId, customerId);
    const [list, total] = await this.changeLogRepo
      .createQueryBuilder('log')
      .where('log.companyId = :companyId', { companyId })
      .andWhere('log.customerId = :customerId', { customerId })
      .andWhere("IFNULL(log.oldValue, '') != IFNULL(log.newValue, '')")
      .orderBy('log.changedAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return { list, total, page, pageSize };
  }

  async getOrThrow(companyId: number, id: number): Promise<CustomerEntity> {
    if (!Number.isFinite(id) || id <= 0) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '客户编号无效');
    }
    const customer = await this.customerRepo.findOne({ where: { id, companyId } });
    if (!customer || customer.deletedAt) {
      throw new BusinessException(ErrorCodes.ROOM_NO_NOT_FOUND, '客户档案不存在');
    }
    this.tenantService.assertProjectAccess(customer.projectId);
    return customer;
  }

  /**
   * 按房号查找客户：先精确/候选写法，再同项目模糊匹配（门面「15栋203204205」等）。
   * 同房号多套（如门面一楼/二楼）时须指定 customerId 或房屋性质，避免收费串档。
   */
  async getByRoomNo(
    companyId: number,
    projectId: number,
    roomNo: string,
    opts?: { customerId?: number; propertyType?: string },
  ): Promise<CustomerEntity> {
    this.tenantService.assertProjectAccess(projectId);
    const customerId = Number(opts?.customerId);
    if (Number.isFinite(customerId) && customerId > 0) {
      const customer = await this.getOrThrow(companyId, customerId);
      if (customer.projectId !== projectId) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '客户档案不属于当前项目');
      }
      const inputRoom = String(roomNo ?? '').trim();
      if (inputRoom && !isRoomNoMatch(customer.roomNo, inputRoom) && customer.roomNo !== inputRoom) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '所选档案与房号不一致，请重新查询');
      }
      return customer;
    }

    const input = String(roomNo ?? '').trim();
    if (!input) {
      throw new BusinessException(ErrorCodes.ROOM_NO_NOT_FOUND);
    }

    let matches = await this.listCustomersByRoomNo(companyId, projectId, input);
    if (opts?.propertyType) {
      const want = this.parsePropertyType(String(opts.propertyType));
      matches = matches.filter((c) => normalizePropertyType(c.propertyType) === want);
    }
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new BusinessException(
        ErrorCodes.VALIDATION_FAILED,
        `房号「${input}」对应 ${matches.length} 套档案，请选择房屋性质`,
        undefined,
        {
          candidates: matches.map((c) => {
            const propertyType = normalizePropertyType(c.propertyType);
            return {
              id: c.id,
              roomNo: c.roomNo,
              name: c.name,
              propertyType,
              propertyTypeLabel: PROPERTY_TYPE_LABELS[propertyType] ?? propertyType,
            };
          }),
        },
      );
    }
    const candidates = roomNoLookupCandidates(input);
    throw new BusinessException(
      ErrorCodes.ROOM_NO_NOT_FOUND,
      `该房号不存在客户档案（已尝试：${candidates.slice(0, 4).join(' / ')}${candidates.length > 4 ? '…' : ''}）`,
    );
  }

  /** 同项目按房号列出未删除档案（精确候选优先，其次模糊匹配） */
  private async listCustomersByRoomNo(
    companyId: number,
    projectId: number,
    roomNo: string,
  ): Promise<CustomerEntity[]> {
    const input = String(roomNo ?? '').trim();
    if (!input) return [];
    const inProject = await this.customerRepo.find({
      where: { companyId, projectId },
      order: { id: 'ASC' },
    });
    const live = inProject.filter((c) => !c.deletedAt);
    const candidates = roomNoLookupCandidates(input);
    const exact = live.filter((c) => candidates.includes(c.roomNo) || c.roomNo === input);
    if (exact.length) return exact;
    return live.filter((c) => isRoomNoMatch(c.roomNo, input));
  }

  /** 导入/新建时清洗房号：去空白，保留用户栋号写法 */
  sanitizeRoomNo(raw: string): string {
    const trimmed = String(raw ?? '')
      .trim()
      .replace(/[\u3000\s]+/g, '')
      .replace(/[－—–]/g, '-');
    return trimmed || String(raw ?? '').trim();
  }

  async registerExtKey(
    companyId: number,
    keyName: string,
    displayName: string,
    valueType: string,
    required: boolean,
    validationRule?: string,
  ) {
    const exists = await this.extKeyRepo.findOne({ where: { companyId, keyName } });
    if (exists) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '扩展字段键名已存在');
    return this.extKeyRepo.save(this.extKeyRepo.create({ companyId, keyName, displayName, valueType, required, validationRule }));
  }

  async listExtKeys(companyId: number) {
    return this.extKeyRepo.find({ where: { companyId } });
  }

  /** 存量档案回填 person_id（启动幂等） */
  async backfillPersons(companyId?: number): Promise<number> {
    const qb = this.customerRepo.createQueryBuilder('c').where('c.deletedAt IS NULL').andWhere('(c.personId IS NULL OR c.personId = 0)');
    if (companyId) qb.andWhere('c.companyId = :companyId', { companyId });
    const orphans = await qb.getMany();
    let count = 0;
    for (const c of orphans) {
      try {
        const idCard = c.idCardEncrypted ? this.crypto.decrypt(c.idCardEncrypted) : undefined;
        const phone = this.crypto.decrypt(c.phoneEncrypted);
        const person = await this.ensurePerson(c.companyId, { name: c.name, phone, idCard });
        c.personId = person.id;
        if (!c.residentType) c.residentType = ResidentType.OWNER;
        if (!c.propertyType) c.propertyType = PropertyType.RESIDENTIAL;
        await this.customerRepo.save(c);
        count += 1;
      } catch {
        // 跳过无法解密/校验的脏数据
      }
    }
    return count;
  }

  private async validateExt(companyId: number, ext: Record<string, unknown>): Promise<Record<string, unknown>> {
    const keys = await this.extKeyRepo.find({ where: { companyId } });
    const result: Record<string, unknown> = {};
    for (const reg of keys) {
      const value = ext[reg.keyName];
      if (value === undefined || value === null || value === '') {
        if (reg.required) {
          throw new BusinessException(ErrorCodes.VALIDATION_FAILED, `扩展字段「${reg.displayName}」为必填项`);
        }
        continue;
      }
      if (reg.valueType === 'number' && Number.isNaN(Number(value))) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, `扩展字段「${reg.displayName}」须为数字`);
      }
      result[reg.keyName] = value;
    }
    return result;
  }

  private maskIdCardSafe(encrypted?: string | null): string {
    if (!encrypted) return '';
    try {
      return CryptoService.maskIdCard(this.crypto.decrypt(encrypted));
    } catch {
      return '';
    }
  }

  toSummary(c: CustomerEntity, projectName?: string) {
    return {
      id: c.id,
      personId: c.personId,
      name: c.name,
      roomNo: c.roomNo,
      houseAreaFen: c.houseArea,
      immovableAreaFen: c.immovableArea ?? null,
      houseStatus: c.houseStatus,
      projectId: c.projectId,
      projectName: projectName ?? '',
      residentType: c.residentType ?? ResidentType.OWNER,
      propertyType: normalizePropertyType(c.propertyType),
      idCardMasked: this.maskIdCardSafe(c.idCardEncrypted),
      deliveryDate: c.deliveryDate ?? null,
      depositBalanceFen: c.depositBalanceFen ?? 0,
    };
  }

  toView(c: CustomerEntity, projectName?: string) {
    const locked = this.isProfileLocked(c);
    const phonePlain = this.crypto.decrypt(c.phoneEncrypted);
    const idCardPlain = c.idCardEncrypted ? this.crypto.decrypt(c.idCardEncrypted) : '';
    return {
      id: c.id,
      personId: c.personId,
      projectId: c.projectId,
      projectName: projectName ?? '',
      residentType: c.residentType ?? ResidentType.OWNER,
      propertyType: normalizePropertyType(c.propertyType),
      name: c.name,
      roomNo: c.roomNo,
      phone: phonePlain,
      phoneMasked: phonePlain,
      idCard: idCardPlain || null,
      idCardMasked: this.maskIdCardSafe(c.idCardEncrypted),
      houseAreaFen: c.houseArea,
      immovableAreaFen: c.immovableArea ?? null,
      houseStatus: c.houseStatus,
      contractDate: c.contractDate,
      feeStartDate: c.feeStartDate,
      decorateDate: c.decorateDate,
      deliveryDate: c.deliveryDate,
      depositBalanceFen: c.depositBalanceFen ?? 0,
      profileConfirmedAt: c.profileConfirmedAt ?? null,
      profileUnlockUntil: c.profileUnlockUntil ?? null,
      /** 提示用：核心资料已有 customer:update 即可改，不再强制解锁 */
      profileLocked: locked,
      canEditProfile: true,
      ext: c.ext ? JSON.parse(c.ext) : undefined,
    };
  }
}
