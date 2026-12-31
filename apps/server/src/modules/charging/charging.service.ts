import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import {
  AdminInboxType,
  BuiltInRoles,
  CHARGE_TYPE_LABELS,
  ChargeType,
  DiscountType,
  ErrorCodes,
  evaluateVacantDiscount,
  FeeItemCode,
  HOUSE_STATUS_LABELS,
  HouseStatus,
  LedgerStatus,
  normalizeHouseStatus,
  parseVacantDiscountPolicy,
  PaymentStatus,
  ReceiptStatus,
  RECEIPT_DELIVERY_PROPERTY_REMARK,
  RECEIPT_FIXED_REMARK,
  VacantDiscountPolicy,
  billingAreaBasisFrom,
  formatYuanInt,
  resolveBillingAreaFen,
  yuanToFen,
  appliedUnitPriceFromCalcBasis,
  PayerKind,
  parsePayerKind,
  PARKING_KIND_LABELS,
  ParkingKind,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { TenantService } from '../../common/tenant/tenant.service';
import { CustomerEntity, ProjectEntity } from '../../database/entities/org-entities';
import { ChargingPileEntity, PayerProfileEntity, ParkingSpaceEntity } from '../../database/entities/parking-entities';
import { UserEntity } from '../../database/entities/auth-entities';
import {
  FeeCategoryEntity,
  PaymentMethodEntity,
  PaymentRecordEntity,
  PropertyFeeLedgerEntity,
  ReceiptOrderEntity,
  ReceiptOrderItemEntity,
} from '../../database/entities/charging-entities';
import { FeeCalculationService, FeeCalcResult } from '../fee-calculation/fee-calculation.service';
import { CustomerService } from '../customer/customer.service';
import {
  AdminInboxService,
  FINANCE_CONFIRM_AUDIENCE_ROLES,
} from '../admin-inbox/admin-inbox.service';
import { PermissionService } from '../permission/permission.service';
import { SequenceService } from './sequence.service';

function appliedUnitPriceFromCalc(item: FeeCalcResult | undefined, fallbackFen: number) {
  return appliedUnitPriceFromCalcBasis(item?.calcBasis, fallbackFen);
}

export interface ChargeResult {
  orderNo: string;
  receivableAmount: number;
  discountAmount: number;
  depositDeduct: number;
  receivedAmount: number;
  items: FeeCalcResult[];
  remark: string;
  /** pending=待财务确认；effective=已直接入账（管理员/财务） */
  status?: string;
  billingInfo?: Record<string, unknown>;
}

@Injectable()
export class ChargingService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(ReceiptOrderEntity) private readonly receiptRepo: Repository<ReceiptOrderEntity>,
    @InjectRepository(ReceiptOrderItemEntity) private readonly itemRepo: Repository<ReceiptOrderItemEntity>,
    @InjectRepository(PropertyFeeLedgerEntity) private readonly ledgerRepo: Repository<PropertyFeeLedgerEntity>,
    @InjectRepository(PaymentRecordEntity) private readonly paymentRepo: Repository<PaymentRecordEntity>,
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    @InjectRepository(PaymentMethodEntity) private readonly methodRepo: Repository<PaymentMethodEntity>,
    @InjectRepository(FeeCategoryEntity) private readonly categoryRepo: Repository<FeeCategoryEntity>,
    @InjectRepository(PayerProfileEntity) private readonly payerRepo: Repository<PayerProfileEntity>,
    @InjectRepository(ParkingSpaceEntity) private readonly parkingRepo: Repository<ParkingSpaceEntity>,
    private readonly feeCalculationService: FeeCalculationService,
    private readonly sequenceService: SequenceService,
    private readonly tenantService: TenantService,
    private readonly customerService: CustomerService,
    private readonly configService: ConfigService,
    private readonly adminInboxService: AdminInboxService,
    private readonly permissionService: PermissionService,
  ) {}

  /** 公司管理员 / 财务：收费登记可直接入账；其余角色须财务确认 */
  private async canDirectPost(companyId: number, userId: number): Promise<boolean> {
    const resolved = await this.permissionService.resolveForUser(companyId, userId);
    return resolved.roles.some(
      (r) => r.code === BuiltInRoles.COMPANY_ADMIN || r.code === BuiltInRoles.FINANCE,
    );
  }

  private vacantPolicy(): VacantDiscountPolicy {
    return parseVacantDiscountPolicy(this.configService.get<string>('vacantDiscountPolicy'));
  }

  /** 空置房优惠：策略可配置（HOUSE_STATUS / BY_MONTH / BY_YEAR） */
  private assertVacantDiscountAllowed(
    customer: CustomerEntity,
    discountType?: DiscountType,
    range?: { startMonth: string; months: number },
  ) {
    if (discountType !== DiscountType.VACANT) return;
    const result = evaluateVacantDiscount({
      policy: this.vacantPolicy(),
      houseStatus: customer.houseStatus,
      decorateDate: customer.decorateDate,
      startMonth: range?.startMonth ?? FeeCalculationService.monthOf(new Date().toISOString()),
      months: range?.months ?? 1,
    });
    if (!result.allowed) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, result.reason ?? '不可享受空置房优惠');
    }
  }

  private isYearMonth(value?: string): value is string {
    return !!value && /^\d{4}-\d{2}$/.test(value);
  }

  /** 空置优惠时段写入快照；未传时默认本次计费区间 */
  private resolveVacantPeriod(
    discountType: DiscountType | undefined,
    vacantStartMonth: string | undefined,
    vacantEndMonth: string | undefined,
    billingStartMonth: string,
    billingEndMonth: string,
  ): { vacantStartMonth?: string; vacantEndMonth?: string } {
    if (discountType !== DiscountType.VACANT) return {};
    const start = this.isYearMonth(vacantStartMonth) ? vacantStartMonth : billingStartMonth;
    const end = this.isYearMonth(vacantEndMonth) ? vacantEndMonth : billingEndMonth;
    if (!this.isYearMonth(start) || !this.isYearMonth(end) || start > end) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '空置优惠时段无效');
    }
    if (start < billingStartMonth || end > billingEndMonth) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '空置优惠时段须落在本次计费区间内');
    }
    return { vacantStartMonth: start, vacantEndMonth: end };
  }

  private async resolvePaymentMethodName(
    manager: EntityManager,
    companyId: number,
    methodCode: string,
  ): Promise<string> {
    const method = await manager.findOne(PaymentMethodEntity, { where: { companyId, code: methodCode } });
    return method?.name ?? methodCode;
  }

  private receiptPaidAt(receipt: ReceiptOrderEntity, paymentPaidAt?: string | null): string | undefined {
    const created = receipt.createdAt ? String(receipt.createdAt) : undefined;
    return receipt.paidAt || paymentPaidAt || created || undefined;
  }

  /** 押金抵扣：有装修日期即可，且不超过押金余额（交房当场收取时可把本笔押金计入可用） */
  private assertDepositDeductAllowed(
    _companyId: number,
    customer: CustomerEntity,
    depositDeduct?: number,
    extraAvailableFen = 0,
  ) {
    if (!depositDeduct || depositDeduct <= 0) return;
    if (!String(customer.decorateDate ?? '').trim()) {
      throw new BusinessException(
        ErrorCodes.VALIDATION_FAILED,
        '无装修日期不可押金抵扣；请先登记装修报备或补录装修日期',
      );
    }
    const balance = (customer.depositBalanceFen ?? 0) + extraAvailableFen;
    if (depositDeduct > balance) {
      throw new BusinessException(
        ErrorCodes.DEDUCT_EXCEED_LIMIT,
        `押金抵扣超出剩余押金（剩余 ${formatYuanInt(balance)} 元）`,
      );
    }
  }

  /* ============ 6.2 交房缴费（单事务） ============ */
  async chargeDelivery(input: {
    projectId: number;
    roomNo: string;
    customerId?: number;
    discountType?: DiscountType;
    discountAmount?: number;
    depositDeduct?: number;
    paymentMethodCode: string;
    feeEndMonth?: string;
    feeStartDate?: string;
    feeEndDate?: string;
    vacantStartMonth?: string;
    vacantEndMonth?: string;
  }): Promise<ChargeResult> {
    const companyId = this.tenantService.requireCompanyId();
    const userId = this.tenantService.requireUserId();
    const prefix = process.env.RECEIPT_NO_PREFIX ?? 'PM';
    const seqDate = new Date().toISOString().slice(0, 10);
    const directPost = await this.canDirectPost(companyId, userId);

    this.tenantService.assertProjectAccess(input.projectId);
    const resolved = await this.customerService.getByRoomNo(companyId, input.projectId, input.roomNo, {
      customerId: input.customerId,
    });

    return this.dataSource.transaction(async (manager) => {
      // ① 客户与项目（事务内按已解析档案复查，房号支持栋号/连号宽松匹配）
      const customer = await manager.findOne(CustomerEntity, {
        where: { id: resolved.id, companyId },
      });
      if (!customer || customer.deletedAt) throw new BusinessException(ErrorCodes.ROOM_NO_NOT_FOUND);
      const project = await manager.findOne(ProjectEntity, { where: { id: input.projectId, companyId } });
      if (!project) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在');

      // ①a 仅以「是否已有生效/待确认/作废待确认的交房收款单」判断，不以房屋状态拦截。
      // 存量导入常带交房时间并把状态写成「未装修」，但系统里尚未做过交房缴费。
      const existingDelivery = await manager.findOne(ReceiptOrderEntity, {
        where: [
          { companyId, customerId: customer.id, chargeType: ChargeType.DELIVERY, status: ReceiptStatus.EFFECTIVE },
          { companyId, customerId: customer.id, chargeType: ChargeType.DELIVERY, status: ReceiptStatus.PENDING },
          { companyId, customerId: customer.id, chargeType: ChargeType.DELIVERY, status: ReceiptStatus.VOID_PENDING },
        ],
      });
      if (existingDelivery) {
        const tip =
          existingDelivery.status === ReceiptStatus.VOID_PENDING
            ? `该房交房缴费单 ${existingDelivery.orderNo} 作废待确认，确认前不可重复交房缴费`
            : existingDelivery.status === ReceiptStatus.PENDING
              ? `该房交房缴费单 ${existingDelivery.orderNo} 待财务确认，确认前不可重复提交`
              : `该房已交房缴费（单据 ${existingDelivery.orderNo}），请勿重复提交`;
        throw new BusinessException(ErrorCodes.FEE_ALREADY_PAID, tip);
      }

      // ② 计算四项费用（物业费按起始日精确到天；截止月可覆盖默认年底）
      const ledgers = await manager.find(PropertyFeeLedgerEntity, { where: { companyId, customerId: customer.id } });
      const ctx = await this.feeCalculationService.resolveParameters(
        companyId,
        input.projectId,
        customer.propertyType,
      );
      const defaultEndMonth = await this.feeCalculationService.resolveAsOfMonth(
        companyId,
        new Date(),
        customer.feeStartDate,
      );
      const customStart = FeeCalculationService.isYmd(input.feeStartDate);
      const customEnd =
        FeeCalculationService.isYmd(input.feeEndDate) ||
        !!(input.feeEndMonth && /^\d{4}-\d{2}$/.test(input.feeEndMonth));
      let feeStartDate = customStart
        ? String(input.feeStartDate).slice(0, 10)
        : String(customer.feeStartDate).slice(0, 10);
      let feeEndDate = FeeCalculationService.isYmd(input.feeEndDate)
        ? String(input.feeEndDate).slice(0, 10)
        : input.feeEndMonth && /^\d{4}-\d{2}$/.test(input.feeEndMonth)
          ? FeeCalculationService.lastDayOfMonth(input.feeEndMonth)
          : FeeCalculationService.billableToDate(customer.feeStartDate, defaultEndMonth);
      if (!customStart && !customEnd) {
        feeStartDate = FeeCalculationService.nextUnpaidStartDate(customer.feeStartDate, ledgers);
        feeEndDate = FeeCalculationService.billableToDate(customer.feeStartDate, defaultEndMonth);
      }
      if (feeEndDate < feeStartDate) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '物业费截止日期不能早于起始日期');
      }
      const covered = FeeCalculationService.monthsFromDateRange(feeStartDate, feeEndDate);
      const feeStartMonth = covered.startMonth;
      const feeEndMonth = covered.endMonth;
      const arrearsMonths = covered.months;
      if (arrearsMonths > 0 && FeeCalculationService.hasDateOverlap(feeStartDate, feeEndDate, ledgers, customer.feeStartDate)) {
        throw new BusinessException(ErrorCodes.FEE_ALREADY_PAID, '所选日期与已缴/预占区间重叠');
      }
      this.assertVacantDiscountAllowed(customer, input.discountType, {
        startMonth: feeStartMonth,
        months: Math.max(1, arrearsMonths || 1),
      });
      const areaBasis = billingAreaBasisFrom(customer, project);
      const billingAreaFen = resolveBillingAreaFen(areaBasis, feeEndDate);
      const items = this.feeCalculationService.calcDeliveryFees(
        areaBasis,
        arrearsMonths,
        ctx,
        feeStartDate,
        { startDate: feeStartDate, endDate: feeEndDate },
      );
      const receivable = items.reduce((s, i) => s + i.amount, 0);
      const appliedPrice = appliedUnitPriceFromCalc(
        items.find((i) => i.feeItemCode === FeeItemCode.PROPERTY_FEE),
        ctx.unitPrice,
      );
      const depositCollected =
        items.find((i) => i.feeItemCode === FeeItemCode.DEPOSIT_DECORATION)?.amount ?? 0;

      // ②a 校验优惠 + 押金抵扣 ≤ 应交；实收 ≥ 0
      const discountAmount = input.discountAmount ?? 0;
      const depositDeduct = input.depositDeduct ?? 0;
      if (input.discountType && discountAmount > receivable) {
        throw new BusinessException(ErrorCodes.DISCOUNT_EXCEED_RECEIVABLE);
      }
      if (depositDeduct > receivable - discountAmount) {
        throw new BusinessException(ErrorCodes.DEDUCT_EXCEED_LIMIT, '抵扣金额超出可抵扣上限');
      }
      this.assertDepositDeductAllowed(companyId, customer, depositDeduct, depositCollected);
      const received = receivable - discountAmount - depositDeduct;
      if (received < 0) {
        throw new BusinessException(ErrorCodes.RECEIVED_NEGATIVE);
      }

      // ③ 发号 + ④ 收款单（pending 待财务确认）+ 明细行
      const orderNo = await this.sequenceService.nextOrderNo(
        manager,
        companyId,
        prefix,
        seqDate,
        input.projectId,
      );
      const now = new Date().toISOString();
      const payeeName = (await manager.findOne(UserEntity, { where: { id: userId } }))?.realName ?? '收费员';
      // 实缴区间以欠费月数为准，不等于预览「计费截止月」
      const startMonth = feeStartMonth;
      const paidEndMonth = arrearsMonths > 0 ? feeEndMonth : feeStartMonth;
      const vacantPeriod = this.resolveVacantPeriod(
        input.discountType,
        input.vacantStartMonth,
        input.vacantEndMonth,
        startMonth,
        paidEndMonth,
      );
      const paymentMethodName = await this.resolvePaymentMethodName(
        manager,
        companyId,
        input.paymentMethodCode,
      );
      const depositItem = items.find((i) => i.feeItemCode === FeeItemCode.DEPOSIT_DECORATION);
      const receipt = await manager.save(
        manager.create(ReceiptOrderEntity, {
          companyId,
          projectId: input.projectId,
          customerId: customer.id,
          orderNo,
          chargeType: ChargeType.DELIVERY,
          snapshotJson: JSON.stringify({
            projectName: project.name,
            roomNo: customer.roomNo,
            customerName: customer.name,
            houseAreaFen: customer.houseArea,
            immovableAreaFen: customer.immovableArea ?? null,
            areaCutoffDate: project.areaCutoffDate ?? null,
            billingAreaFen,
            houseStatus: customer.houseStatus,
            arrearsMonths,
          }),
          discountType: input.discountType,
          discountAmount,
          depositDeduct,
          receivableAmount: receivable,
          receivedAmount: received,
          payerSnapshot: JSON.stringify({
            projectName: project.name,
            customerName: customer.name,
            roomNo: customer.roomNo,
            houseStatus: customer.houseStatus,
            houseStatusLabel: HOUSE_STATUS_LABELS[customer.houseStatus as keyof typeof HOUSE_STATUS_LABELS] ?? '',
            items,
            feeStartMonth: startMonth,
            feeEndMonth: paidEndMonth,
            feeStartDate,
            feeEndDate,
            asOfFeeEndMonth: feeEndMonth,
            months: arrearsMonths,
            houseAreaFen: customer.houseArea,
            immovableAreaFen: customer.immovableArea ?? null,
            areaCutoffDate: project.areaCutoffDate ?? null,
            billingAreaFen,
            unitPriceFen: appliedPrice.unitPriceFen,
            unitPriceLabel: appliedPrice.unitPriceLabel,
            feeStandard: items.find((i) => i.feeItemCode === FeeItemCode.PROPERTY_FEE)?.calcBasis,
            discountType: input.discountType,
            discountAmount,
            ...vacantPeriod,
            paymentMethodCode: input.paymentMethodCode,
            paymentMethodName,
            payee: payeeName,
            submittedAt: now,
            paidAt: now,
            depositCollected: depositItem?.amount ?? 0,
          }),
          status: directPost ? ReceiptStatus.EFFECTIVE : ReceiptStatus.PENDING,
          paidAt: now,
          payeeName,
          submittedBy: userId,
          remark: RECEIPT_DELIVERY_PROPERTY_REMARK,
        }),
      );
      const orderId = (receipt as ReceiptOrderEntity).id;
      await manager.save(
        items.map((item) =>
          manager.create(ReceiptOrderItemEntity, {
            companyId,
            orderId,
            feeItemCode: item.feeItemCode,
            calcBasisSnapshot: item.calcBasis,
            parameterSnapshot: JSON.stringify(item.parameterSnapshot),
            amount: item.amount,
          }),
        ),
      );

      // ⑤ 物业费月段台账（直接入账=effective；否则 pending 待财务确认）
      if (arrearsMonths > 0) {
        await manager.save(
          manager.create(PropertyFeeLedgerEntity, {
            companyId,
            customerId: customer.id,
            receiptOrderId: orderId,
            startMonth,
            endMonth: paidEndMonth,
            startDate: feeStartDate,
            endDate: feeEndDate,
            months: arrearsMonths,
            unitPriceSnapshot: appliedPrice.unitPriceFen,
            areaSnapshot: billingAreaFen,
            status: directPost ? LedgerStatus.EFFECTIVE : LedgerStatus.PENDING,
          }),
        );
      }

      // ⑥ 支付记录
      await manager.save(
        manager.create(PaymentRecordEntity, {
          companyId,
          receiptOrderId: orderId,
          methodCode: input.paymentMethodCode,
          channelType: 'offline_record',
          channelTradeNo: `STAFF-${orderNo}`,
          amount: received,
          status: directPost ? PaymentStatus.SUCCESS : PaymentStatus.PENDING,
          paidAt: now,
          ...(directPost ? { operatorId: userId } : {}),
        }),
      );

      // ⑦ 管理员/财务直接入账：立即更新房屋与押金；其余角色等财务确认后再改
      if (directPost) {
        customer.deliveryDate = now;
        customer.houseStatus = HouseStatus.UNDECORATED;
        if (depositItem && depositItem.amount > 0) {
          customer.depositBalanceFen = (customer.depositBalanceFen ?? 0) + depositItem.amount;
        }
        if (depositDeduct > 0) {
          customer.depositBalanceFen = Math.max(0, (customer.depositBalanceFen ?? 0) - depositDeduct);
        }
        await manager.save(customer);
      } else {
        await this.adminInboxService.create(
          {
            companyId,
            projectId: input.projectId,
            type: AdminInboxType.STAFF_CHARGE_SUBMIT,
            title: '交房缴费待财务确认',
            content: `${project.name} ${customer.roomNo} ${customer.name} 交房缴费 ¥${formatYuanInt(received)}，单号 ${orderNo}（登记人 ${payeeName}）`,
            linkPath: `/payment-confirm?orderNo=${encodeURIComponent(orderNo)}`,
            bizRef: `receipt:${orderId}`,
            audience: { roleCodes: FINANCE_CONFIRM_AUDIENCE_ROLES },
          },
          manager,
        );
      }

      return {
        orderNo,
        receivableAmount: receivable,
        discountAmount,
        depositDeduct,
        receivedAmount: received,
        items,
        remark: RECEIPT_DELIVERY_PROPERTY_REMARK,
        paidAt: now,
        payeeName,
        status: directPost ? ReceiptStatus.EFFECTIVE : ReceiptStatus.PENDING,
        payerSnapshot: JSON.parse((receipt as ReceiptOrderEntity).payerSnapshot || '{}'),
        billingInfo: {
          feeStartMonth: startMonth,
          feeEndMonth: paidEndMonth,
          feeStartDate,
          feeEndDate,
          months: arrearsMonths,
          houseAreaSnapshot: billingAreaFen,
          unitPriceSnapshot: appliedPrice.unitPriceFen,
          unitPriceLabel: appliedPrice.unitPriceLabel,
          feeStandard: items.find((i) => i.feeItemCode === FeeItemCode.PROPERTY_FEE)?.calcBasis,
        },
      };
    });
  }

  /* ============ 6.3 物业费续费（单事务 + 月段台账） ============ */
  async chargeProperty(input: {
    projectId: number;
    roomNo: string;
    customerId?: number;
    months?: number;
    startMonth?: string;
    startDate?: string;
    endDate?: string;
    discountType?: DiscountType;
    discountAmount?: number;
    depositDeduct?: number;
    paymentMethodCode: string;
    vacantStartMonth?: string;
    vacantEndMonth?: string;
  }): Promise<ChargeResult> {
    const companyId = this.tenantService.requireCompanyId();
    const userId = this.tenantService.requireUserId();
    const prefix = process.env.RECEIPT_NO_PREFIX ?? 'PM';
    const seqDate = new Date().toISOString().slice(0, 10);
    const directPost = await this.canDirectPost(companyId, userId);
    const resolved = await this.customerService.getByRoomNo(companyId, input.projectId, input.roomNo, {
      customerId: input.customerId,
    });

    return this.dataSource.transaction(async (manager) => {
      const customer = await manager.findOne(CustomerEntity, {
        where: { id: resolved.id, companyId },
      });
      if (!customer || customer.deletedAt) throw new BusinessException(ErrorCodes.ROOM_NO_NOT_FOUND);
      const project = await manager.findOne(ProjectEntity, { where: { id: input.projectId, companyId } });
      if (!project) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在');
      this.assertDepositDeductAllowed(companyId, customer, input.depositDeduct);

      // 允许预缴：月数 1～120，仅校验与已缴/预占月段不重叠（可缴到明年）
      const ledgers = await manager.find(PropertyFeeLedgerEntity, { where: { companyId, customerId: customer.id } });
      const ctx = await this.feeCalculationService.resolveParameters(
        companyId,
        input.projectId,
        customer.propertyType,
      );
      const asOfMonth = await this.feeCalculationService.resolveAsOfMonth(
        companyId,
        new Date(),
        customer.feeStartDate,
      );
      const totalBillableMonths = this.feeCalculationService.totalBillableMonthsAsOf(
        customer.feeStartDate,
        asOfMonth,
      );
      const paidMonths = this.feeCalculationService.paidMonths(ledgers);
      const remainingMonths = Math.max(0, totalBillableMonths - paidMonths);
      const startDate = FeeCalculationService.isYmd(input.startDate)
        ? String(input.startDate).slice(0, 10)
        : input.startMonth && /^\d{4}-\d{2}$/.test(input.startMonth)
          ? FeeCalculationService.defaultChargeStartDate(customer.feeStartDate, input.startMonth)
          : FeeCalculationService.nextUnpaidStartDate(customer.feeStartDate, ledgers);
      const endDate = FeeCalculationService.isYmd(input.endDate)
        ? String(input.endDate).slice(0, 10)
        : input.months
          ? FeeCalculationService.periodEndAfterMonths(startDate, input.months)
          : FeeCalculationService.billableToDate(customer.feeStartDate, asOfMonth);
      if (endDate < startDate) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '物业费截止日期不能早于起始日期');
      }
      const covered = FeeCalculationService.monthsFromDateRange(startDate, endDate);
      const startMonth = covered.startMonth;
      const endMonth = covered.endMonth;
      const months = covered.months;
      if (!Number.isInteger(months) || months <= 0 || months > 120) {
        throw new BusinessException(ErrorCodes.CHARGE_MONTHS_INVALID, '续费月数须为 1～120 的整数');
      }
      if (FeeCalculationService.hasDateOverlap(startDate, endDate, ledgers, customer.feeStartDate)) {
        throw new BusinessException(ErrorCodes.FEE_ALREADY_PAID, '所选日期与已缴/预占区间重叠');
      }
      this.assertVacantDiscountAllowed(customer, input.discountType, {
        startMonth,
        months,
      });
      const vacantPeriod = this.resolveVacantPeriod(
        input.discountType,
        input.vacantStartMonth,
        input.vacantEndMonth,
        startMonth,
        endMonth,
      );
      const areaBasis = billingAreaBasisFrom(customer, project);
      const billingAreaFen = resolveBillingAreaFen(areaBasis, endDate);
      const calcItem = this.feeCalculationService.calcPropertyFeeForPeriod(
        areaBasis,
        customer.feeStartDate,
        ctx,
        { startDate, endDate, startMonth, months },
      );
      const appliedPrice = appliedUnitPriceFromCalc(calcItem, ctx.unitPrice);
      const receivable = calcItem.amount;
      const discountAmount = input.discountAmount ?? 0;
      const depositDeduct = input.depositDeduct ?? 0;
      if (input.discountType && discountAmount > receivable) {
        throw new BusinessException(ErrorCodes.DISCOUNT_EXCEED_RECEIVABLE);
      }
      if (depositDeduct > receivable - discountAmount) {
        throw new BusinessException(ErrorCodes.DEDUCT_EXCEED_LIMIT);
      }
      const received = receivable - discountAmount - depositDeduct;
      if (received < 0) {
        throw new BusinessException(ErrorCodes.RECEIVED_NEGATIVE);
      }

      const orderNo = await this.sequenceService.nextOrderNo(
        manager,
        companyId,
        prefix,
        seqDate,
        input.projectId,
      );
      const now = new Date().toISOString();
      const payeeName = (await manager.findOne(UserEntity, { where: { id: userId } }))?.realName ?? '收费员';
      const paymentMethodName = await this.resolvePaymentMethodName(
        manager,
        companyId,
        input.paymentMethodCode,
      );
      const receipt = await manager.save(
        manager.create(ReceiptOrderEntity, {
          companyId,
          projectId: input.projectId,
          customerId: customer.id,
          orderNo,
          chargeType: ChargeType.PROPERTY,
          snapshotJson: JSON.stringify({
            projectName: project.name,
            roomNo: customer.roomNo,
            customerName: customer.name,
            houseAreaFen: customer.houseArea,
            immovableAreaFen: customer.immovableArea ?? null,
            areaCutoffDate: project.areaCutoffDate ?? null,
            billingAreaFen,
            houseStatus: customer.houseStatus,
          }),
          discountType: input.discountType,
          discountAmount,
          depositDeduct,
          receivableAmount: receivable,
          receivedAmount: received,
          // payer_snapshot：spec 5.4.1 规则 1 收款单全部字段快照
          payerSnapshot: JSON.stringify({
            projectName: project.name,
            customerName: customer.name,
            roomNo: customer.roomNo,
            houseStatus: customer.houseStatus,
            houseStatusLabel: HOUSE_STATUS_LABELS[customer.houseStatus as keyof typeof HOUSE_STATUS_LABELS] ?? '',
            orderNo,
            feeStartMonth: startMonth,
            feeEndMonth: endMonth,
            feeStartDate: startDate,
            feeEndDate: endDate,
            totalBillableMonths,
            paidMonths,
            remainingMonthsAfter: remainingMonths - months,
            houseAreaFen: customer.houseArea,
            immovableAreaFen: customer.immovableArea ?? null,
            areaCutoffDate: project.areaCutoffDate ?? null,
            billingAreaFen,
            unitPriceFen: appliedPrice.unitPriceFen,
            unitPriceLabel: appliedPrice.unitPriceLabel,
            feeStandard: calcItem.calcBasis,
            receivableAmount: receivable,
            discountType: input.discountType,
            discountAmount,
            ...vacantPeriod,
            depositDeduct,
            receivedAmount: received,
            paymentMethodCode: input.paymentMethodCode,
            paymentMethodName,
            payee: payeeName,
            submittedAt: now,
            paidAt: now,
          }),
          status: directPost ? ReceiptStatus.EFFECTIVE : ReceiptStatus.PENDING,
          paidAt: now,
          payeeName,
          submittedBy: userId,
          remark: RECEIPT_DELIVERY_PROPERTY_REMARK,
        }),
      );
      const orderId = (receipt as ReceiptOrderEntity).id;
      await manager.save(
        manager.create(ReceiptOrderItemEntity, {
          companyId,
          orderId,
          feeItemCode: FeeItemCode.PROPERTY_FEE,
          calcBasisSnapshot: calcItem.calcBasis,
          parameterSnapshot: JSON.stringify(calcItem.parameterSnapshot),
          amount: receivable,
        }),
      );

      // 月段台账（直接入账=effective；否则 pending 待财务确认）
      await manager.save(
        manager.create(PropertyFeeLedgerEntity, {
          companyId,
          customerId: customer.id,
          receiptOrderId: orderId,
          startMonth,
          endMonth,
          startDate,
          endDate,
          months,
          unitPriceSnapshot: appliedPrice.unitPriceFen,
          areaSnapshot: billingAreaFen,
          status: directPost ? LedgerStatus.EFFECTIVE : LedgerStatus.PENDING,
        }),
      );

      await manager.save(
        manager.create(PaymentRecordEntity, {
          companyId,
          receiptOrderId: orderId,
          methodCode: input.paymentMethodCode,
          channelType: 'offline_record',
          channelTradeNo: `STAFF-${orderNo}`,
          amount: received,
          status: directPost ? PaymentStatus.SUCCESS : PaymentStatus.PENDING,
          paidAt: now,
          ...(directPost ? { operatorId: userId } : {}),
        }),
      );

      if (directPost && depositDeduct > 0) {
        customer.depositBalanceFen = Math.max(0, (customer.depositBalanceFen ?? 0) - depositDeduct);
        await manager.save(customer);
      } else if (!directPost) {
        await this.adminInboxService.create(
          {
            companyId,
            projectId: input.projectId,
            type: AdminInboxType.STAFF_CHARGE_SUBMIT,
            title: '物业费续费待财务确认',
            content: `${project.name} ${customer.roomNo} ${customer.name} 续费 ${months} 个月（${startDate}~${endDate}）¥${formatYuanInt(received)}，单号 ${orderNo}（登记人 ${payeeName}）`,
            linkPath: `/payment-confirm?orderNo=${encodeURIComponent(orderNo)}`,
            bizRef: `receipt:${orderId}`,
            audience: { roleCodes: FINANCE_CONFIRM_AUDIENCE_ROLES },
          },
          manager,
        );
      }

      return {
        orderNo,
        receivableAmount: receivable,
        discountAmount,
        depositDeduct,
        receivedAmount: received,
        items: [calcItem],
        remark: RECEIPT_DELIVERY_PROPERTY_REMARK,
        paidAt: now,
        payeeName,
        status: directPost ? ReceiptStatus.EFFECTIVE : ReceiptStatus.PENDING,
        payerSnapshot: JSON.parse((receipt as ReceiptOrderEntity).payerSnapshot || '{}'),
        billingInfo: {
          feeStartMonth: startMonth,
          feeEndMonth: endMonth,
          feeStartDate: startDate,
          feeEndDate: endDate,
          months,
          totalBillableMonths,
          paidMonths,
          remainingMonths,
          houseAreaSnapshot: billingAreaFen,
          unitPriceSnapshot: appliedPrice.unitPriceFen,
          unitPriceLabel: appliedPrice.unitPriceLabel,
          feeStandard: calcItem.calcBasis,
        },
      };
    });
  }

  /* ============ 6.4 其他缴费 ============ */
  async chargeOther(input: {
    projectId: number;
    roomNo?: string;
    customerId?: number;
    propertyType?: string;
    feeCategoryCode: string;
    amount: number;
    discountAmount?: number;
    paymentMethodCode: string;
    payerKind?: string;
    payerName?: string;
    payerPhone?: string;
    linkedCustomerId?: number;
    parkingSpaceId?: number;
    parkingCode?: string;
    chargingPileId?: number;
    subjectNo?: string;
    calcNote?: string;
  }): Promise<ChargeResult> {
    const companyId = this.tenantService.requireCompanyId();
    const userId = this.tenantService.requireUserId();
    const prefix = process.env.RECEIPT_NO_PREFIX ?? 'PM';
    const seqDate = new Date().toISOString().slice(0, 10);
    const directPost = await this.canDirectPost(companyId, userId);
    this.tenantService.assertProjectAccess(input.projectId);

    return this.dataSource.transaction(async (manager) => {
      const project = await manager.findOne(ProjectEntity, { where: { id: input.projectId, companyId } });
      if (!project) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在');
      if (!input.feeCategoryCode) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请选择费用类别');
      }
      const category = await manager.findOne(FeeCategoryEntity, {
        where: { companyId, code: input.feeCategoryCode, enabled: true },
      });
      if (!category) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '费用类别不存在或已停用');
      }
      if (!Number.isInteger(input.amount) || input.amount <= 0) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '费用金额必须大于 0');
      }
      const discountAmount = input.discountAmount ?? 0;
      if (discountAmount > input.amount) {
        throw new BusinessException(ErrorCodes.DISCOUNT_EXCEED_RECEIVABLE);
      }
      const received = input.amount - discountAmount;
      if (received < 0) {
        throw new BusinessException(ErrorCodes.RECEIVED_NEGATIVE);
      }

      const payer = await this.resolveOtherPayer(manager, companyId, input);
      const feeStandard = String(input.calcNote ?? '').trim()
        || `${category.name}：固定录入 ${formatYuanInt(input.amount)}元`;

      const orderNo = await this.sequenceService.nextOrderNo(
        manager,
        companyId,
        prefix,
        seqDate,
        input.projectId,
      );
      const now = new Date().toISOString();
      const payeeName = (await manager.findOne(UserEntity, { where: { id: userId } }))?.realName ?? '收费员';
      const paymentMethodName = await this.resolvePaymentMethodName(
        manager,
        companyId,
        input.paymentMethodCode,
      );
      const snapshot = {
        projectName: project.name,
        roomNo: payer.subjectNo,
        customerName: payer.name,
        houseStatus: payer.houseStatus,
        feeCategoryCode: category.code,
        feeCategoryName: category.name,
        payerKind: payer.kind,
        subjectLabel: payer.subjectLabel,
        payerPhone: payer.phone,
      };
      const receipt = await manager.save(
        manager.create(ReceiptOrderEntity, {
          companyId,
          projectId: input.projectId,
          customerId: payer.customerId,
          payerProfileId: payer.profileId,
          parkingSpaceId: payer.parkingSpaceId,
          orderNo,
          chargeType: ChargeType.OTHER,
          snapshotJson: JSON.stringify(snapshot),
          discountAmount,
          receivableAmount: input.amount,
          receivedAmount: received,
          feeCategoryRef: category.id,
          payerSnapshot: JSON.stringify({
            ...snapshot,
            houseStatusLabel: payer.houseStatusLabel,
            hideHouseStatus: payer.kind !== PayerKind.HOUSING,
            feeStandard,
            amount: input.amount,
            discountAmount,
            receivedAmount: received,
            paymentMethodCode: input.paymentMethodCode,
            paymentMethodName,
            payee: payeeName,
            submittedAt: now,
            paidAt: now,
          }),
          status: directPost ? ReceiptStatus.EFFECTIVE : ReceiptStatus.PENDING,
          paidAt: now,
          payeeName,
          submittedBy: userId,
          remark: RECEIPT_FIXED_REMARK,
        }),
      );
      const orderId = (receipt as ReceiptOrderEntity).id;

      await manager.save(
        manager.create(ReceiptOrderItemEntity, {
          companyId,
          orderId,
          feeItemCode: FeeItemCode.OTHER_FEE,
          feeCategoryRef: category.id,
          calcBasisSnapshot: feeStandard,
          amount: input.amount,
        }),
      );
      await manager.save(
        manager.create(PaymentRecordEntity, {
          companyId,
          receiptOrderId: orderId,
          methodCode: input.paymentMethodCode,
          channelType: 'offline_record',
          channelTradeNo: `STAFF-${orderNo}`,
          amount: received,
          status: directPost ? PaymentStatus.SUCCESS : PaymentStatus.PENDING,
          paidAt: now,
          ...(directPost ? { operatorId: userId } : {}),
        }),
      );

      if (!directPost) {
        await this.adminInboxService.create(
          {
            companyId,
            projectId: input.projectId,
            type: AdminInboxType.STAFF_CHARGE_SUBMIT,
            title: `${category.name}待财务确认`,
            content: `${project.name} ${payer.subjectNo} ${payer.name} ${category.name} ¥${formatYuanInt(received)}，单号 ${orderNo}（登记人 ${payeeName}）`,
            linkPath: `/payment-confirm?orderNo=${encodeURIComponent(orderNo)}`,
            bizRef: `receipt:${orderId}`,
            audience: { roleCodes: FINANCE_CONFIRM_AUDIENCE_ROLES },
          },
          manager,
        );
      }

      return {
        orderNo,
        receivableAmount: input.amount,
        discountAmount,
        depositDeduct: 0,
        receivedAmount: received,
        items: [
          {
            feeItemCode: FeeItemCode.OTHER_FEE,
            amount: input.amount,
            calcBasis: feeStandard,
            parameterSnapshot: {},
          },
        ],
        remark: RECEIPT_FIXED_REMARK,
        paidAt: now,
        payeeName,
        status: directPost ? ReceiptStatus.EFFECTIVE : ReceiptStatus.PENDING,
        payerSnapshot: JSON.parse((receipt as ReceiptOrderEntity).payerSnapshot || '{}'),
        billingInfo: { feeStandard },
      };
    });
  }

  private async resolveOtherPayer(
    manager: EntityManager,
    companyId: number,
    input: {
      projectId: number;
      roomNo?: string;
      customerId?: number;
      propertyType?: string;
      payerKind?: string;
      payerName?: string;
      payerPhone?: string;
      linkedCustomerId?: number;
      parkingSpaceId?: number;
      parkingCode?: string;
      chargingPileId?: number;
      subjectNo?: string;
    },
  ) {
    const kind = parsePayerKind(
      input.payerKind ||
        (input.parkingSpaceId || input.parkingCode || input.chargingPileId
          ? PayerKind.PARKING
          : input.payerName && !input.roomNo
            ? PayerKind.EXTERNAL
            : PayerKind.HOUSING),
    );
    if (kind === PayerKind.HOUSING) {
      if (!input.roomNo?.trim()) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '住房缴费请填写房号');
      }
      const resolved = await this.customerService.getByRoomNo(companyId, input.projectId, input.roomNo, {
        customerId: input.customerId,
        propertyType: input.propertyType,
      });
      const customer = await manager.findOne(CustomerEntity, { where: { id: resolved.id, companyId } });
      if (!customer || customer.deletedAt) throw new BusinessException(ErrorCodes.ROOM_NO_NOT_FOUND);
      return {
        kind,
        name: customer.name,
        phone: undefined as string | undefined,
        subjectNo: customer.roomNo,
        subjectLabel: '房　　号',
        customerId: customer.id,
        profileId: null as number | null,
        parkingSpaceId: null as number | null,
        houseStatus: customer.houseStatus,
        houseStatusLabel: HOUSE_STATUS_LABELS[customer.houseStatus as keyof typeof HOUSE_STATUS_LABELS] ?? '',
      };
    }

    let parking: ParkingSpaceEntity | null = null;
    let pile: ChargingPileEntity | null = null;
    if (kind === PayerKind.PARKING) {
      if (input.chargingPileId) {
        pile = await manager.findOne(ChargingPileEntity, {
          where: { id: input.chargingPileId, companyId, projectId: input.projectId },
        });
        if (!pile || pile.deletedAt) {
          throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '充电桩档案不存在');
        }
      }
      if (input.parkingSpaceId) {
        parking = await manager.findOne(ParkingSpaceEntity, {
          where: { id: input.parkingSpaceId, companyId, projectId: input.projectId },
        });
      } else if (!pile) {
        const code = String(input.parkingCode || input.roomNo || input.subjectNo || '').trim();
        if (!code) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请选择或填写车库/车位/充电桩编号');
        parking = await manager.findOne(ParkingSpaceEntity, {
          where: { companyId, projectId: input.projectId, code },
        });
        if (!parking || parking.deletedAt) {
          parking = null;
          pile = await manager.findOne(ChargingPileEntity, {
            where: { companyId, projectId: input.projectId, code },
          });
        }
      }
      if ((!parking || parking.deletedAt) && pile?.parkingSpaceId) {
        parking = await manager.findOne(ParkingSpaceEntity, {
          where: { id: pile.parkingSpaceId, companyId, projectId: input.projectId },
        });
      }
      if (parking?.deletedAt) parking = null;
      if (pile?.deletedAt) pile = null;
      if (!parking && !pile) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '车库/车位/充电桩档案不存在');
      }
    }

    const name = String(input.payerName || parking?.userName || '').trim();
    if (!name) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请填写客户名称');
    }
    const phone = String(input.payerPhone || parking?.userPhone || '').trim() || undefined;
    const linkedId = input.linkedCustomerId || parking?.linkedCustomerId || undefined;
    let linked: CustomerEntity | null = null;
    if (linkedId) {
      linked = await manager.findOne(CustomerEntity, { where: { id: linkedId, companyId, projectId: input.projectId } });
      if (!linked || linked.deletedAt) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '关联的业主/租户不存在');
      }
    }
    const profile = await this.upsertPayerProfile(manager, companyId, input.projectId, {
      name,
      phone,
      linkedCustomerId: linked?.id ?? null,
    });
    const subjectNo =
      kind === PayerKind.PARKING
        ? pile?.code || parking!.code
        : String(input.subjectNo || input.roomNo || '场地').trim() || '场地';
    const subjectLabel =
      kind === PayerKind.PARKING
        ? pile
          ? '充电桩'
          : parking!.kind === ParkingKind.SPACE
            ? '车 位 号'
            : '车库编号'
        : '场地/编号';
    return {
      kind,
      name,
      phone,
      subjectNo,
      subjectLabel,
      customerId: linked?.id ?? null,
      profileId: profile.id,
      parkingSpaceId: parking?.id ?? null,
      houseStatus: undefined as string | undefined,
      houseStatusLabel: '',
    };
  }

  private async upsertPayerProfile(
    manager: EntityManager,
    companyId: number,
    projectId: number,
    input: { name: string; phone?: string; linkedCustomerId?: number | null },
  ) {
    const candidates = await manager.find(PayerProfileEntity, {
      where: { companyId, projectId, name: input.name },
    });
    const existing = candidates.find(
      (p) => !p.deletedAt && String(p.phone ?? '') === String(input.phone ?? ''),
    );
    if (existing) {
      if (input.linkedCustomerId && existing.linkedCustomerId !== input.linkedCustomerId) {
        existing.linkedCustomerId = input.linkedCustomerId;
        await manager.save(existing);
      }
      return existing;
    }
    return manager.save(
      manager.create(PayerProfileEntity, {
        companyId,
        projectId,
        name: input.name,
        phone: input.phone ?? null,
        linkedCustomerId: input.linkedCustomerId ?? null,
      }),
    );
  }

  /* ============ 6.5 收款单查询 ============ */
  async listReceipts(
    companyId: number,
    query: {
      startTime?: string;
      endTime?: string;
      chargeType?: ChargeType;
      feeCategoryCode?: string;
      roomNo?: string;
      projectId?: number;
      page?: number;
      pageSize?: number;
    },
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const qb = this.receiptRepo
      .createQueryBuilder('r')
      .where('r.companyId = :companyId', { companyId })
      .orderBy('r.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    if (query.startTime) qb.andWhere('r.createdAt >= :startTime', { startTime: query.startTime });
    if (query.endTime) {
      const end = query.endTime.length <= 10 ? `${query.endTime}T23:59:59.999Z` : query.endTime;
      qb.andWhere('r.createdAt <= :endTime', { endTime: end });
    }
    if (query.chargeType) qb.andWhere('r.chargeType = :chargeType', { chargeType: query.chargeType });
    this.tenantService.applyProjectScope(qb, 'r.projectId', query.projectId);
    if (query.roomNo) qb.andWhere("JSON_EXTRACT(r.snapshotJson, '$.roomNo') = :roomNo", { roomNo: query.roomNo });
    if (query.feeCategoryCode) {
      const category = await this.categoryRepo.findOne({ where: { companyId, code: query.feeCategoryCode } });
      if (!category) {
        return { list: [], total: 0, page, pageSize };
      }
      qb.andWhere('r.feeCategoryRef = :feeCategoryRef', { feeCategoryRef: category.id });
    }
    const [list, total] = await qb.getManyAndCount();
    const customers = await this.customerRepo.find({ where: { companyId } });
    const customerMap = new Map(customers.map((c) => [c.id, c]));
    const projects = await this.projectRepo.find({ where: { companyId } });
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const orderIds = list.map((r) => r.id);
    const payments = orderIds.length
      ? await this.paymentRepo.find({ where: { companyId, receiptOrderId: In(orderIds) }, order: { id: 'DESC' } })
      : [];
    const paymentPaidAt = new Map<number, string>();
    for (const p of payments) {
      if (!paymentPaidAt.has(p.receiptOrderId) && p.paidAt) paymentPaidAt.set(p.receiptOrderId, p.paidAt);
    }
    return {
      list: list.map((r) => {
        const snapshot = JSON.parse(r.snapshotJson || '{}');
        return {
          id: r.id,
          orderNo: r.orderNo,
          projectName: snapshot.projectName ?? projectMap.get(r.projectId)?.name ?? '',
          customerName: snapshot.customerName ?? (r.customerId ? customerMap.get(r.customerId)?.name : '') ?? '',
          roomNo: snapshot.roomNo ?? (r.customerId ? customerMap.get(r.customerId)?.roomNo : '') ?? '',
          houseStatus: snapshot.houseStatus ?? (r.customerId ? customerMap.get(r.customerId)?.houseStatus : undefined),
          chargeType: r.chargeType,
          feeCategoryCode: snapshot.feeCategoryCode,
          feeCategoryName: snapshot.feeCategoryName,
          receivableAmount: r.receivableAmount,
          discountAmount: r.discountAmount,
          depositDeduct: r.depositDeduct,
          receivedAmount: r.receivedAmount,
          status: r.status,
          payeeName: r.payeeName,
          paidAt: this.receiptPaidAt(r, paymentPaidAt.get(r.id)),
        };
      }),
      total,
      page,
      pageSize,
    };
  }

  /** 其他缴费 Excel 批量导入（按当前费用类别逐笔落单） */
  async importOtherCharges(input: {
    projectId: number;
    feeCategoryCode: string;
    rows: Record<string, unknown>[];
  }) {
    const companyId = this.tenantService.requireCompanyId();
    this.tenantService.assertProjectAccess(input.projectId);
    const methods = await this.methodRepo.find({ where: { companyId, enabled: true } });
    const methodByCode = new Map(methods.map((m) => [m.code.toUpperCase(), m.code]));
    const methodByName = new Map(methods.map((m) => [m.name, m.code]));

    const failed: { row: number; roomNo?: string; reason: string }[] = [];
    let successCount = 0;
    const rows = input.rows ?? [];

    const get = (row: Record<string, unknown>, ...keys: string[]) => {
      for (const k of keys) {
        if (row[k] != null && String(row[k]).trim() !== '') return row[k];
      }
      const lower = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v]));
      for (const k of keys) {
        const hit = lower[k.toLowerCase()];
        if (hit != null && String(hit).trim() !== '') return hit;
      }
      return undefined;
    };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] ?? {};
      const roomNo = String(get(row, '房号', 'roomNo', 'room') ?? '').trim();
      const parkingCode = String(get(row, '车库编号', '车位号', '充电桩', '桩编号', '编号', 'parkingCode') ?? '').trim();
      const payerName = String(get(row, '客户名称', '姓名', '付款方', 'payerName') ?? '').trim();
      const payerPhone = String(get(row, '电话', '手机号', '联系电话', 'payerPhone') ?? '').trim();
      const linkedRoomNo = String(get(row, '关联房号', 'linkedRoomNo') ?? '').trim();
      const payerKindRaw = String(get(row, '付款对象', '付款类型', 'payerKind') ?? '').trim();
      const calcNote = String(get(row, '收费标准', '计费说明', 'calcNote') ?? '').trim();
      const amountRaw = get(row, '费用金额', '金额', 'amount', 'amountYuan');
      const discountRaw = get(row, '优惠金额', '优惠', 'discount', 'discountYuan');
      const methodRaw = String(get(row, '收款方式', 'paymentMethod', 'paymentMethodCode') ?? '现金').trim();
      try {
        const payerKind = payerKindRaw
          ? parsePayerKind(payerKindRaw)
          : parkingCode
            ? PayerKind.PARKING
            : payerName && !roomNo
              ? PayerKind.EXTERNAL
              : PayerKind.HOUSING;
        if (payerKind === PayerKind.HOUSING && !roomNo) throw new Error('住房缴费须填写房号');
        if (payerKind === PayerKind.PARKING && !parkingCode && !roomNo) throw new Error('车库/车位/充电桩缴费须填写编号');
        if (payerKind !== PayerKind.HOUSING && !payerName) throw new Error('客户名称必填');
        const amountYuan = Number(amountRaw);
        if (!Number.isFinite(amountYuan) || amountYuan <= 0) throw new Error('费用金额须大于 0');
        const discountYuan =
          discountRaw == null || String(discountRaw).trim() === '' ? 0 : Number(discountRaw);
        if (!Number.isFinite(discountYuan) || discountYuan < 0) throw new Error('优惠金额须为 ≥0 的数字');
        if (discountYuan > amountYuan) throw new Error('优惠金额不能超过费用金额');
        const paymentMethodCode = methodByCode.get(methodRaw.toUpperCase()) ?? methodByName.get(methodRaw);
        if (!paymentMethodCode) throw new Error(`收款方式无法识别：${methodRaw}`);

        const propertyTypeRaw = String(get(row, '房屋性质', '物业类型', 'propertyType') ?? '').trim();
        let linkedCustomerId: number | undefined;
        if (linkedRoomNo) {
          const linked = await this.customerService.getByRoomNo(companyId, input.projectId, linkedRoomNo, {
            propertyType: propertyTypeRaw || undefined,
          });
          linkedCustomerId = linked.id;
        }

        await this.chargeOther({
          projectId: input.projectId,
          roomNo: roomNo || undefined,
          propertyType: propertyTypeRaw || undefined,
          feeCategoryCode: input.feeCategoryCode,
          amount: yuanToFen(amountYuan),
          discountAmount: discountYuan > 0 ? yuanToFen(discountYuan) : undefined,
          paymentMethodCode,
          payerKind,
          payerName: payerName || undefined,
          payerPhone: payerPhone || undefined,
          linkedCustomerId,
          parkingCode: parkingCode || undefined,
          subjectNo: parkingCode || roomNo || undefined,
          calcNote: calcNote || undefined,
        });
        successCount += 1;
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
          row: i + 2,
          roomNo: roomNo || parkingCode || payerName || undefined,
          reason,
        });
      }
    }

    return {
      total: rows.length,
      successCount,
      failedCount: failed.length,
      failed,
    };
  }

  async receiptDetail(companyId: number, orderNo: string) {
    const receipt = await this.receiptRepo.findOne({ where: { companyId, orderNo } });
    if (!receipt) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收款单不存在');
    this.tenantService.assertProjectAccess(receipt.projectId);
    const items = await this.itemRepo.find({ where: { orderId: receipt.id } });
    const snapshot = JSON.parse(receipt.snapshotJson || '{}');
    const payerSnapshot = JSON.parse(receipt.payerSnapshot || '{}') as Record<string, unknown>;
    const customer = receipt.customerId
      ? await this.customerRepo.findOne({ where: { id: receipt.customerId } })
      : null;
    const houseStatus =
      (payerSnapshot.houseStatus as string | undefined) ??
      snapshot.houseStatus ??
      customer?.houseStatus;
    const houseStatusLabel =
      (payerSnapshot.houseStatusLabel as string | undefined) ||
      (houseStatus
        ? HOUSE_STATUS_LABELS[houseStatus as keyof typeof HOUSE_STATUS_LABELS] ?? ''
        : '');

    const ledger = await this.ledgerRepo.findOne({
      where: { companyId, receiptOrderId: receipt.id },
      order: { id: 'DESC' },
    });
    // 优先台账实缴起止月（历史交房单快照可能误存「计费截止月」）
    const feeStartMonth =
      ledger?.startMonth || (payerSnapshot.feeStartMonth as string | undefined) || undefined;
    const feeEndMonth =
      ledger?.endMonth || (payerSnapshot.feeEndMonth as string | undefined) || undefined;
    const months =
      ledger?.months ||
      Number(payerSnapshot.months) ||
      (feeStartMonth && feeEndMonth
        ? FeeCalculationService.monthDiff(feeStartMonth, feeEndMonth) + 1
        : undefined);
    const propertyItem = items.find((i) => i.feeItemCode === FeeItemCode.PROPERTY_FEE);
    const appliedFromItem = appliedUnitPriceFromCalc(
      propertyItem
        ? { feeItemCode: propertyItem.feeItemCode, amount: propertyItem.amount, calcBasis: propertyItem.calcBasisSnapshot, parameterSnapshot: {} }
        : undefined,
      Number(payerSnapshot.unitPriceFen) || ledger?.unitPriceSnapshot || 0,
    );
    const unitPriceSnapshot =
      appliedFromItem.unitPriceFen || Number(payerSnapshot.unitPriceFen) || ledger?.unitPriceSnapshot || undefined;
    const unitPriceLabel =
      (payerSnapshot.unitPriceLabel as string | undefined) || appliedFromItem.unitPriceLabel;
    const feeStandard =
      (payerSnapshot.feeStandard as string | undefined) ||
      propertyItem?.calcBasisSnapshot ||
      items.map((i) => i.calcBasisSnapshot).filter(Boolean).join('；');
    const houseAreaSnapshot =
      Number(payerSnapshot.houseAreaFen) || ledger?.areaSnapshot || customer?.houseArea || undefined;
    const snapshotStartDate = String(payerSnapshot.feeStartDate ?? '').slice(0, 10);
    const snapshotEndDate = String(payerSnapshot.feeEndDate ?? '').slice(0, 10);
    const derivedRange =
      feeStartMonth && feeEndMonth
        ? FeeCalculationService.ledgerDateRange(
            feeStartMonth,
            feeEndMonth,
            customer?.feeStartDate || snapshotStartDate || `${feeStartMonth}-01`,
            ledger?.startDate,
            ledger?.endDate,
            months,
          )
        : null;
    const billingInfo =
      feeStartMonth && feeEndMonth
        ? {
            feeStartMonth,
            feeEndMonth,
            feeStartDate: FeeCalculationService.isYmd(snapshotStartDate)
              ? snapshotStartDate
              : derivedRange?.startDate,
            feeEndDate: FeeCalculationService.isYmd(snapshotEndDate) ? snapshotEndDate : derivedRange?.endDate,
            months,
            houseAreaSnapshot,
            unitPriceSnapshot,
            unitPriceLabel,
            feeStandard,
          }
        : feeStandard
          ? { feeStandard, unitPriceLabel }
          : null;

    const payment = await this.paymentRepo.findOne({
      where: { companyId, receiptOrderId: receipt.id },
      order: { id: 'DESC' },
    });
    const paidAt = this.receiptPaidAt(receipt, payment?.paidAt);
    const discountType =
      (payerSnapshot.discountType as DiscountType | undefined) ?? receipt.discountType ?? undefined;
    const vacantStartMonth =
      (payerSnapshot.vacantStartMonth as string | undefined) ||
      (discountType === DiscountType.VACANT ? feeStartMonth : undefined);
    const vacantEndMonth =
      (payerSnapshot.vacantEndMonth as string | undefined) ||
      (discountType === DiscountType.VACANT ? feeEndMonth : undefined);
    const paymentMethodCode =
      (payerSnapshot.paymentMethodCode as string | undefined) || payment?.methodCode || undefined;
    let paymentMethodName = payerSnapshot.paymentMethodName as string | undefined;
    if ((!paymentMethodName || paymentMethodName === paymentMethodCode) && paymentMethodCode) {
      paymentMethodName =
        (await this.methodRepo.findOne({ where: { companyId, code: paymentMethodCode } }))?.name ??
        paymentMethodCode;
    }

    return {
      id: receipt.id,
      orderNo: receipt.orderNo,
      projectName: snapshot.projectName ?? payerSnapshot.projectName ?? '',
      customerName: snapshot.customerName ?? payerSnapshot.customerName ?? customer?.name ?? '',
      roomNo: snapshot.roomNo ?? payerSnapshot.roomNo ?? customer?.roomNo ?? '',
      houseStatus,
      chargeType: receipt.chargeType,
      receivableAmount: receipt.receivableAmount,
      discountAmount: receipt.discountAmount,
      depositDeduct: receipt.depositDeduct,
      receivedAmount: receipt.receivedAmount,
      status: receipt.status,
      voidReason: receipt.voidReason ?? null,
      voidRejectReason: receipt.voidRejectReason ?? null,
      voidRequestedAt: receipt.voidRequestedAt ?? null,
      voidApprovedAt: receipt.voidApprovedAt ?? null,
      payeeName: receipt.payeeName,
      paidAt,
      discountType,
      items: items.map((i) => ({
        feeItemCode: i.feeItemCode,
        amount: i.amount,
        calcBasis: i.calcBasisSnapshot,
        parameterSnapshot: i.parameterSnapshot ? JSON.parse(i.parameterSnapshot) : {},
      })),
      remark: receipt.remark,
      billingInfo,
      payerSnapshot: {
        ...payerSnapshot,
        houseStatus,
        houseStatusLabel,
        discountType,
        vacantStartMonth,
        vacantEndMonth,
        paymentMethodCode,
        paymentMethodName,
        paidAt,
      },
    };
  }

  /** 收费员申请作废（交房/续费/其他），待财务确认 */
  async applyVoid(companyId: number, userId: number, orderNo: string, reason: string) {
    const receipt = await this.receiptRepo.findOne({ where: { companyId, orderNo } });
    if (!receipt) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收款单不存在');
    this.tenantService.assertProjectAccess(receipt.projectId);
    if (receipt.status !== ReceiptStatus.EFFECTIVE) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '仅已生效单据可申请作废');
    }
    const why = String(reason ?? '').trim();
    if (why.length < 2) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请填写作废原因');
    }
    receipt.status = ReceiptStatus.VOID_PENDING;
    receipt.voidReason = why;
    receipt.voidRejectReason = undefined;
    receipt.voidRequestedBy = userId;
    receipt.voidRequestedAt = new Date().toISOString();
    receipt.voidApprovedBy = undefined;
    receipt.voidApprovedAt = undefined;
    await this.receiptRepo.save(receipt);

    const payer = this.safePayerSnapshot(receipt.payerSnapshot);
    const chargeLabel = CHARGE_TYPE_LABELS[receipt.chargeType as ChargeType] ?? receipt.chargeType;
    const applicant = await this.dataSource.getRepository(UserEntity).findOne({ where: { id: userId } });
    await this.adminInboxService.create({
      companyId,
      projectId: receipt.projectId,
      type: AdminInboxType.RECEIPT_VOID_APPLY,
      title: '收款单作废待确认',
      content: `${payer.projectName ?? ''} ${payer.roomNo ?? ''} ${payer.customerName ?? ''} ${chargeLabel}单 ${receipt.orderNo} 申请作废：${why}（申请人 ${applicant?.realName ?? userId}）`,
      linkPath: `/charging/receipts?orderNo=${encodeURIComponent(receipt.orderNo)}`,
      bizRef: `receipt:${receipt.id}`,
      audience: { roleCodes: FINANCE_CONFIRM_AUDIENCE_ROLES },
    });

    return { orderNo: receipt.orderNo, status: receipt.status };
  }

  /** 财务确认作废：释放月段台账、回滚押金与交房状态 */
  async confirmVoid(
    companyId: number,
    userId: number,
    orderNo: string,
    approve: boolean,
    rejectReason?: string,
  ) {
    const whyReject = String(rejectReason ?? '').trim();
    if (!approve && whyReject.length < 2) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请填写驳回理由');
    }
    const result = await this.dataSource.transaction(async (manager) => {
      const receipt = await manager.findOne(ReceiptOrderEntity, { where: { companyId, orderNo } });
      if (!receipt) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收款单不存在');
      this.tenantService.assertProjectAccess(receipt.projectId);
      if (receipt.status !== ReceiptStatus.VOID_PENDING) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '单据不在「作废待确认」状态');
      }
      const applicantId = receipt.voidRequestedBy;
      if (!approve) {
        const applyReason = receipt.voidReason;
        receipt.status = ReceiptStatus.EFFECTIVE;
        receipt.voidRejectReason = whyReject;
        receipt.voidReason = undefined;
        receipt.voidRequestedBy = undefined;
        receipt.voidRequestedAt = undefined;
        receipt.voidApprovedBy = userId;
        receipt.voidApprovedAt = new Date().toISOString();
        await manager.save(receipt);
        return {
          orderNo: receipt.orderNo,
          status: receipt.status,
          approved: false as boolean,
          receipt,
          rejectReason: whyReject,
          applyReason,
          applicantId,
        };
      }

      const customer = receipt.customerId
        ? await manager.findOne(CustomerEntity, {
            where: { id: receipt.customerId, companyId },
          })
        : null;
      if ((receipt.chargeType === ChargeType.DELIVERY || receipt.chargeType === ChargeType.PROPERTY) && !customer) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '客户不存在');
      }

      const ledgers = await manager.find(PropertyFeeLedgerEntity, {
        where: { companyId, receiptOrderId: receipt.id },
      });
      for (const l of ledgers) {
        l.status = LedgerStatus.VOID;
        await manager.save(l);
      }

      if (customer) {
        const items = await manager.find(ReceiptOrderItemEntity, { where: { orderId: receipt.id } });
        const depositCollected =
          items.find((i) => i.feeItemCode === FeeItemCode.DEPOSIT_DECORATION)?.amount ?? 0;
        if (depositCollected > 0) {
          customer.depositBalanceFen = Math.max(0, (customer.depositBalanceFen ?? 0) - depositCollected);
        }
        if (receipt.depositDeduct > 0) {
          customer.depositBalanceFen = (customer.depositBalanceFen ?? 0) + receipt.depositDeduct;
        }

        if (receipt.chargeType === ChargeType.DELIVERY) {
          const normalized = normalizeHouseStatus(customer.houseStatus);
          if (normalized === HouseStatus.UNDECORATED) {
            customer.houseStatus = HouseStatus.UNDELIVERED;
          }
        }
        await manager.save(customer);
      }

      const payments = await manager.find(PaymentRecordEntity, {
        where: { companyId, receiptOrderId: receipt.id },
      });
      for (const p of payments) {
        p.status = PaymentStatus.FAILED;
        await manager.save(p);
      }

      receipt.status = ReceiptStatus.VOID;
      receipt.voidApprovedBy = userId;
      receipt.voidApprovedAt = new Date().toISOString();
      receipt.voidRejectReason = undefined;
      await manager.save(receipt);
      return {
        orderNo: receipt.orderNo,
        status: receipt.status,
        approved: true as boolean,
        receipt,
        rejectReason: undefined as string | undefined,
        applyReason: receipt.voidReason,
        applicantId,
      };
    });

    const receipt = result.receipt;
    const payer = this.safePayerSnapshot(receipt.payerSnapshot);
    const chargeLabel = CHARGE_TYPE_LABELS[receipt.chargeType as ChargeType] ?? receipt.chargeType;
    const operator = await this.dataSource.getRepository(UserEntity).findOne({ where: { id: userId } });
    const rejectPart = !result.approved && result.rejectReason ? `，驳回理由：${result.rejectReason}` : '';
    const applicantIds = result.applicantId ? [result.applicantId] : [];
    await this.adminInboxService.create({
      companyId,
      projectId: receipt.projectId,
      type: result.approved ? AdminInboxType.RECEIPT_VOID_APPROVED : AdminInboxType.RECEIPT_VOID_REJECTED,
      title: result.approved ? '收款单作废已通过' : '收款单作废已驳回',
      content: `${payer.projectName ?? ''} ${payer.roomNo ?? ''} ${payer.customerName ?? ''} ${chargeLabel}单 ${receipt.orderNo} ${
        result.approved ? '已确认作废' : '作废申请已驳回，单据恢复生效'
      }${rejectPart}（处理人 ${operator?.realName ?? userId}）`,
      linkPath: `/charging/receipts?orderNo=${encodeURIComponent(receipt.orderNo)}`,
      bizRef: `receipt:${receipt.id}`,
      // 驳回：优先通知申请人；通过：申请人 + 财务均可看到
      audience: applicantIds.length
        ? { userIds: applicantIds, roleCodes: result.approved ? FINANCE_CONFIRM_AUDIENCE_ROLES : undefined }
        : { roleCodes: FINANCE_CONFIRM_AUDIENCE_ROLES },
    });

    return { orderNo: result.orderNo, status: result.status, approved: result.approved };
  }

  private safePayerSnapshot(raw?: string): {
    projectName?: string;
    roomNo?: string;
    customerName?: string;
  } {
    try {
      return JSON.parse(raw || '{}') as { projectName?: string; roomNo?: string; customerName?: string };
    } catch {
      return {};
    }
  }
}