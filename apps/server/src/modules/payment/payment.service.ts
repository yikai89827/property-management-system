import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  AdminInboxType,
  ChannelType,
  ChargeType,
  CHARGE_TYPE_LABELS,
  ErrorCodes,
  FeeItemCode,
  formatYuanInt,
  HouseStatus,
  LedgerStatus,
  NotificationType,
  PaymentStatus,
  ReceiptStatus,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { TenantService } from '../../common/tenant/tenant.service';
import { NotificationService } from '../notification/notification.service';
import { AdminInboxService } from '../admin-inbox/admin-inbox.service';
import { UserEntity } from '../../database/entities/auth-entities';
import { CustomerEntity } from '../../database/entities/org-entities';
import {
  PaymentRecordEntity,
  PropertyFeeLedgerEntity,
  ReceiptOrderEntity,
  ReceiptOrderItemEntity,
} from '../../database/entities/charging-entities';

/**
 * 支付渠道适配器契约（二期扩展点）：
 * 实现新 Provider 并注册到渠道注册表 → 回调接口自动路由 →
 * 验签成功后复用 confirm 核销事务，缴费主流程与数据模型零改动。
 */
export interface PaymentChannelProvider {
  readonly channelType: ChannelType;
  createPayment(orderNo: string, amount: number, returnUrl?: string): Promise<{ payUrl?: string; tradeNo?: string }>;
  handleCallback(rawBody: unknown): Promise<{ orderNo: string; tradeNo: string; success: boolean }>;
  verifyCompletion(orderNo: string): Promise<boolean>;
}

/** 一期离线登记 Provider：管理端当面缴费登记 success；业主端登记 pending */
@Injectable()
export class OfflineRecordProvider implements PaymentChannelProvider {
  readonly channelType = ChannelType.OFFLINE_RECORD;

  async createPayment(): Promise<{ payUrl?: string; tradeNo?: string }> {
    // 离线登记无支付 URL
    return {};
  }

  async handleCallback(): Promise<{ orderNo: string; tradeNo: string; success: boolean }> {
    throw new BusinessException(ErrorCodes.NOT_IMPLEMENTED_PHASE2, '离线登记渠道无异步回调');
  }

  async verifyCompletion(): Promise<boolean> {
    return true;
  }
}

/** 渠道注册表：二期新增 Provider 零改动接入 */
@Injectable()
export class PaymentChannelRegistry {
  private readonly providers = new Map<ChannelType, PaymentChannelProvider>();

  constructor(private readonly offlineProvider: OfflineRecordProvider) {
    this.register(this.offlineProvider);
    // 预留渠道注册点（二期）：wechat_pay / alipay
  }

  register(provider: PaymentChannelProvider): void {
    this.providers.set(provider.channelType, provider);
  }

  get(channelType: ChannelType): PaymentChannelProvider | undefined {
    return this.providers.get(channelType);
  }
}

