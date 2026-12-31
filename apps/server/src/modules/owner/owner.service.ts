import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  AdminInboxType,
  billingAreaBasisFrom,
  ErrorCodes,
  formatYuanInt,
  LedgerStatus,
  PaymentStatus,
  ReceiptStatus,
  ChargeType,
  FeeItemCode,
  RECEIPT_FIXED_REMARK,
  resolveBillingAreaFen,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { JwtService } from '@nestjs/jwt';
import { TenantService } from '../../common/tenant/tenant.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { CustomerEntity, PersonEntity, ProjectEntity, VehiclePlateEntity } from '../../database/entities/org-entities';
import {
  OwnerVerifyAttemptEntity,
  PaymentRecordEntity,
  PropertyFeeLedgerEntity,
  ReceiptOrderEntity,
  ReceiptOrderItemEntity,
  PaymentMethodEntity,
} from '../../database/entities/charging-entities';
import { FeeCalculationService } from '../fee-calculation/fee-calculation.service';
import { SequenceService } from '../charging/sequence.service';
import { AuthService } from '../auth/auth.service';
import { AdminInboxService } from '../admin-inbox/admin-inbox.service';
import { isValidIdCard, isValidPhone } from '../../common/crypto/crypto.service';

const MAX_FAIL_COUNT = 5;
const LOCK_MINUTES = 30;

/** 业主端服务（一期收款登记模式） */
@Injectable()
export class OwnerService {
  private readonly crypto = new CryptoService();

  constructor(
    private readonly dataSource: DataSource,
    private readonly jwtService: JwtService,
    private readonly feeCalculationService: FeeCalculationService,
    private readonly sequenceService: SequenceService,
    private readonly tenantService: TenantService,
    private readonly authService: AuthService,
    private readonly adminInboxService: AdminInboxService,
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    @InjectRepository(PersonEntity) private readonly personRepo: Repository<PersonEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    @InjectRepository(PaymentMethodEntity) private readonly methodRepo: Repository<PaymentMethodEntity>,
    @InjectRepository(OwnerVerifyAttemptEntity) private readonly attemptRepo: Repository<OwnerVerifyAttemptEntity>,
    @InjectRepository(ReceiptOrderEntity) private readonly receiptRepo: Repository<ReceiptOrderEntity>,
    @InjectRepository(PaymentRecordEntity) private readonly paymentRepo: Repository<PaymentRecordEntity>,
    @InjectRepository(VehiclePlateEntity) private readonly plateRepo: Repository<VehiclePlateEntity>,
  ) {}

  /** 公开：扫码落地页展示小区名称（仅返回 id/名称/地址） */
  async projectBrief(projectId: number) {
    const project = await this.projectRepo.findOne({ where: { id: projectId } });
    if (!project || project.status !== 'active') {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在或已停用');
    }
    return {
      id: project.id,
      name: project.name,
      address: project.address ?? '',
    };
  }

  /** 公开：可选小区列表（一人多小区时可改，不必反复扫码） */
  async listProjectBriefs() {
    const projects = await this.projectRepo.find({
      where: { status: 'active' },
      order: { id: 'ASC' },
    });
    return projects.map((p) => ({
      id: p.id,
      name: p.name,
      address: p.address ?? '',
    }));
  }

