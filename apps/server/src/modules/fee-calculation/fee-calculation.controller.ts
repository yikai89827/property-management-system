import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsString } from 'class-validator';
import {
  billingAreaBasisFrom,
  ErrorCodes,
  HOUSE_STATUS_LABELS,
  LedgerStatus,
  parseVacantDiscountPolicy,
  vacantDiscountPeriodHint,
  PermissionCodes,
  isDualRateBilling,
  resolveBillingAreaFen,
  resolveBillingUnitPriceFen,
  appliedUnitPriceFromCalcBasis,
} from '@pms/shared';
import { ConfigService } from '@nestjs/config';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BusinessException } from '../../common/exceptions/business.exception';
import { PropertyFeeLedgerEntity } from '../../database/entities/charging-entities';
import { ProjectEntity } from '../../database/entities/org-entities';
import { CustomerService } from '../customer/customer.service';
import { FeeCalculationService } from './fee-calculation.service';

class PreviewDto {
  @IsString()
  projectId!: string;

  @IsString()
  roomNo!: string;

  @IsOptional()
  @IsNumber()
  customerId?: number;

  @IsOptional()
  @IsNumber()
  months?: number;

  /** 续费起缴月 YYYY-MM（预缴可自选） */
  @IsOptional()
  @IsString()
  startMonth?: string;

  /** 续费/交房：物业费起始日 YYYY-MM-DD */
  @IsOptional()
  @IsString()
  startDate?: string;

  /** 续费：物业费截止日 YYYY-MM-DD */
  @IsOptional()
  @IsString()
  endDate?: string;

  /** 交房缴费：物业费截止月 YYYY-MM（默认公司计费截止月，可改为次年某月） */
  @IsOptional()
  @IsString()
  feeEndMonth?: string;

  /** 交房缴费：物业费起始日 YYYY-MM-DD，可覆盖档案起始日 */
  @IsOptional()
  @IsString()
  feeStartDate?: string;

  /** 交房缴费：物业费截止日 YYYY-MM-DD */
  @IsOptional()
  @IsString()
  feeEndDate?: string;
}

@ApiTags('fees')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('fees')
export class FeeCalculationController {
  constructor(
    private readonly feeCalculationService: FeeCalculationService,
    private readonly customerService: CustomerService,
    private readonly configService: ConfigService,
    @InjectRepository(PropertyFeeLedgerEntity) private readonly ledgerRepo: Repository<PropertyFeeLedgerEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
  ) {}

  private companyId(): number {
    return TenantContext.getCompanyId()!;
  }

