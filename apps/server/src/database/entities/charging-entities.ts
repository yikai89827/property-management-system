import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { ChargeType, CommonStatus, DiscountType, FeeItemCode, FeeParameterCode, LedgerStatus, PaymentStatus, ReceiptStatus } from '@pms/shared';

/** 收款单（单据编号全局唯一，快照固化计算依据） */
@Entity('receipt_order')
@Index(['orderNo'], { unique: true })
@Index(['companyId', 'projectId', 'createdAt'])
@Index(['companyId', 'customerId'])
export class ReceiptOrderEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'project_id' })
  projectId!: number;

  /** 住房客户；简档/外部付款方可为空 */
  @Column({ name: 'customer_id', type: 'integer', nullable: true })
  customerId?: number | null;

  @Column({ name: 'order_no' })
  orderNo!: string;

  @Column({ name: 'charge_type', type: 'text'})
  chargeType!: ChargeType;

  /** 开单时刻快照：项目名称/房号/姓名/面积/单价/系数等 */
  @Column({ name: 'snapshot_json', type: 'text'})
  snapshotJson!: string;

  @Column({ name: 'discount_type', nullable: true, type: 'text'})
  discountType?: DiscountType;

  @Column({ name: 'discount_amount', default: 0 })
  discountAmount!: number;

  @Column({ name: 'deposit_deduct', default: 0 })
  depositDeduct!: number;

  @Column({ name: 'receivable_amount', default: 0 })
  receivableAmount!: number;

  @Column({ name: 'received_amount', default: 0 })
  receivedAmount!: number;

  /** spec 5.4.1 规则 1 收款单 20 项字段快照 */
  @Column({ name: 'payer_snapshot', type: 'text'})
  payerSnapshot!: string;

  @Column({ name: 'status', default: ReceiptStatus.EFFECTIVE, type: 'text'})
  status!: ReceiptStatus;

  /** 作废申请原因 */
  @Column({ name: 'void_reason', type: 'text', nullable: true })
  voidReason?: string;

  @Column({ name: 'void_requested_by', type: 'integer', nullable: true })
  voidRequestedBy?: number;

  @Column({ name: 'void_requested_at', type: 'text', nullable: true })
  voidRequestedAt?: string;

  @Column({ name: 'void_approved_by', type: 'integer', nullable: true })
  voidApprovedBy?: number;

  @Column({ name: 'void_approved_at', type: 'text', nullable: true })
  voidApprovedAt?: string;

  /** 作废申请被驳回时的理由 */
  @Column({ name: 'void_reject_reason', type: 'text', nullable: true })
  voidRejectReason?: string;

  @Column({ name: 'fee_category_ref', nullable: true })
  feeCategoryRef?: number;

  @Column({ name: 'payer_profile_id', type: 'integer', nullable: true })
  payerProfileId?: number | null;

  @Column({ name: 'parking_space_id', type: 'integer', nullable: true })
  parkingSpaceId?: number | null;

  /** 收款人 */
  @Column({ name: 'payee_name' })
  payeeName!: string;

  /** 登记提交人（管理端收费员/管理员）；驳回站内信定向用 */
  @Column({ name: 'submitted_by', type: 'integer', nullable: true })
  submittedBy?: number;

  @Column({ name: 'paid_at', nullable: true })
  paidAt?: string;

  /** 固定备注（逐字一致） */
  @Column({ name: 'remark', type: 'text'})
  remark!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

@Entity('receipt_order_item')
@Index(['orderId'])
export class ReceiptOrderItemEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'order_id' })
  orderId!: number;

  @Column({ name: 'fee_item_code', type: 'text'})
  feeItemCode!: FeeItemCode;

  /** 其他缴费的费用类别字典引用 */
  @Column({ name: 'fee_category_ref', nullable: true })
  feeCategoryRef?: number;

  @Column({ name: 'calc_basis_snapshot', type: 'text'})
  calcBasisSnapshot!: string;

  /** 参数快照 JSON */
  @Column({ name: 'parameter_snapshot', type: 'text', nullable: true })
  parameterSnapshot?: string;

  @Column({ name: 'amount' })
  amount!: number;
}