@Injectable()
export class PaymentService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly registry: PaymentChannelRegistry,
    @InjectRepository(ReceiptOrderEntity) private readonly receiptRepo: Repository<ReceiptOrderEntity>,
    @InjectRepository(PaymentRecordEntity) private readonly paymentRepo: Repository<PaymentRecordEntity>,
    @InjectRepository(PropertyFeeLedgerEntity) private readonly ledgerRepo: Repository<PropertyFeeLedgerEntity>,
    private readonly tenantService: TenantService,
    private readonly notificationService: NotificationService,
    private readonly adminInboxService: AdminInboxService,
  ) {}

  /** 收款记录列表（支持状态 / 项目 / 房号 / 单号 / 业主 / 方式 / 时间筛选） */
  async listRecords(
    companyId: number,
    query: {
      status?: PaymentStatus | string;
      projectId?: number;
      roomNo?: string;
      orderNo?: string;
      customerName?: string;
      methodCode?: string;
      startTime?: string;
      endTime?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const orderNo = query.orderNo?.trim() ?? '';
    // 有单号时不按项目收窄，避免通知跳转因顶部项目不一致而查空
    const narrowByProject = !!query.projectId && !orderNo;
    const qb = this.paymentRepo
      .createQueryBuilder('p')
      .innerJoin(ReceiptOrderEntity, 'r', 'r.id = p.receiptOrderId')
      .where('p.companyId = :companyId', { companyId })
      .orderBy('p.paidAt', 'DESC')
      .addOrderBy('p.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    if (query.status) qb.andWhere('p.status = :status', { status: query.status });
    this.tenantService.applyProjectScope(qb, 'r.projectId', narrowByProject ? query.projectId : undefined);
    if (orderNo) {
      // 完整单号走等值；短关键词仍模糊
      if (/^PM\S+$/i.test(orderNo) && orderNo.length >= 12) {
        qb.andWhere('r.orderNo = :orderNoExact', { orderNoExact: orderNo });
      } else {
        qb.andWhere('r.orderNo LIKE :orderNo', { orderNo: `%${orderNo}%` });
      }
    }
    if (query.methodCode) qb.andWhere('p.methodCode = :methodCode', { methodCode: query.methodCode });
    if (query.startTime) qb.andWhere('p.paidAt >= :startTime', { startTime: query.startTime });
    if (query.endTime) {
      const end = query.endTime.length <= 10 ? `${query.endTime} 23:59:59` : query.endTime;
      qb.andWhere('p.paidAt <= :endTime', { endTime: end });
    }
    if (query.roomNo?.trim()) {
      qb.andWhere(
        `(json_extract(r.snapshot_json, '$.roomNo') LIKE :roomNo OR json_extract(r.payer_snapshot, '$.roomNo') LIKE :roomNo)`,
        { roomNo: `%${query.roomNo.trim()}%` },
      );
    }
    if (query.customerName?.trim()) {
      qb.andWhere(
        `(json_extract(r.snapshot_json, '$.customerName') LIKE :customerName OR json_extract(r.payer_snapshot, '$.customerName') LIKE :customerName)`,
        { customerName: `%${query.customerName.trim()}%` },
      );
    }

    const [records, total] = await qb.getManyAndCount();
    const orderIds = records.map((r) => r.receiptOrderId);
    const orders =
      orderIds.length > 0 ? await this.receiptRepo.find({ where: { id: In(orderIds) } }) : [];
    const orderMap = new Map(orders.map((o) => [o.id, o]));
    return {
      list: records.map((p) => {
        const order = orderMap.get(p.receiptOrderId);
        const snapshot = order ? JSON.parse(order.snapshotJson || '{}') : {};
        const payer = order ? JSON.parse(order.payerSnapshot || '{}') : {};
        return {
          id: p.id,
          receiptOrderId: p.receiptOrderId,
          projectId: order?.projectId,
          projectName: snapshot.projectName ?? payer.projectName ?? '',
          orderNo: order?.orderNo,
          amount: p.amount,
          methodCode: p.methodCode,
          channelType: p.channelType,
          channelTradeNo: p.channelTradeNo,
          declaredOrderTail: payer.declaredOrderTail ?? null,
          declaredTradeNo: payer.declaredTradeNo ?? null,
          status: p.status,
          rejectReason: p.rejectReason ?? null,
          paidAt: p.paidAt ?? order?.paidAt,
          payeeName: order?.payeeName ?? payer.payee ?? '',
          receiptStatus: order?.status,
          customerName: payer.customerName ?? snapshot.customerName ?? '',
          roomNo: payer.roomNo ?? snapshot.roomNo ?? '',
        };
      }),
      total,
      page,
      pageSize,
    };
  }

  /** 确认到账（单事务）：收款单 pending→effective、预占月段转 effective 完成核销、生成电子收据、触发通知 */
  async confirm(recordId: number): Promise<{ orderNo: string }> {
    const companyId = this.tenantService.requireCompanyId();
    const userId = this.tenantService.requireUserId();
    return this.dataSource.transaction(async (manager) => {
      const record = await manager.findOne(PaymentRecordEntity, { where: { id: recordId, companyId } });
      if (!record) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收款记录不存在');
      if (record.status !== PaymentStatus.PENDING) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该记录不是待确认状态');
      }
      const order = await manager.findOne(ReceiptOrderEntity, {
        where: { id: record.receiptOrderId, companyId, status: ReceiptStatus.PENDING },
      });
      if (!order) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收款单不是待确认状态');
      this.tenantService.assertProjectAccess(order.projectId);

      const now = new Date().toISOString();
      record.status = PaymentStatus.SUCCESS;
      record.operatorId = userId;
      record.paidAt = now;
      await manager.save(record);

      order.status = ReceiptStatus.EFFECTIVE;
      order.paidAt = order.paidAt || now;
      await manager.save(order);

      // 预占月段转 effective 完成核销
      await manager
        .createQueryBuilder()
        .update(PropertyFeeLedgerEntity)
        .set({ status: LedgerStatus.EFFECTIVE })
        .where('receiptOrderId = :orderId AND status = :pending', { orderId: order.id, pending: LedgerStatus.PENDING })
        .execute();

      // 延迟副作用：交房状态、押金收取/抵扣（登记时非管理员/财务走待确认）
      const customer = order.customerId
        ? await manager.findOne(CustomerEntity, {
            where: { id: order.customerId, companyId },
          })
        : null;
      if (customer) {
        const items = await manager.find(ReceiptOrderItemEntity, { where: { orderId: order.id } });
        const depositCollected =
          items.find((i) => i.feeItemCode === FeeItemCode.DEPOSIT_DECORATION)?.amount ?? 0;
        if (order.chargeType === ChargeType.DELIVERY) {
          customer.deliveryDate = now;
          customer.houseStatus = HouseStatus.UNDECORATED;
        }
        if (depositCollected > 0) {
          customer.depositBalanceFen = (customer.depositBalanceFen ?? 0) + depositCollected;
        }
        if ((order.depositDeduct ?? 0) > 0) {
          customer.depositBalanceFen = Math.max(
            0,
            (customer.depositBalanceFen ?? 0) - order.depositDeduct,
          );
        }
        await manager.save(customer);
      }

      // 电子收据即收款单本体（同编号同金额），触发缴费结果通知
      if (order.customerId) {
        await this.notificationService.push(
          manager,
          companyId,
          order.customerId,
          NotificationType.PAYMENT_RESULT,
          '缴费确认到账',
          `您的缴费单 ${order.orderNo}（${formatYuanInt(order.receivedAmount)} 元）已确认到账，电子收据可查。`,
          order.orderNo,
        );
      }
      return { orderNo: order.orderNo };
    });
  }

  /** 批量确认到账：逐笔走单笔确认事务，部分失败不影响已成功单据 */
  async confirmBatch(ids: number[]): Promise<{
    successCount: number;
    failedCount: number;
    success: { id: number; orderNo: string }[];
    failed: { id: number; reason: string }[];
  }> {
    const unique = [...new Set((ids ?? []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
    if (!unique.length) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请选择待确认的收款记录');
    }
    if (unique.length > 500) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '单次最多确认 500 笔');
    }
    const success: { id: number; orderNo: string }[] = [];
    const failed: { id: number; reason: string }[] = [];
    for (const id of unique) {
      try {
        const result = await this.confirm(id);
        success.push({ id, orderNo: result.orderNo });
      } catch (e) {
        let reason = '确认失败';
        if (e instanceof BusinessException) {
          const body = e.getResponse();
          reason =
            typeof body === 'string'
              ? body
              : String((body as { message?: string }).message || e.message || reason);
        } else if (e instanceof Error && e.message) {
          reason = e.message;
        }
        failed.push({ id, reason });
      }
    }
    return { successCount: success.length, failedCount: failed.length, success, failed };
  }

  /** 驳回（单事务）：单据转 void 冲销、月段释放、通知业主；管理端登记则站内信通知提交人 */
  async reject(recordId: number, reason: string): Promise<void> {
    const why = String(reason ?? '').trim();
    if (why.length < 2) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请填写驳回理由');
    }
    const companyId = this.tenantService.requireCompanyId();
    const userId = this.tenantService.requireUserId();
    const result = await this.dataSource.transaction(async (manager) => {
      const record = await manager.findOne(PaymentRecordEntity, { where: { id: recordId, companyId } });
      if (!record) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收款记录不存在');
      const order = await manager.findOne(ReceiptOrderEntity, { where: { id: record.receiptOrderId, companyId } });
      if (!order) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '收款单不存在');
      this.tenantService.assertProjectAccess(order.projectId);
      if (order.status !== ReceiptStatus.PENDING) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '仅待确认单据可驳回');
      }

      record.status = PaymentStatus.FAILED;
      record.operatorId = userId;
      record.rejectReason = why;
      await manager.save(record);

      order.status = ReceiptStatus.VOID;
      await manager.save(order);

      // 月段释放（pending → void）
      await manager
        .createQueryBuilder()
        .update(PropertyFeeLedgerEntity)
        .set({ status: LedgerStatus.VOID })
        .where('receiptOrderId = :orderId AND status = :pending', { orderId: order.id, pending: LedgerStatus.PENDING })
        .execute();

      if (order.customerId) {
        await this.notificationService.push(
          manager,
          companyId,
          order.customerId,
          NotificationType.PAYMENT_RESULT,
          '缴费登记被驳回',
          `您的缴费登记 ${order.orderNo} 未通过确认：${why}，月段已释放，可重新发起缴费。`,
          order.orderNo,
        );
      }

      return {
        order,
        submitterId: order.submittedBy,
      };
    });

    // 管理端收费登记被驳回：站内信通知提交人（登记人）
    if (result.submitterId) {
      const operator = await this.dataSource.getRepository(UserEntity).findOne({ where: { id: userId } });
      let payer: { projectName?: string; roomNo?: string; customerName?: string } = {};
      try {
        payer = JSON.parse(result.order.payerSnapshot || '{}');
      } catch {
        payer = {};
      }
      const chargeLabel =
        CHARGE_TYPE_LABELS[result.order.chargeType as ChargeType] ?? result.order.chargeType;
      await this.adminInboxService.create({
        companyId,
        projectId: result.order.projectId,
        type: AdminInboxType.STAFF_CHARGE_REJECTED,
        title: '收费登记已被驳回',
        content: `${payer.projectName ?? ''} ${payer.roomNo ?? ''} ${payer.customerName ?? ''} ${chargeLabel}单 ${result.order.orderNo} 未通过确认：${why}（处理人 ${operator?.realName ?? userId}）`,
        linkPath: `/charging/receipts?orderNo=${encodeURIComponent(result.order.orderNo)}`,
        bizRef: `receipt:${result.order.id}`,
        audience: { userIds: [result.submitterId] },
      });
    }
  }

  /** 支付渠道回调（一期统一返回"渠道未启用"占位；二期注册 Provider 后自动路由） */
  async handleCallback(channelType: string, rawBody: unknown) {
    const provider = this.registry.get(channelType as ChannelType);
    if (!provider) {
      throw new BusinessException(ErrorCodes.NOT_IMPLEMENTED_PHASE2, '渠道未启用');
    }
    return provider.handleCallback(rawBody);
  }
}