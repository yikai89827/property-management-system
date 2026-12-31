import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { CommonStatus, HouseStatus, ParkingLayout, ResidentType } from '@pms/shared';

@Entity('company')
export class CompanyEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'name', unique: true })
  name!: string;

  @Column({ name: 'status', default: CommonStatus.ACTIVE })
  status!: string;

  /** 物业费计费周期：BY_YEAR（默认）/ BY_MONTH */
  @Column({ name: 'billing_period_mode', default: 'BY_YEAR' })
  billingPeriodMode!: string;

  /** 员工登录空闲超时（分钟）：连续无业务请求超过该时长则登录失效，默认 120 */
  @Column({ name: 'session_idle_minutes', type: 'integer', default: 120 })
  sessionIdleMinutes!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;
}

@Entity('project')
@Index(['companyId', 'name'], { unique: true })
export class ProjectEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'name', length: 50 })
  name!: string;

  /** 占地面积（㎡×100 百分位整数） */
  @Column({ name: 'land_area' })
  landArea!: number;

  /** 项目地址/小区位置（多项目场景展示） */
  @Column({ name: 'address', length: 200, nullable: true })
  address?: string;

  /**
   * 物业费面积口径切换日（YYYY-MM-DD，可选）。
   * 有值时：该日之前按合同面积计物业费，含该日及之后按不动产权证面积计；未配置则始终用合同面积。
   */
  @Column({ name: 'area_cutoff_date', type: 'varchar', nullable: true })
  areaCutoffDate?: string | null;

  /** 切换日前住房物业费单价（分/㎡/月）；空则沿用现行单价 */
  @Column({ name: 'property_fee_unit_price_before_cutoff', type: 'integer', nullable: true })
  propertyFeeUnitPriceBeforeCutoff?: number | null;

  /** 切换日前门面一楼物业费单价（分/㎡/月）；空则沿用现行单价 */
  @Column({ name: 'property_fee_unit_price_commercial_before_cutoff', type: 'integer', nullable: true })
  propertyFeeUnitPriceCommercialBeforeCutoff?: number | null;

  /** 切换日前门面二楼物业费单价（分/㎡/月）；空则沿用现行单价 */
  @Column({ name: 'property_fee_unit_price_commercial_l2_before_cutoff', type: 'integer', nullable: true })
  propertyFeeUnitPriceCommercialL2BeforeCutoff?: number | null;

  /** 面积口径节点 JSON：[{ effectiveFrom, areaKind }]，与单价节点相互独立 */
  @Column({ name: 'billing_area_rules', type: 'text', nullable: true })
  billingAreaRules?: string | null;

  /** 物业费单价节点 JSON：[{ effectiveFrom, residential, commercialL1, commercialL2 }]，金额为分 */
  @Column({ name: 'billing_price_rules', type: 'text', nullable: true })
  billingPriceRules?: string | null;

  /** 车库形态：STREET_GARAGE 一楼车库 / UNDERGROUND 地下车位 */
  @Column({ name: 'parking_layout', default: ParkingLayout.STREET_GARAGE })
  parkingLayout!: string;

  @Column({ name: 'status', default: CommonStatus.ACTIVE })
  status!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;
}

/**
 * 自然人身份主体：同一物业公司内以身份证号（盲索引）唯一标识。
 * 同一人可在多个小区/项目下拥有多套房源档案（customer）。
 */
@Entity('person')
@Index(['companyId', 'idCardBlindIndex'], { unique: true })
@Index(['companyId', 'phoneBlindIndex'])
export class PersonEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'name' })
  name!: string;

  @Column({ name: 'phone_encrypted', type: 'text' })
  phoneEncrypted!: string;

  @Column({ name: 'phone_blind_index' })
  phoneBlindIndex!: string;

  /** 可选：历史台账大量缺失身份证时允许为空，改以手机号识别 */
  @Column({ name: 'id_card_encrypted', type: 'text', nullable: true })
  idCardEncrypted?: string;

  @Column({ name: 'id_card_blind_index', nullable: true })
  idCardBlindIndex?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;
}