/** 物业费月段台账：已缴费月数/剩余应交费月份/重复缴费拦截的唯一事实来源 */
@Entity('property_fee_ledger')
@Index(['customerId', 'startMonth', 'endMonth'])
@Index(['companyId', 'customerId', 'status'])
export class PropertyFeeLedgerEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'customer_id' })
  customerId!: number;

  /** 期初导入可为 null（无对应收款单）；须显式 integer，否则 number|null 会被 reflect 成 Object */
  @Column({ name: 'receipt_order_id', type: 'integer', nullable: true })
  receiptOrderId?: number | null;

  /** YYYY-MM */
  @Column({ name: 'start_month' })
  startMonth!: string;

  @Column({ name: 'end_month' })
  endMonth!: string;

  /** YYYY-MM-DD；新缴费写入，期初台账可空并由起始日还原 */
  @Column({ name: 'start_date', type: 'text', nullable: true })
  startDate?: string | null;

  @Column({ name: 'end_date', type: 'text', nullable: true })
  endDate?: string | null;

  @Column({ name: 'months' })
  months!: number;

  /** 单价快照（分/㎡/月） */
  @Column({ name: 'unit_price_snapshot' })
  unitPriceSnapshot!: number;

  /** 面积快照（0.01㎡） */
  @Column({ name: 'area_snapshot' })
  areaSnapshot!: number;

  @Column({ name: 'status', default: LedgerStatus.EFFECTIVE, type: 'text'})
  status!: LedgerStatus;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

/** 收款记录/支付流水（幂等键 UNIQUE(order, channel, trade_no)） */
@Entity('payment_record')
@Index(['receiptOrderId', 'channelType', 'channelTradeNo'], { unique: true })
@Index(['companyId', 'status'])
export class PaymentRecordEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'receipt_order_id' })
  receiptOrderId!: number;

  @Column({ name: 'method_code' })
  methodCode!: string;

  @Column({ name: 'channel_type' })
  channelType!: string;

  @Column({ name: 'channel_trade_no', nullable: true })
  channelTradeNo?: string;

  @Column({ name: 'amount' })
  amount!: number;

  @Column({ name: 'status', default: PaymentStatus.SUCCESS, type: 'text'})
  status!: PaymentStatus;

  @Column({ name: 'operator_id', nullable: true })
  operatorId?: number;

  /** 缴费登记被驳回时的理由 */
  @Column({ name: 'reject_reason', type: 'text', nullable: true })
  rejectReason?: string;

  @Column({ name: 'paid_at' })
  paidAt!: string;

  @Column({ name: 'raw_callback', type: 'text', nullable: true })
  rawCallback?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

/** 费用参数（版本化：项目级覆盖公司级） */
@Entity('fee_parameter')
@Index(['companyId', 'projectId', 'itemCode', 'effectiveAt'])
export class FeeParameterEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'project_id', nullable: true })
  projectId?: number;

  @Column({ name: 'item_code', type: 'text'})
  itemCode!: FeeParameterCode;

  /** 参数值（整数分口径存储：金额分/百分位单位） */
  @Column({ name: 'value' })
  value!: number;

  @Column({ name: 'effective_at' })
  effectiveAt!: string;

  @Column({ name: 'operator_id', nullable: true })
  operatorId?: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

/** 费用类别字典（其他缴费筛选项，可扩展零代码变更） */
@Entity('fee_category')
@Index(['companyId', 'code'], { unique: true })
export class FeeCategoryEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'code' })
  code!: string;

  @Column({ name: 'name' })
  name!: string;

  @Column({ name: 'enabled', default: true })
  enabled!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

/** 收款方式字典 */
@Entity('payment_method')
@Index(['companyId', 'code'], { unique: true })
export class PaymentMethodEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'code' })
  code!: string;

  @Column({ name: 'name' })
  name!: string;

  @Column({ name: 'enabled', default: true })
  enabled!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

/** 单据编号日序列发号器（按公司+项目+日期各自递增，项目之间不抢号） */
@Entity('sequence_daily')
@Index(['companyId', 'companyPrefix', 'projectId', 'seqDate'], { unique: true })
export class SequenceDailyEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  /** 项目维度发号；历史无项目行用 0 */
  @Column({ name: 'project_id', default: 0 })
  projectId!: number;

  @Column({ name: 'company_prefix' })
  companyPrefix!: string;

  @Column({ name: 'seq_date' })
  seqDate!: string;

  @Column({ name: 'last_no', default: 0 })
  lastNo!: number;
}

/** 业主端验证失败计数（防爆破锁定 30 分钟） */
@Entity('owner_verify_attempt')
@Index(['roomNo', 'projectId', 'attemptDate'])
export class OwnerVerifyAttemptEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'project_id' })
  projectId!: number;

  @Column({ name: 'room_no' })
  roomNo!: string;

  @Column({ name: 'fail_count', default: 0 })
  failCount!: number;

  @Column({ name: 'locked_until', nullable: true })
  lockedUntil?: string;

  @Column({ name: 'attempt_date' })
  attemptDate!: string;

  @Column({ name: 'status', default: CommonStatus.ACTIVE })
  status!: string;
}
export const chargingEntities = [
  ReceiptOrderEntity,
  ReceiptOrderItemEntity,
  PropertyFeeLedgerEntity,
  PaymentRecordEntity,
  FeeParameterEntity,
  FeeCategoryEntity,
  PaymentMethodEntity,
  SequenceDailyEntity,
  OwnerVerifyAttemptEntity,
];
