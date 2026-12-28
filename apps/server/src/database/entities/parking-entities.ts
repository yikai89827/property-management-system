import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { ChargingPileBilling, ChargingPileStatus, ParkingKind, ParkingStatus } from '@pms/shared';

/** 简档付款方：名称必填，电话可选，可关联业主/租户 */
@Entity('payer_profile')
@Index(['companyId', 'projectId', 'name'])
@Index(['companyId', 'projectId', 'linkedCustomerId'])
export class PayerProfileEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'project_id' })
  projectId!: number;

  @Column({ name: 'name' })
  name!: string;

  @Column({ name: 'phone', type: 'varchar', nullable: true })
  phone?: string | null;

  /** 可选关联住房客户（业主/租户） */
  @Column({ name: 'linked_customer_id', type: 'integer', nullable: true })
  linkedCustomerId?: number | null;

  @Column({ name: 'remark', type: 'text', nullable: true })
  remark?: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;

  @Column({ name: 'deleted_at', type: 'text', nullable: true })
  deletedAt?: string | null;
}

/** 车库 / 车位档案 */
@Entity('parking_space')
@Index(['companyId', 'projectId', 'code'], { unique: true })
@Index(['companyId', 'projectId', 'status'])
export class ParkingSpaceEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'project_id' })
  projectId!: number;

  /** 车库编号或车位号 */
  @Column({ name: 'code' })
  code!: string;

  @Column({ name: 'kind', default: ParkingKind.GARAGE })
  kind!: string;

  /** 面积 0.01㎡，可空 */
  @Column({ name: 'area_fen', type: 'integer', nullable: true })
  areaFen?: number | null;

  @Column({ name: 'spec', type: 'varchar', nullable: true })
  spec?: string | null;

  @Column({ name: 'status', default: ParkingStatus.VACANT })
  status!: string;

  /** 使用人简档 */
  @Column({ name: 'payer_profile_id', type: 'integer', nullable: true })
  payerProfileId?: number | null;

  @Column({ name: 'user_name', type: 'varchar', nullable: true })
  userName?: string | null;

  @Column({ name: 'user_phone', type: 'varchar', nullable: true })
  userPhone?: string | null;

  /** 可选关联业主/租户 */
  @Column({ name: 'linked_customer_id', type: 'integer', nullable: true })
  linkedCustomerId?: number | null;

  @Column({ name: 'plate_no', type: 'varchar', nullable: true })
  plateNo?: string | null;

  @Column({ name: 'remark', type: 'text', nullable: true })
  remark?: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;

  @Column({ name: 'deleted_at', type: 'text', nullable: true })
  deletedAt?: string | null;
}

/** 充电桩 */
@Entity('charging_pile')
@Index(['companyId', 'projectId', 'code'], { unique: true })
@Index(['companyId', 'parkingSpaceId'])
export class ChargingPileEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'company_id' })
  companyId!: number;

  @Column({ name: 'project_id' })
  projectId!: number;

  @Column({ name: 'code' })
  code!: string;

  @Column({ name: 'parking_space_id', type: 'integer', nullable: true })
  parkingSpaceId?: number | null;

  @Column({ name: 'status', default: ChargingPileStatus.ACTIVE })
  status!: string;

  @Column({ name: 'billing_mode', default: ChargingPileBilling.METER })
  billingMode!: string;

  /** 包月金额（分） */
  @Column({ name: 'monthly_fee_fen', type: 'integer', nullable: true })
  monthlyFeeFen?: number | null;

  /** 电费单价（分/度） */
  @Column({ name: 'unit_price_fen', type: 'integer', nullable: true })
  unitPriceFen?: number | null;

  @Column({ name: 'remark', type: 'text', nullable: true })
  remark?: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;

  @Column({ name: 'deleted_at', type: 'text', nullable: true })
  deletedAt?: string | null;
}

export const parkingEntities = [PayerProfileEntity, ParkingSpaceEntity, ChargingPileEntity];