@Entity('customer')
@Index(['companyId', 'projectId', 'roomNo', 'propertyType'], { unique: true })
@Index(['companyId', 'projectId', 'name'])
@Index(['companyId', 'projectId', 'phoneBlindIndex'])
@Index(['companyId', 'personId'])
@Index(['companyId', 'idCardBlindIndex'])
export class CustomerEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'project_id' })
  projectId!: number;

  /** 关联自然人（身份证唯一身份） */
  @Column({ name: 'person_id', nullable: true })
  personId?: number;

  /** 业主 / 租户 */
  @Column({ name: 'resident_type', default: ResidentType.OWNER })
  residentType!: string;

  /** 住房 / 门面一楼 / 门面二楼，决定物业费与装修管理费口径 */
  @Column({ name: 'property_type', default: 'RESIDENTIAL' })
  propertyType!: string;

  @Column({ name: 'name' })
  name!: string;

  /** AES-256-GCM 密文 */
  @Column({ name: 'phone_encrypted', type: 'text' })
  phoneEncrypted!: string;

  /** HMAC-SHA256 盲索引（自然人主识别） */
  @Column({ name: 'phone_blind_index' })
  phoneBlindIndex!: string;

  @Column({ name: 'room_no' })
  roomNo!: string;

  /** 可选；无身份证时以手机号+姓名识别 */
  @Column({ name: 'id_card_encrypted', type: 'text', nullable: true })
  idCardEncrypted?: string;

  @Column({ name: 'id_card_blind_index', nullable: true })
  idCardBlindIndex?: string;

  /** 合同面积（房屋面积），单位 0.01㎡（百分位整数，杜绝浮点） */
  @Column({ name: 'house_area' })
  houseArea!: number;

  /**
   * 不动产权证面积，单位 0.01㎡；项目配置了面积口径切换日后，切换日及之后物业费用此面积。
   * 为空时回落合同面积。
   */
  @Column({ name: 'immovable_area', nullable: true })
  immovableArea?: number;

  @Column({ name: 'contract_date', nullable: true })
  contractDate?: string;

  /** 物业费起始时间（YYYY-MM-DD） */
  @Column({ name: 'fee_start_date' })
  feeStartDate!: string;

  @Column({ name: 'decorate_date', nullable: true })
  decorateDate?: string;

  @Column({ name: 'delivery_date', nullable: true })
  deliveryDate?: string;

  /**
   * 装修押金余额（分）：交房收取累加、抵扣扣减；期初导入可直接写入剩余未抵扣金额。
   * 与交房缴费押金项形成同一口径，便于一键查询剩余押金。
   */
  @Column({ name: 'deposit_balance_fen', type: 'integer', default: 0 })
  depositBalanceFen!: number;

  @Column({ name: 'house_status', default: HouseStatus.UNDELIVERED })
  houseStatus!: string;

  /** 档案确认时间（确认后核心字段锁定） */
  @Column({ name: 'profile_confirmed_at', nullable: true })
  profileConfirmedAt?: string;

  /** 临时解锁截止时间（ISO）；过期或 PATCH 成功后清空 */
  @Column({ name: 'profile_unlock_until', nullable: true })
  profileUnlockUntil?: string;

  /** 扩展字段 JSON */
  @Column({ name: 'ext', type: 'text', nullable: true })
  ext?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;

  /** 逻辑删除（有缴费记录的客户禁止删除） */
  @Column({ name: 'deleted_at', nullable: true })
  deletedAt?: string;
}

/** 房屋转售/业主更迭历史（缴费台账仍挂原 customer） */
@Entity('ownership_history')
@Index(['companyId', 'customerId', 'transferredAt'])
export class OwnershipHistoryEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'customer_id' })
  customerId!: number;

  @Column({ name: 'from_person_id', nullable: true })
  fromPersonId?: number;

  @Column({ name: 'to_person_id' })
  toPersonId!: number;

  @Column({ name: 'from_name' })
  fromName!: string;

  @Column({ name: 'from_id_card_masked' })
  fromIdCardMasked!: string;

  @Column({ name: 'to_name' })
  toName!: string;

  @Column({ name: 'to_id_card_masked' })
  toIdCardMasked!: string;

  @Column({ name: 'transferred_at' })
  transferredAt!: string;

  @Column({ name: 'operator_id' })
  operatorId!: number;

  @Column({ name: 'remark', nullable: true })
  remark?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

/** 装修报备（空置优惠资格依据） */
@Entity('decorate_filing')
@Index(['companyId', 'customerId', 'status'])
export class DecorateFilingEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'customer_id' })
  customerId!: number;

  @Column({ name: 'start_date' })
  startDate!: string;

  @Column({ name: 'end_date', nullable: true })
  endDate?: string;

  /** pending | active | closed */
  @Column({ name: 'status', default: 'active' })
  status!: string;

  @Column({ name: 'remark', nullable: true })
  remark?: string;

  @Column({ name: 'created_by' })
  createdBy!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;
}

@Entity('vehicle_plate')
@Index(['customerId', 'plateNo'], { unique: true })
export class VehiclePlateEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'customer_id' })
  customerId!: number;

  @Column({ name: 'plate_no' })
  plateNo!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

@Entity('customer_change_log')
@Index(['customerId', 'changedAt'])
export class CustomerChangeLogEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'customer_id' })
  customerId!: number;

  @Column({ name: 'operator_id' })
  operatorId!: number;

  @Column({ name: 'field_name' })
  fieldName!: string;

  /** 身份证等敏感字段变更脱敏后存留；电话按完整号码记录 */
  @Column({ name: 'old_value', nullable: true })
  oldValue?: string;

  @Column({ name: 'new_value', nullable: true })
  newValue?: string;

  @Column({ name: 'changed_at' })
  changedAt!: string;
}
export const orgEntities = [
  CompanyEntity,
  ProjectEntity,
  PersonEntity,
  CustomerEntity,
  VehiclePlateEntity,
  CustomerChangeLogEntity,
  OwnershipHistoryEntity,
  DecorateFilingEntity,
];