  /** 交房费用预览（无副作用）：四项费用明细 + 合计应交 + 计算依据 + 参数快照 */
  @RequirePermissions(PermissionCodes.CHARGE_DELIVERY_EXECUTE)
  @Post('preview/delivery')
  async previewDelivery(@Body() dto: PreviewDto) {
    const projectId = Number(dto.projectId);
    const customer = await this.customerService.getByRoomNo(this.companyId(), projectId, dto.roomNo, {
      customerId: dto.customerId,
    });
    const ledgers = await this.ledgerRepo.find({ where: { companyId: this.companyId(), customerId: customer.id } });
    const ctx = await this.feeCalculationService.resolveParameters(
      this.companyId(),
      projectId,
      customer.propertyType,
    );
    const defaultEndMonth = await this.feeCalculationService.resolveAsOfMonth(
      this.companyId(),
      new Date(),
      customer.feeStartDate,
    );
    const customStart = FeeCalculationService.isYmd(dto.feeStartDate) || FeeCalculationService.isYmd(dto.startDate);
    const customEnd =
      FeeCalculationService.isYmd(dto.feeEndDate) || !!(dto.feeEndMonth && /^\d{4}-\d{2}$/.test(dto.feeEndMonth));
    let feeStartDate = FeeCalculationService.isYmd(dto.feeStartDate)
      ? dto.feeStartDate.slice(0, 10)
      : FeeCalculationService.isYmd(dto.startDate)
        ? dto.startDate.slice(0, 10)
        : String(customer.feeStartDate).slice(0, 10);
    let feeEndDate = FeeCalculationService.isYmd(dto.feeEndDate)
      ? dto.feeEndDate.slice(0, 10)
      : dto.feeEndMonth && /^\d{4}-\d{2}$/.test(dto.feeEndMonth)
        ? FeeCalculationService.lastDayOfMonth(dto.feeEndMonth)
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
    const project = await this.projectRepo.findOne({ where: { id: projectId, companyId: this.companyId() } });
    const areaBasis = billingAreaBasisFrom(customer, project);
    const feeItems = this.feeCalculationService.calcDeliveryFees(
      areaBasis,
      arrearsMonths,
      ctx,
      feeStartDate,
      { startDate: feeStartDate, endDate: feeEndDate },
    );
    const vacantPolicy = parseVacantDiscountPolicy(this.configService.get<string>('vacantDiscountPolicy'));
    const vacantHint = vacantDiscountPeriodHint({
      policy: vacantPolicy,
      houseStatus: customer.houseStatus,
      decorateDate: customer.decorateDate,
      startMonth: feeStartMonth,
      months: Math.max(1, arrearsMonths || 1),
    });
    const depositDeductAllowed = !!String(customer.decorateDate ?? '').trim();
    return {
      customer: {
        ...this.customerService.toSummary(customer),
        houseStatusLabel: HOUSE_STATUS_LABELS[customer.houseStatus as keyof typeof HOUSE_STATUS_LABELS],
        feeStartDate: customer.feeStartDate,
        decorateDate: customer.decorateDate ?? null,
        vacantEligible: vacantHint.allowed,
        vacantEligibleLabel: vacantHint.eligibleLabel,
        vacantPeriodLabel: vacantHint.periodLabel,
        vacantPolicy,
        depositDeductAllowed,
        depositBalanceFen: customer.depositBalanceFen ?? 0,
      },
      arrearsMonths,
      feeStartMonth,
      feeEndMonth,
      feeStartDate,
      feeEndDate,
      defaultFeeEndMonth: defaultEndMonth,
      defaultFeeEndDate: FeeCalculationService.billableToDate(customer.feeStartDate, defaultEndMonth),
      feeItems,
      totalReceivable: feeItems.reduce((sum, f) => sum + f.amount, 0),
    };
  }