  /**
   * 业主/租户身份匹配（手机号为主识别，身份证可选）：
   * - 优先：projectId + phone（+ 可选 name/roomNo，一人多房时消歧）
   * - 次选：projectId + idCard（有身份证时）
   * - 兼容：projectId + roomId + name + phoneLast4
   */
  async verify(input: {
    projectId: number;
    phone?: string;
    idCard?: string;
    roomId?: string;
    name?: string;
    phoneLast4?: string;
    customerId?: number;
  }) {
    const project = await this.projectRepo.findOne({ where: { id: input.projectId } });
    if (!project) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '项目不存在');
    const companyId = project.companyId;
    const attemptKey = (
      input.phone?.trim() ||
      input.idCard?.trim().toUpperCase() ||
      input.roomId ||
      'unknown'
    ).slice(0, 64);
    const today = new Date().toISOString().slice(0, 10);
    let attempt = await this.attemptRepo.findOne({
      where: { companyId, projectId: input.projectId, roomNo: attemptKey, attemptDate: today },
    });
    if (attempt?.lockedUntil && new Date(attempt.lockedUntil) > new Date()) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '验证失败次数过多，请 30 分钟后再试');
    }
    if (!attempt) {
      attempt = await this.attemptRepo.save(
        this.attemptRepo.create({
          companyId,
          projectId: input.projectId,
          roomNo: attemptKey,
          failCount: 0,
          attemptDate: today,
        }),
      );
    }

    const fail = async () => {
      attempt!.failCount += 1;
      if (attempt!.failCount >= MAX_FAIL_COUNT) {
        attempt!.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString();
      }
      await this.attemptRepo.save(attempt!);
      throw new BusinessException(ErrorCodes.OWNER_VERIFY_MISMATCH);
    };

    let matched: CustomerEntity | undefined;

    const pickFromUnits = async (units: CustomerEntity[]) => {
      if (input.customerId) {
        matched = units.find((c) => c.id === input.customerId);
        return null;
      }
      // 房号命中则定房；未命中不直接失败（可选字段填错时仍可按手机继续）
      if (input.roomId?.trim()) {
        const room = input.roomId.trim();
        const byRoom = units.find(
          (c) => c.roomNo === room || c.roomNo.replace(/\s/g, '') === room.replace(/\s/g, ''),
        );
        if (byRoom) {
          matched = byRoom;
          return null;
        }
      }
      if (input.name?.trim()) {
        const byName = units.filter((c) => c.name === input.name!.trim());
        if (byName.length === 1) {
          matched = byName[0];
          return null;
        }
        if (byName.length > 1) {
          attempt.failCount = 0;
          await this.attemptRepo.save(attempt);
          return {
            needSelectProperty: true as const,
            properties: byName.map((c) => ({
              customerId: c.id,
              roomNo: c.roomNo,
              residentType: c.residentType,
              houseStatus: c.houseStatus,
              projectId: c.projectId,
              projectName: project.name,
            })),
          };
        }
      }
      if (units.length === 1) {
        matched = units[0];
        return null;
      }
      if (units.length > 1) {
        attempt.failCount = 0;
        await this.attemptRepo.save(attempt);
        return {
          needSelectProperty: true as const,
          properties: units.map((c) => ({
            customerId: c.id,
            roomNo: c.roomNo,
            residentType: c.residentType,
            houseStatus: c.houseStatus,
            projectId: c.projectId,
            projectName: project.name,
          })),
        };
      }
      return null;
    };

    if (input.phone) {
      const phone = input.phone.trim();
      if (!isValidPhone(phone)) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '手机号格式不正确');
      }
      const blind = this.crypto.blindIndex(phone);
      const person = await this.personRepo.findOne({ where: { companyId, phoneBlindIndex: blind } });
      if (!person) await fail();
      let units = (
        await this.customerRepo.find({ where: { companyId, projectId: input.projectId, personId: person!.id } })
      ).filter((c) => !c.deletedAt);
      // 兼容尚未回填 person_id 的档案：按手机盲索引直查
      if (!units.length) {
        units = (
          await this.customerRepo.find({
            where: { companyId, projectId: input.projectId, phoneBlindIndex: blind },
          })
        ).filter((c) => !c.deletedAt);
      }
      const multi = await pickFromUnits(units);
      if (multi) return multi;
    } else if (input.idCard) {
      const idCard = input.idCard.trim().toUpperCase();
      if (!isValidIdCard(idCard)) throw new BusinessException(ErrorCodes.ID_CARD_INVALID);
      const blind = this.crypto.blindIndex(idCard);
      const person = await this.personRepo.findOne({ where: { companyId, idCardBlindIndex: blind } });
      if (!person) await fail();
      const units = (
        await this.customerRepo.find({ where: { companyId, projectId: input.projectId, personId: person!.id } })
      ).filter((c) => !c.deletedAt);
      const multi = await pickFromUnits(units);
      if (multi) return multi;
    } else if (input.roomId && input.name && input.phoneLast4) {
      const customers = await this.customerRepo.find({
        where: { companyId, projectId: input.projectId, roomNo: input.roomId },
      });
      matched = customers.find((c) => {
        if (c.deletedAt || c.name !== input.name) return false;
        const phone = this.crypto.decrypt(c.phoneEncrypted);
        return phone.endsWith(input.phoneLast4!);
      });
    } else {
      throw new BusinessException(
        ErrorCodes.VALIDATION_FAILED,
        '请填写手机号验证，或使用身份证号，或填写房号/姓名/手机后四位',
      );
    }

    if (!matched) await fail();

    attempt.failCount = 0;
    await this.attemptRepo.save(attempt);

    const ttl = Number(process.env.JWT_OWNER_TTL ?? 7200);
    const ownerToken = this.authService.issueOwnerToken(companyId, matched!.id, ttl);

    // 跨项目房源摘要（便于业主端展示多小区资产）
    const allUnits =
      matched!.personId != null
        ? (await this.customerRepo.find({ where: { companyId, personId: matched!.personId } })).filter((c) => !c.deletedAt)
        : [matched!];
    const projectIds = [...new Set(allUnits.map((u) => u.projectId))];
    const projects = projectIds.length ? await this.projectRepo.find({ where: { id: In(projectIds) } }) : [];
    const nameMap = new Map(projects.map((p) => [p.id, p.name]));

    return {
      ownerToken,
      needSelectProperty: false,
      customerBrief: {
        name: matched!.name,
        roomNo: matched!.roomNo,
        houseStatus: matched!.houseStatus,
        residentType: matched!.residentType,
        projectId: matched!.projectId,
        projectName: project.name,
      },
      allProperties: allUnits.map((c) => ({
        customerId: c.id,
        roomNo: c.roomNo,
        residentType: c.residentType,
        houseStatus: c.houseStatus,
        projectId: c.projectId,
        projectName: nameMap.get(c.projectId) ?? '',
      })),
    };
  }

  /** 我的欠费信息（仅令牌绑定 customer_id 本人；口径与管理端 fee-status 一致） */
  async arrears(customerId: number) {
    const companyId = this.tenantService.requireCompanyId();
    const customer = await this.customerRepo.findOne({ where: { id: customerId, companyId } });
    if (!customer) throw new BusinessException(ErrorCodes.UNAUTHORIZED, undefined, 401);
    const project = await this.projectRepo.findOne({ where: { id: customer.projectId, companyId } });
    const ledgers = await this.dataSource.getRepository(PropertyFeeLedgerEntity).find({
      where: { companyId, customerId },
    });
    const ctx = await this.feeCalculationService.resolveParameters(
      companyId,
      customer.projectId,
      customer.propertyType,
    );
    const feeEndMonth = await this.feeCalculationService.resolveAsOfMonth(
      companyId,
      new Date(),
      customer.feeStartDate,
    );
    const feeStartMonth = FeeCalculationService.monthOf(customer.feeStartDate);
    const totalBillableMonths = this.feeCalculationService.totalBillableMonthsAsOf(customer.feeStartDate, feeEndMonth);
    const paidMonths = this.feeCalculationService.paidMonthsUpTo(ledgers, feeEndMonth);
    const remainingMonths = Math.max(0, totalBillableMonths - paidMonths);
    const unpaidStart = this.feeCalculationService.earliestUnpaidMonth(
      customer.feeStartDate,
      ledgers,
      feeEndMonth,
    );
    const areaBasis = billingAreaBasisFrom(customer, project);
    const unpaidStartDate = FeeCalculationService.nextUnpaidStartDate(customer.feeStartDate, ledgers);
    const billableToDate = FeeCalculationService.billableToDate(customer.feeStartDate, feeEndMonth);
    const arrearsAmount =
      remainingMonths > 0
        ? this.feeCalculationService.calcPropertyFeeByDateRange(
            areaBasis,
            unpaidStartDate,
            billableToDate,
            ctx,
          ).amount
        : 0;
    const pendingMonths = ledgers
      .filter((l) => l.status === LedgerStatus.PENDING)
      .reduce((s, l) => s + l.months, 0);

    // 近期缴费登记（含待确认/已驳回），欠费页直接可见
    const recentOrders = await this.receiptRepo.find({
      where: { companyId, customerId },
      order: { createdAt: 'DESC' },
      take: 8,
    });
    const recentReceipts = await this.attachPaymentMeta(companyId, recentOrders, project?.name ?? '');

    return {
      customerId: customer.id,
      customerName: customer.name,
      roomNo: customer.roomNo,
      projectName: project?.name ?? '',
      houseAreaFen: customer.houseArea,
      immovableAreaFen: customer.immovableArea ?? null,
      areaCutoffDate: project?.areaCutoffDate ?? null,
      billingAreaFen: resolveBillingAreaFen(
        areaBasis,
        billableToDate,
      ),
      feeStartMonth,
      feeStartDate: String(customer.feeStartDate).slice(0, 10),
      /** 续费起缴月：最早未缴月（勿与物业费起始月混淆） */
      earliestUnpaidMonth: unpaidStart,
      unpaidStartDate,
      feeEndMonth,
      feeEndDate: billableToDate,
      billableFromDate: String(customer.feeStartDate).slice(0, 10),
      billableToDate,
      totalBillableMonths,
      paidMonths,
      remainingMonths,
      arrearsMonths: remainingMonths,
      arrearsAmount,
      unitPrice: ctx.unitPrice,
      pendingMonths,
      hasPendingCharge: pendingMonths > 0,
      recentReceipts,
      latestRejected: recentReceipts.find((r) => r.status === ReceiptStatus.VOID && r.rejectReason) ?? null,
      paidLedgers: ledgers
        .filter((l) => l.status === LedgerStatus.EFFECTIVE || l.status === LedgerStatus.PENDING)
        .map((l) => {
          const range = FeeCalculationService.ledgerDateRange(
            l.startMonth,
            l.endMonth,
            customer.feeStartDate,
            l.startDate,
            l.endDate,
            l.months,
          );
          return {
            startMonth: l.startMonth,
            endMonth: l.endMonth,
            startDate: range.startDate,
            endDate: range.endDate,
            months: l.months,
            status: l.status,
          };
        }),
    };
  }

  /** 业主缴费提交（月段预占）：单事务内发号 + 收款单 pending + 月段 pending 阻止重复提交 */
  async submitPropertyCharge(
    customerId: number,
    input: {
      months: number;
      startMonth: string;
      declaredPaymentMethodCode?: string;
      declaredOrderTail?: string;
      declaredTradeNo?: string;
    },
  ) {
    const companyId = this.tenantService.requireCompanyId();
    const prefix = process.env.RECEIPT_NO_PREFIX ?? 'PM';
    const seqDate = new Date().toISOString().slice(0, 10);

    if (!Number.isInteger(input.months) || input.months <= 0) {
      throw new BusinessException(ErrorCodes.CHARGE_MONTHS_INVALID);
    }
    const orderTail = String(input.declaredOrderTail ?? '').trim();
    const tradeNo = String(input.declaredTradeNo ?? '').trim();
    if (orderTail && !/^\d{4}$/.test(orderTail)) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '支付订单尾号须为 4 位数字');
    }
    if (!orderTail && !tradeNo) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请至少填写支付订单尾号或流水号');
    }
    const methodCode = input.declaredPaymentMethodCode?.trim() || 'MOBILE_PAY';
    const channelTradeNo = [orderTail ? `尾号${orderTail}` : '', tradeNo ? `流水${tradeNo}` : '']
      .filter(Boolean)
      .join(' / ');

    return this.dataSource.transaction(async (manager) => {
      const customer = await manager.findOne(CustomerEntity, { where: { id: customerId, companyId } });
      if (!customer) throw new BusinessException(ErrorCodes.UNAUTHORIZED, undefined, 401);
      const ledgers = await manager.find(PropertyFeeLedgerEntity, { where: { companyId, customerId } });
      const ctx = await this.feeCalculationService.resolveParameters(
        companyId,
        customer.projectId,
        customer.propertyType,
      );

      const asOfMonth = await this.feeCalculationService.resolveAsOfMonth(
        companyId,
        new Date(),
        customer.feeStartDate,
      );
      const startDate = FeeCalculationService.nextUnpaidStartDate(customer.feeStartDate, ledgers);
      const startMonth = FeeCalculationService.monthOf(startDate);
      const totalBillableMonths = this.feeCalculationService.totalBillableMonthsAsOf(
        customer.feeStartDate,
        asOfMonth,
      );
      const paidMonths = this.feeCalculationService.paidMonths(ledgers);
      const remainingMonths = Math.max(0, totalBillableMonths - paidMonths);
      if (remainingMonths === 0) {
        throw new BusinessException(ErrorCodes.PROPERTY_FEE_PAID_OFF);
      }
      if (input.months > remainingMonths) {
        throw new BusinessException(ErrorCodes.CHARGE_MONTHS_INVALID);
      }
      const endDate = FeeCalculationService.periodEndAfterMonths(startDate, input.months);
      if (FeeCalculationService.hasDateOverlap(startDate, endDate, ledgers, customer.feeStartDate)) {
        const hasPending = ledgers.some((l) => l.status === LedgerStatus.PENDING);
        throw new BusinessException(
          ErrorCodes.DUPLICATE_PAYMENT,
          hasPending
            ? '已有缴费登记待物业确认，请等待确认或驳回后再提交'
            : '该区间已缴纳，请刷新后重试',
        );
      }

      const covered = FeeCalculationService.monthsFromDateRange(startDate, endDate);
      const endMonth = covered.endMonth;
      const project = await manager.findOne(ProjectEntity, { where: { id: customer.projectId } });
      const areaBasis = billingAreaBasisFrom(customer, project);
      const billingAreaFen = resolveBillingAreaFen(areaBasis, endDate);
      const calcItem = this.feeCalculationService.calcPropertyFeeByDateRange(
        areaBasis,
        startDate,
        endDate,
        ctx,
      );
      const receivable = calcItem.amount;
      const orderNo = await this.sequenceService.nextOrderNo(
        manager,
        companyId,
        prefix,
        seqDate,
        customer.projectId,
      );
      const now = new Date().toISOString();

      const receipt = await manager.save(
        manager.create(ReceiptOrderEntity, {
          companyId,
          projectId: customer.projectId,
          customerId,
          orderNo,
          chargeType: ChargeType.PROPERTY,
          snapshotJson: JSON.stringify({
            projectName: project?.name ?? '',
            roomNo: customer.roomNo,
            customerName: customer.name,
            houseAreaFen: customer.houseArea,
            immovableAreaFen: customer.immovableArea ?? null,
            areaCutoffDate: project?.areaCutoffDate ?? null,
            billingAreaFen,
          }),
          receivableAmount: receivable,
          receivedAmount: receivable,
          payerSnapshot: JSON.stringify({
            projectName: project?.name ?? '',
            customerName: customer.name,
            roomNo: customer.roomNo,
            declaredPaymentMethodCode: methodCode,
            declaredOrderTail: orderTail || undefined,
            declaredTradeNo: tradeNo || undefined,
            feeStartMonth: startMonth,
            feeEndMonth: endMonth,
            feeStartDate: startDate,
            feeEndDate: endDate,
            months: input.months,
            houseAreaFen: customer.houseArea,
            immovableAreaFen: customer.immovableArea ?? null,
            areaCutoffDate: project?.areaCutoffDate ?? null,
            billingAreaFen,
          }),
          status: ReceiptStatus.PENDING,
          payeeName: '待物业确认',
          remark: RECEIPT_FIXED_REMARK,
        }),
      );
      const orderId = (receipt as ReceiptOrderEntity).id;

      await manager.save(
        manager.create(ReceiptOrderItemEntity, {
          companyId,
          orderId,
          feeItemCode: FeeItemCode.PROPERTY_FEE,
          calcBasisSnapshot: calcItem.calcBasis,
          amount: receivable,
        }),
      );

      // 月段台账预占（pending，阻止同月段重复提交）
      await manager.save(
        manager.create(PropertyFeeLedgerEntity, {
          companyId,
          customerId,
          receiptOrderId: orderId,
          startMonth,
          endMonth,
          startDate,
          endDate,
          months: input.months,
          unitPriceSnapshot: ctx.unitPrice,
          areaSnapshot: billingAreaFen,
          status: LedgerStatus.PENDING,
        }),
      );

      // 业主申报付款方式与流水号备查（pending）
      await manager.save(
        manager.create(PaymentRecordEntity, {
          companyId,
          receiptOrderId: orderId,
          methodCode,
          channelType: 'offline_record',
          channelTradeNo,
          amount: receivable,
          status: PaymentStatus.PENDING,
          paidAt: now,
        }),
      );

      const amountYuan = formatYuanInt(receivable);
      const refPart = channelTradeNo ? `，${channelTradeNo}` : '';
      // 业主端申报：公司广播；凡有站内信读取权限的账户均可收到
      await this.adminInboxService.create(
        {
          companyId,
          projectId: customer.projectId,
          type: AdminInboxType.OWNER_PAYMENT_SUBMIT,
          title: '业主提交缴费待确认',
          content: `${project?.name ?? '项目'} ${customer.roomNo} ${customer.name} 申报物业费 ${input.months} 个月（${startMonth}~${endMonth}），金额 ¥${amountYuan}${refPart}，单号 ${orderNo}`,
          linkPath: `/payment-confirm?orderNo=${encodeURIComponent(orderNo)}`,
          bizRef: `receipt:${orderId}`,
        },
        manager,
      );

      return { orderNo, amount: receivable, status: ReceiptStatus.PENDING, months: input.months, startMonth, endMonth };
    });
  }

  /** 附带支付驳回理由等展示字段 */
  private async attachPaymentMeta(
    companyId: number,
    orders: ReceiptOrderEntity[],
    fallbackProjectName = '',
  ) {
    if (!orders.length) return [];
    const payments = await this.paymentRepo.find({
      where: { companyId, receiptOrderId: In(orders.map((o) => o.id)) },
      order: { id: 'DESC' },
    });
    const payByOrder = new Map<number, PaymentRecordEntity>();
    for (const p of payments) {
      if (!payByOrder.has(p.receiptOrderId)) payByOrder.set(p.receiptOrderId, p);
    }
    return orders.map((r) => {
      const snapshot = JSON.parse(r.snapshotJson || '{}') as { projectName?: string };
      const pay = payByOrder.get(r.id);
      const rejectReason =
        (pay?.rejectReason || '').trim() ||
        (r.voidReason || '').trim() ||
        null;
      return {
        orderNo: r.orderNo,
        projectName: snapshot.projectName ?? fallbackProjectName,
        chargeType: r.chargeType,
        receivableAmount: r.receivableAmount,
        discountAmount: r.discountAmount,
        depositDeduct: r.depositDeduct,
        receivedAmount: r.receivedAmount,
        paidAt: r.paidAt ?? pay?.paidAt ?? r.createdAt,
        createdAt: r.createdAt,
        status: r.status,
        paymentStatus: pay?.status ?? null,
        rejectReason,
        voidReason: (r.voidReason || '').trim() || null,
      };
    });
  }

  /** 我的电子收据列表（含待确认/已驳回/已生效，全部分页） */
  async receipts(customerId: number, page = 1, pageSize = 20) {
    const companyId = this.tenantService.requireCompanyId();
    const qb = this.receiptRepo
      .createQueryBuilder('r')
      .where('r.companyId = :companyId', { companyId })
      .andWhere('r.customerId = :customerId', { customerId })
      .orderBy('r.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    const [list, total] = await qb.getManyAndCount();
    const customer = await this.customerRepo.findOne({ where: { id: customerId } });
    const project = customer ? await this.projectRepo.findOne({ where: { id: customer.projectId } }) : null;
    return {
      list: await this.attachPaymentMeta(companyId, list, project?.name ?? ''),
      total,
      page,
      pageSize,
    };
  }

  /** 电子收据详情（与收款单同编号同金额；驳回单展示驳回理由） */
  async receiptDetail(customerId: number, orderNo: string) {
    const companyId = this.tenantService.requireCompanyId();
    const receipt = await this.receiptRepo.findOne({ where: { companyId, orderNo, customerId } });
    if (!receipt) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收据不存在');
    const items = await this.dataSource.getRepository(ReceiptOrderItemEntity).find({ where: { orderId: receipt.id } });
    const [brief] = await this.attachPaymentMeta(companyId, [receipt]);
    return {
      ...brief,
      items: items.map((i) => ({ feeItemCode: i.feeItemCode, amount: i.amount, calcBasis: i.calcBasisSnapshot })),
      remark: receipt.remark,
    };
  }

  /** 业主端可用收款方式（申报付款方式字典） */
  async paymentMethods(companyId: number) {
    return this.methodRepo.find({ where: { companyId, enabled: true } });
  }
}