  /** 物业费续费预览（计费信息卡）：起止月/累计计费月数/已缴/剩余/面积/单价/应交金额 */
  @RequirePermissions(PermissionCodes.CHARGE_PROPERTY_EXECUTE)
  @Post('preview/property')
  async previewProperty(@Body() dto: PreviewDto) {
    const projectId = Number(dto.projectId);
    const customer = await this.customerService.getByRoomNo(this.companyId(), projectId, dto.roomNo, {
      customerId: dto.customerId,
    });
    const ledgers = await this.ledgerRepo.find({ where: { companyId: this.companyId(), customerId: customer.id } });
    const ctx = await this.feeCalculationService.resolveParameters(
      this.companyId(),
      projectId,
      customer.propertyType,
    );

    const asOfMonth = await this.feeCalculationService.resolveAsOfMonth(
      this.companyId(),
      new Date(),
      customer.feeStartDate,
    );
    const billingMode = await this.feeCalculationService.getBillingPeriodMode(this.companyId());
    const totalBillableMonths = this.feeCalculationService.totalBillableMonthsAsOf(customer.feeStartDate, asOfMonth);
    const paidMonths = this.feeCalculationService.paidMonths(ledgers);
    const remainingMonths = Math.max(0, totalBillableMonths - paidMonths);
    // 允许预缴：已缴清到截止月时仍可续缴未来月；默认月数取 min(欠费,12) 或预缴 12
    const unpaidStart = this.feeCalculationService.earliestUnpaidMonth(customer.feeStartDate, ledgers, asOfMonth);
    const defaultStartDate = FeeCalculationService.nextUnpaidStartDate(customer.feeStartDate, ledgers);
    const defaultEndDate = FeeCalculationService.billableToDate(customer.feeStartDate, asOfMonth);
    const suggestedMonths = remainingMonths > 0 ? Math.min(remainingMonths, 12) : 12;
    const feeStartDate = FeeCalculationService.isYmd(dto.startDate)
      ? dto.startDate.slice(0, 10)
      : dto.startMonth && /^\d{4}-\d{2}$/.test(dto.startMonth)
        ? FeeCalculationService.defaultChargeStartDate(customer.feeStartDate, dto.startMonth)
        : defaultStartDate;
    const monthsHint = dto.months ?? suggestedMonths;
    const feeEndDate = FeeCalculationService.isYmd(dto.endDate)
      ? dto.endDate.slice(0, 10)
      : remainingMonths > 0 && !dto.months && !dto.endDate
        ? defaultEndDate
        : FeeCalculationService.periodEndAfterMonths(feeStartDate, Math.max(monthsHint, 1));
    if (feeEndDate < feeStartDate) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '物业费截止日期不能早于起始日期');
    }
    const covered = FeeCalculationService.monthsFromDateRange(feeStartDate, feeEndDate);
    const feeStartMonth = covered.startMonth;
    const months = covered.months;
    const feeEndMonth = covered.endMonth;
    const unitPrice = ctx.unitPrice;
    const project = await this.projectRepo.findOne({ where: { id: projectId, companyId: this.companyId() } });
    const areaBasis = billingAreaBasisFrom(customer, project);
    const propertyItem = this.feeCalculationService.calcPropertyFeeForPeriod(
      areaBasis,
      customer.feeStartDate,
      ctx,
      { startDate: feeStartDate, endDate: feeEndDate, startMonth: feeStartMonth, months },
    );
    const arrearsAmount =
      remainingMonths > 0
        ? this.feeCalculationService.calcPropertyFeeByDateRange(
            areaBasis,
            defaultStartDate,
            defaultEndDate,
            ctx,
          ).amount
        : 0;
    const vacantPolicy = parseVacantDiscountPolicy(this.configService.get<string>('vacantDiscountPolicy'));
    const vacantHint = vacantDiscountPeriodHint({
      policy: vacantPolicy,
      houseStatus: customer.houseStatus,
      decorateDate: customer.decorateDate,
      startMonth: feeStartMonth,
      months,
    });
    const depositDeductAllowed = !!String(customer.decorateDate ?? '').trim();

    return {
      customer: {
        ...this.customerService.toSummary(customer),
        houseStatusLabel: HOUSE_STATUS_LABELS[customer.houseStatus as keyof typeof HOUSE_STATUS_LABELS],
        feeStartDate: customer.feeStartDate,
        decorateDate: customer.decorateDate ?? null,
        deliveryDate: customer.deliveryDate ?? null,
        depositBalanceFen: customer.depositBalanceFen ?? 0,
        vacantEligible: vacantHint.allowed,
        vacantEligibleLabel: vacantHint.eligibleLabel,
        vacantPeriodLabel: vacantHint.periodLabel,
        vacantPolicy,
        depositDeductAllowed,
        canPrepaid: remainingMonths === 0,
      },
      billingInfo: {
        feeStartMonth,
        feeEndMonth,
        feeStartDate,
        feeEndDate,
        suggestedStartMonth: unpaidStart,
        suggestedStartDate: defaultStartDate,
        suggestedEndDate: remainingMonths > 0
          ? defaultEndDate
          : FeeCalculationService.periodEndAfterMonths(defaultStartDate, suggestedMonths),
        suggestedMonths,
        billableFromMonth: FeeCalculationService.monthOf(customer.feeStartDate),
        billableToMonth: asOfMonth,
        billableFromDate: String(customer.feeStartDate).slice(0, 10),
        billableToDate: defaultEndDate,
        unpaidStartDate: defaultStartDate,
        unpaidEndDate: remainingMonths > 0 ? defaultEndDate : null,
        billingPeriodMode: billingMode,
        totalBillableMonths,
        paidMonths,
        remainingMonths,
        arrearsMonths: remainingMonths,
        arrearsAmount,
        houseAreaSnapshot: resolveBillingAreaFen(
          areaBasis,
          FeeCalculationService.lastDayOfMonth(feeEndMonth),
        ),
        contractAreaFen: customer.houseArea,
        immovableAreaFen: customer.immovableArea ?? null,
        areaCutoffDate: project?.areaCutoffDate ?? null,
        unitPriceSnapshot: appliedUnitPriceFromCalcBasis(propertyItem.calcBasis, unitPrice).unitPriceFen,
        unitPriceLabel: appliedUnitPriceFromCalcBasis(propertyItem.calcBasis, unitPrice).unitPriceLabel,
        unitPriceBeforeCutoff: isDualRateBilling(areaBasis, customer.propertyType)
          ? resolveBillingUnitPriceFen(areaBasis, '0000-01-01', unitPrice, customer.propertyType)
          : null,
        months,
        receivableAmount: propertyItem.amount,
        calcBasis: propertyItem.calcBasis,
        feeStandard: propertyItem.calcBasis,
        prepaidHint: remainingMonths === 0 ? '当前无欠费，可选择未来月段预缴' : undefined,
      },
    };
  }

  /** 客户欠费状态查询（口径与台账一致） */
  @RequirePermissions(PermissionCodes.CUSTOMER_VIEW)
  @Get('fee-status')
  async feeStatus(@Query('customerId') customerId: string, @Query('asOf') asOf?: string) {
    const customer = await this.customerService.getOrThrow(this.companyId(), Number(customerId));
    const ledgers = await this.ledgerRepo.find({ where: { companyId: this.companyId(), customerId: customer.id } });
    const billingMode = await this.feeCalculationService.getBillingPeriodMode(this.companyId());
    const asOfMonth =
      asOf && /^\d{4}-\d{2}$/.test(asOf)
        ? asOf
        : await this.feeCalculationService.resolveAsOfMonth(
            this.companyId(),
            new Date(),
            customer.feeStartDate,
          );
    const feeStartMonth = FeeCalculationService.monthOf(customer.feeStartDate);
    const totalBillableMonths = this.feeCalculationService.totalBillableMonthsAsOf(customer.feeStartDate, asOfMonth);
    const paidMonths = this.feeCalculationService.paidMonthsUpTo(ledgers, asOfMonth);
    const remainingMonths = Math.max(0, totalBillableMonths - paidMonths);
    const ctx = await this.feeCalculationService.resolveParameters(
      this.companyId(),
      customer.projectId,
      customer.propertyType,
    );
    const unpaidStartDate = FeeCalculationService.nextUnpaidStartDate(customer.feeStartDate, ledgers);
    const unpaidEndDate = remainingMonths > 0
      ? FeeCalculationService.billableToDate(customer.feeStartDate, asOfMonth)
      : null;
    const project = await this.projectRepo.findOne({
      where: { id: customer.projectId, companyId: this.companyId() },
    });
    const areaBasis = billingAreaBasisFrom(customer, project);
    const arrearsAmount =
      remainingMonths > 0 && unpaidEndDate
        ? this.feeCalculationService.calcPropertyFeeByDateRange(
            areaBasis,
            unpaidStartDate,
            unpaidEndDate,
            ctx,
          ).amount
        : 0;
    return {
      feeStartDate: customer.feeStartDate,
      feeStartMonth,
      feeEndMonth: asOfMonth,
      billableFromDate: String(customer.feeStartDate).slice(0, 10),
      billableToDate: FeeCalculationService.billableToDate(customer.feeStartDate, asOfMonth),
      unpaidStartDate: remainingMonths > 0 ? unpaidStartDate : null,
      unpaidEndDate,
      billingPeriodMode: billingMode,
      totalBillableMonths,
      paidMonths,
      remainingMonths,
      arrearsMonths: remainingMonths,
      arrearsAmount,
      unitPrice: ctx.unitPrice,
      unitPriceBeforeCutoff: isDualRateBilling(areaBasis, customer.propertyType)
        ? resolveBillingUnitPriceFen(areaBasis, '0000-01-01', ctx.unitPrice, customer.propertyType)
        : null,
      contractAreaFen: customer.houseArea,
      immovableAreaFen: customer.immovableArea ?? null,
      areaCutoffDate: project?.areaCutoffDate ?? null,
      propertyType: customer.propertyType ?? 'RESIDENTIAL',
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
}