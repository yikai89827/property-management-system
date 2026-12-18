import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  BillingAreaBasis,
  billingAreaBasisFrom,
  ChargeType,
  CHARGE_TYPE_LABELS,
  ErrorCodes,
  FEE_ITEM_LABELS,
  FeeItemCode,
  PropertyType,
  ReceiptStatus,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { TenantService } from '../../common/tenant/tenant.service';
import {
  FeeCategoryEntity,
  PropertyFeeLedgerEntity,
  ReceiptOrderEntity,
  ReceiptOrderItemEntity,
} from '../../database/entities/charging-entities';
import { CustomerEntity, ProjectEntity } from '../../database/entities/org-entities';
import { FeeCalculationService } from '../fee-calculation/fee-calculation.service';

/**
 * 统计口径：以收款单为准，仅 effective 状态计入，pending/void 不计入实收。
 * 项目范围受 user_project_scope / all_projects_scope 约束。
 */
@Injectable()
export class StatisticsService {
  constructor(
    @InjectRepository(ReceiptOrderEntity) private readonly receiptRepo: Repository<ReceiptOrderEntity>,
    @InjectRepository(ReceiptOrderItemEntity) private readonly itemRepo: Repository<ReceiptOrderItemEntity>,
    @InjectRepository(PropertyFeeLedgerEntity) private readonly ledgerRepo: Repository<PropertyFeeLedgerEntity>,
    @InjectRepository(FeeCategoryEntity) private readonly categoryRepo: Repository<FeeCategoryEntity>,
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    private readonly tenantService: TenantService,
    private readonly feeCalculationService: FeeCalculationService,
  ) {}

  private scopedProjectIds(companyId: number, projectIds?: number[]): number[] {
    const tenant = this.tenantService.get();
    const allowed = tenant?.allProjectsScope
      ? null
      : new Set(tenant?.projectScopes ?? []);
    const requested = projectIds && projectIds.length > 0 ? projectIds : null;
    if (allowed === null) {
      return requested ?? [];
    }
    const filtered = requested ? requested.filter((id) => allowed.has(id)) : [...allowed];
    return filtered;
  }

  private normalizeEndTime(endTime?: string) {
    if (!endTime) return endTime;
    if (/^\d{4}-\d{2}-\d{2}$/.test(endTime)) return `${endTime}T23:59:59.999`;
    return endTime;
  }

  private effectiveWhere(companyId: number, startTime?: string, endTime?: string, projectIds?: number[]) {
    const qb = this.receiptRepo
      .createQueryBuilder('r')
      .where('r.companyId = :companyId', { companyId })
      // 作废待确认仍计入实收，财务确认作废后才剔除
      .andWhere('r.status IN (:...statuses)', {
        statuses: [ReceiptStatus.EFFECTIVE, ReceiptStatus.VOID_PENDING],
      });
    if (startTime) qb.andWhere('r.createdAt >= :startTime', { startTime });
    const end = this.normalizeEndTime(endTime);
    if (end) qb.andWhere('r.createdAt <= :endTime', { endTime: end });
    const scoped = this.scopedProjectIds(companyId, projectIds);
    if (scoped.length > 0) qb.andWhere('r.projectId IN (:...scoped)', { scoped });
    else if (scoped.length === 0 && !this.tenantService.get()?.allProjectsScope && !projectIds?.length) {
      // 无项目权限且未指定项目：空结果
      qb.andWhere('1 = 0');
    }
    return qb;
  }

  private async feeCategoryMap(companyId: number): Promise<Map<number, { code: string; name: string }>> {
    const cats = await this.categoryRepo.find({ where: { companyId } });
    return new Map(cats.map((c) => [c.id, { code: c.code, name: c.name }]));
  }

  /**
   * 费用子项归类：
   * - 交房/续费内置项：物业费、押金等；
   * - 其他缴费：按费用类别字典（服务费/打墙费…）；
   * - 历史误标「OTHER:PROPERTY_FEE / 其他·物业费」统一归入「服务费」。
   */
  private resolveFeeSubItem(
    item: ReceiptOrderItemEntity,
    catMap: Map<number, { code: string; name: string }>,
    chargeType?: string,
  ): { category: string; categoryLabel: string } {
    if (item.feeCategoryRef) {
      const cat = catMap.get(item.feeCategoryRef);
      if (cat) {
        // 名称里带「物业费」的其他缴费历史项，按产品要求归服务费
        if (cat.name.includes('物业费') && cat.code !== 'SERVICE') {
          return { category: 'CAT:SERVICE', categoryLabel: '服务费' };
        }
        return { category: `CAT:${cat.code}`, categoryLabel: cat.name };
      }
      return { category: 'CAT:SERVICE', categoryLabel: '服务费' };
    }
    // 其他缴费但未挂类别、或旧数据用 PROPERTY_FEE 占位 → 服务费
    if (chargeType === ChargeType.OTHER) {
      return { category: 'CAT:SERVICE', categoryLabel: '服务费' };
    }
    const code = String(item.feeItemCode);
    return {
      category: code,
      categoryLabel: FEE_ITEM_LABELS[code as FeeItemCode] ?? code,
    };
  }

  private categoryLabel(code: string, catNameByCode?: Map<string, string>): string {
    if (code.startsWith('CAT:')) {
      const raw = code.slice(4);
      if (raw === 'SERVICE' || raw === 'PROPERTY_FEE') return catNameByCode?.get('SERVICE') ?? '服务费';
      return catNameByCode?.get(raw) ?? raw;
    }
    if (code.startsWith('OTHER:')) {
      const raw = code.slice(6);
      // 废弃展示「其他·物业费」→ 服务费
      if (raw === FeeItemCode.PROPERTY_FEE || raw === 'PROPERTY_FEE') return '服务费';
      return FEE_ITEM_LABELS[raw as FeeItemCode] ?? raw;
    }
    return FEE_ITEM_LABELS[code as FeeItemCode] ?? code;
  }

  /**
   * 财务工作台：按项目 + 日/月粒度的收费汇总、分类汇总与明细。
   * grain=day 按自然日；grain=month 按自然月。
   */
  async financeOverview(
    companyId: number,
    opts: { startTime?: string; endTime?: string; projectIds?: number[]; grain?: 'day' | 'month' } = {},
  ) {
    const grain = opts.grain === 'month' ? 'month' : 'day';
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const startTime =
      opts.startTime ??
      (grain === 'day' ? `${y}-${m}-01` : `${y}-01-01`);
    const endTime = opts.endTime ?? `${y}-${m}-${d}`;

    const orders = await this.effectiveWhere(companyId, startTime, endTime, opts.projectIds)
      .orderBy('r.createdAt', 'DESC')
      .getMany();

    const allProjects = await this.projectRepo.find({ where: { companyId } });
    const scopedIds = this.scopedProjectIds(companyId, opts.projectIds);
    const tenant = this.tenantService.get();
    const visibleProjects =
      scopedIds.length > 0
        ? allProjects.filter((p) => scopedIds.includes(p.id))
        : tenant?.allProjectsScope
          ? allProjects
          : [];
    const projectMap = new Map(allProjects.map((p) => [p.id, p.name]));

    const byProjectMap = new Map<number, ReceiptOrderEntity[]>();
    const byPeriodMap = new Map<string, ReceiptOrderEntity[]>();
    for (const o of orders) {
      if (!byProjectMap.has(o.projectId)) byProjectMap.set(o.projectId, []);
      byProjectMap.get(o.projectId)!.push(o);
      const at = this.createdAtText(o.createdAt);
      const period = grain === 'day' ? at.slice(0, 10) : at.slice(0, 7);
      if (!period) continue;
      if (!byPeriodMap.has(period)) byPeriodMap.set(period, []);
      byPeriodMap.get(period)!.push(o);
    }

    const byProject = [...byProjectMap.entries()]
      .map(([projectId, list]) => ({
        projectId,
        projectName: projectMap.get(projectId) ?? `项目${projectId}`,
        ...this.summarize(list),
      }))
      .sort((a, b) => b.receivedAmount - a.receivedAmount);

    const periodKeys = this.fillPeriods(startTime, endTime, grain);
    const byPeriod = periodKeys.map((period) => ({
      period,
      ...this.summarize(byPeriodMap.get(period) ?? []),
    }));

    let byCategory: {
      category: string;
      categoryLabel: string;
      receivableAmount: number;
      receivedAmount: number;
      discountAmount: number;
      orderCount: number;
    }[] = [];
    if (orders.length > 0) {
      const items = await this.itemRepo
        .createQueryBuilder('i')
        .where('i.orderId IN (:...orderIds)', { orderIds: orders.map((o) => o.id) })
        .getMany();
      const orderMap = new Map(orders.map((o) => [o.id, o]));
      const feeCats = await this.feeCategoryMap(companyId);
      const catMap = new Map<
        string,
        { label: string; receivable: number; received: number; discount: number; count: number }
      >();
      for (const item of items) {
        const order = orderMap.get(item.orderId);
        if (!order) continue;
        const resolved = this.resolveFeeSubItem(item, feeCats, order.chargeType);
        const entry = catMap.get(resolved.category) ?? {
          label: resolved.categoryLabel,
          receivable: 0,
          received: 0,
          discount: 0,
          count: 0,
        };
        entry.receivable += item.amount;
        entry.received += item.amount;
        entry.count += 1;
        catMap.set(resolved.category, entry);
      }
      byCategory = [...catMap.entries()]
        .map(([category, v]) => ({
          category,
          categoryLabel: v.label,
          receivableAmount: v.receivable,
          receivedAmount: v.received,
          discountAmount: v.discount,
          orderCount: v.count,
        }))
        .sort((a, b) => b.receivedAmount - a.receivedAmount);
    }

    const details = orders.slice(0, 100).map((o) => {
      let roomNo = '';
      let customerName = '';
      try {
        const snap = JSON.parse(o.snapshotJson || '{}');
        roomNo = snap.roomNo ?? '';
        customerName = snap.customerName ?? snap.name ?? '';
      } catch {
        /* ignore */
      }
      try {
        if (!customerName) {
          const payer = JSON.parse(o.payerSnapshot || '{}');
          customerName = payer.customerName ?? '';
          roomNo = roomNo || payer.roomNo || '';
        }
      } catch {
        /* ignore */
      }
      return {
        orderNo: o.orderNo,
        projectId: o.projectId,
        projectName: projectMap.get(o.projectId) ?? '',
        roomNo,
        customerName,
        chargeType: o.chargeType,
        chargeTypeLabel: CHARGE_TYPE_LABELS[o.chargeType] ?? o.chargeType,
        paidAt: o.paidAt ?? o.createdAt,
        createdAt: o.createdAt,
        receivableAmount: o.receivableAmount,
        receivedAmount: o.receivedAmount,
        discountAmount: o.discountAmount,
      };
    });

    return {
      grain,
      startTime,
      endTime,
      projects: visibleProjects.map((p) => ({ id: p.id, name: p.name, address: p.address })),
      summary: this.summarize(orders),
      byProject,
      byPeriod,
      byCategory,
      details,
    };
  }

  private fillPeriods(startTime: string, endTime: string, grain: 'day' | 'month'): string[] {
    const start = startTime.slice(0, 10);
    const end = endTime.slice(0, 10);
    const keys: string[] = [];
    if (grain === 'month') {
      let [y, m] = start.slice(0, 7).split('-').map(Number);
      const [ey, em] = end.slice(0, 7).split('-').map(Number);
      while (y < ey || (y === ey && m <= em)) {
        keys.push(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`);
        m += 1;
        if (m > 12) {
          m = 1;
          y += 1;
        }
      }
      return keys;
    }
    const cur = new Date(`${start}T00:00:00`);
    const last = new Date(`${end}T00:00:00`);
    while (cur <= last) {
      const yy = cur.getFullYear();
      const mm = String(cur.getMonth() + 1).padStart(2, '0');
      const dd = String(cur.getDate()).padStart(2, '0');
      keys.push(`${yy}-${mm}-${dd}`);
      cur.setDate(cur.getDate() + 1);
    }
    return keys;
  }

  /** 月度统计（自然月应收/实收/优惠/押金汇总） */
  async monthly(companyId: number, startTime?: string, endTime?: string, projectIds?: number[]) {
    const qb = this.effectiveWhere(companyId, startTime, endTime, projectIds);
    const orders = await qb.getMany();
    return this.summarize(orders);
  }

  /** 把 createdAt（string | Date）规范成可切片的 ISO 字符串 */
  private createdAtText(value: string | Date | null | undefined): string {
    if (!value) return '';
    if (value instanceof Date) return value.toISOString();
    const s = String(value).trim();
    // SQLite 常见 "YYYY-MM-DD HH:mm:ss" → 统一成可切片格式
    return s.includes(' ') ? s.replace(' ', 'T') : s;
  }

  /** 年度统计（各月汇总 + 年度合计） */
  async yearly(companyId: number, year: string, projectIds?: number[]) {
    const y = /^\d{4}$/.test(String(year)) ? String(year) : String(new Date().getFullYear());
    const startTime = `${y}-01-01`;
    const endTime = `${y}-12-31`;
    const orders = await this.effectiveWhere(companyId, startTime, endTime, projectIds).getMany();
    const byMonth = new Map<string, typeof orders>();
    for (const o of orders) {
      const month = this.createdAtText(o.createdAt).slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) continue;
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month)!.push(o);
    }
    const months = [...byMonth.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, list]) => ({ month, summary: this.summarize(list) }));
    return { year: y, months, total: this.summarize(orders) };
  }

  /**
   * 分类统计：大类（交房缴费 / 物业费续费 / 其他缴费）+ 费用子项明细 + 各大类汇总 + 全部汇总。
   */
  async category(companyId: number, startTime?: string, endTime?: string, projectIds?: number[]) {
    const orders = await this.effectiveWhere(companyId, startTime, endTime, projectIds).getMany();
    if (orders.length === 0) {
      return { groups: [], summary: this.emptyAmountSummary() };
    }
    const items = await this.itemRepo
      .createQueryBuilder('i')
      .where('i.orderId IN (:...orderIds)', { orderIds: orders.map((o) => o.id) })
      .getMany();
    const orderMap = new Map(orders.map((o) => [o.id, o]));
    const feeCats = await this.feeCategoryMap(companyId);

    type Agg = { label: string; receivable: number; received: number; discount: number; count: number };
    const byParent = new Map<string, Map<string, Agg>>();

    for (const item of items) {
      const order = orderMap.get(item.orderId);
      if (!order) continue;
      const parent = String(order.chargeType || ChargeType.OTHER);
      const resolved = this.resolveFeeSubItem(item, feeCats, order.chargeType);
      if (!byParent.has(parent)) byParent.set(parent, new Map());
      const childMap = byParent.get(parent)!;
      const entry = childMap.get(resolved.category) ?? {
        label: resolved.categoryLabel,
        receivable: 0,
        received: 0,
        discount: 0,
        count: 0,
      };
      entry.receivable += item.amount;
      entry.received += item.amount;
      entry.discount += 0; // 优惠挂在单据级，汇总行单独统计
      entry.count += 1;
      childMap.set(resolved.category, entry);
    }

    // 单据级优惠按收费类型归入大类汇总
    const discountByParent = new Map<string, number>();
    for (const o of orders) {
      const parent = String(o.chargeType || ChargeType.OTHER);
      discountByParent.set(parent, (discountByParent.get(parent) ?? 0) + Number(o.discountAmount || 0));
    }

    const parentOrder = [ChargeType.DELIVERY, ChargeType.PROPERTY, ChargeType.OTHER];
    const groups: {
      parentCode: string;
      parentLabel: string;
      children: {
        category: string;
        categoryLabel: string;
        receivableAmount: number;
        receivedAmount: number;
        discountAmount: number;
        orderCount: number;
      }[];
      summary: { receivableAmount: number; receivedAmount: number; discountAmount: number; orderCount: number };
    }[] = parentOrder
      .filter((p) => byParent.has(p) || (discountByParent.get(p) ?? 0) > 0)
      .map((parent) => {
        const childMap = byParent.get(parent) ?? new Map();
        const children = [...childMap.entries()]
          .map(([category, v]) => ({
            category,
            categoryLabel: v.label,
            receivableAmount: v.receivable,
            receivedAmount: v.received,
            discountAmount: 0,
            orderCount: v.count,
          }))
          .sort((a, b) => a.categoryLabel.localeCompare(b.categoryLabel, 'zh-CN'));
        const summary = {
          receivableAmount: children.reduce((s, c) => s + c.receivableAmount, 0),
          receivedAmount: children.reduce((s, c) => s + c.receivedAmount, 0),
          discountAmount: discountByParent.get(parent) ?? 0,
          orderCount: orders.filter((o) => String(o.chargeType || ChargeType.OTHER) === parent).length,
        };
        return {
          parentCode: parent,
          parentLabel: CHARGE_TYPE_LABELS[parent] ?? parent,
          children,
          summary,
        };
      });

    // 未落入三态的零散类型
    for (const [parent, childMap] of byParent.entries()) {
      if (parentOrder.includes(parent as ChargeType)) continue;
      const children = [...childMap.entries()].map(([category, v]) => ({
        category,
        categoryLabel: v.label,
        receivableAmount: v.receivable,
        receivedAmount: v.received,
        discountAmount: 0,
        orderCount: v.count,
      }));
      groups.push({
        parentCode: parent,
        parentLabel: CHARGE_TYPE_LABELS[parent as ChargeType] ?? parent,
        children,
        summary: {
          receivableAmount: children.reduce((s, c) => s + c.receivableAmount, 0),
          receivedAmount: children.reduce((s, c) => s + c.receivedAmount, 0),
          discountAmount: discountByParent.get(parent) ?? 0,
          orderCount: orders.filter((o) => String(o.chargeType || ChargeType.OTHER) === parent).length,
        },
      });
    }

    const summary = {
      receivableAmount: groups.reduce((s, g) => s + g.summary.receivableAmount, 0),
      receivedAmount: groups.reduce((s, g) => s + g.summary.receivedAmount, 0),
      discountAmount: groups.reduce((s, g) => s + g.summary.discountAmount, 0),
      orderCount: orders.length,
    };
    return { groups, summary };
  }

  private emptyAmountSummary() {
    return { receivableAmount: 0, receivedAmount: 0, discountAmount: 0, orderCount: 0 };
  }

  /**
   * 欠费统计：按物业费起始日 → 统计截止月，对照已缴台账推算欠费月数与金额（首月非 1 号按天折算）。
   * asOf=YYYY-MM 统计截止月，默认当月。
   */
  async arrears(companyId: number, projectIds?: number[], asOf?: string) {
    const scoped = this.scopedProjectIds(companyId, projectIds);
    const customers = await this.customerRepo.find({ where: { companyId } });
    const scopedSet = new Set(scoped);
    const inScope = scopedSet.size > 0 ? customers.filter((c) => scopedSet.has(c.projectId)) : (this.tenantService.get()?.allProjectsScope ? customers : []);
    const ledgers = await this.ledgerRepo.find({ where: { companyId } });
    const projects = await this.projectRepo.find({ where: { companyId } });
    const projectMap = new Map(projects.map((p) => [p.id, p.name]));
    const mode = await this.feeCalculationService.getBillingPeriodMode(companyId);
    const overrideAsOf = asOf && /^\d{4}-\d{2}$/.test(asOf) ? asOf : null;

    const rows: {
      projectId: number;
      projectName: string;
      roomNo: string;
      customerName: string;
      houseStatus: string;
      feeStartDate: string;
      feeEndMonth: string;
      totalBillableMonths: number;
      paidMonths: number;
      arrearsMonths: number;
      arrearsAmount: number;
      asOfMonth: string;
    }[] = [];
    for (const c of inScope) {
      if (c.deletedAt) continue;
      const customerLedgers = ledgers.filter((l) => l.customerId === c.id);
      // 按年：每户按自己的起始月滚 12 个月；手工选了截止月则统一用覆盖值
      const asOfMonth =
        overrideAsOf ??
        FeeCalculationService.asOfMonthForMode(mode, new Date(), c.feeStartDate);
      const totalBillable = this.monthsFromStartTo(c.feeStartDate, asOfMonth);
      const paid = this.paidMonthsUpTo(customerLedgers, asOfMonth);
      const arrearsMonths = Math.max(0, totalBillable - paid);
      if (arrearsMonths <= 0) continue;
      const unitPrice =
        customerLedgers.length > 0
          ? customerLedgers[customerLedgers.length - 1].unitPriceSnapshot
          : 120;
      const unpaidStart = this.earliestUnpaidMonth(c.feeStartDate, customerLedgers, asOfMonth);
      const areaBasis = billingAreaBasisFrom(c, {
        areaCutoffDate: projects.find((p) => p.id === c.projectId)?.areaCutoffDate,
      });
      const arrearsAmount = this.calcArrearsAmount(
        areaBasis,
        c.feeStartDate,
        unpaidStart,
        arrearsMonths,
        unitPrice,
      );
      rows.push({
        projectId: c.projectId,
        projectName: projectMap.get(c.projectId) ?? '',
        roomNo: c.roomNo,
        customerName: c.name,
        houseStatus: c.houseStatus,
        feeStartDate: c.feeStartDate,
        feeEndMonth: asOfMonth,
        totalBillableMonths: totalBillable,
        paidMonths: paid,
        arrearsMonths,
        arrearsAmount,
        asOfMonth,
      });
    }
    return rows;
  }

  /** 应收/实收/优惠/押金专项统计 */
  async special(companyId: number, kind: 'receivable' | 'received' | 'discount' | 'deposit', startTime?: string, endTime?: string, projectIds?: number[]) {
    const qb = this.effectiveWhere(companyId, startTime, endTime, projectIds);
    if (kind === 'deposit') {
      qb.andWhere('r.chargeType = :type', { type: ChargeType.DELIVERY });
    }
    const orders = await qb.getMany();
    if (kind === 'receivable') {
      return orders.map((o) => ({ orderNo: o.orderNo, receivableAmount: o.receivableAmount, discountAmount: o.discountAmount, receivedAmount: o.receivedAmount }));
    }
    if (kind === 'received') {
      return orders.map((o) => ({ orderNo: o.orderNo, receivedAmount: o.receivedAmount, paidAt: o.paidAt }));
    }
    if (kind === 'discount') {
      return orders.filter((o) => o.discountAmount > 0).map((o) => ({ orderNo: o.orderNo, discountType: o.discountType, discountAmount: o.discountAmount }));
    }
    // deposit：交房实收押金（历史收取）+ 客户档案押金余额（含期初未抵扣，统一口径）
    const collectedByProject = new Map<number, number>();
    for (const o of orders) {
      const snapshot = this.parsePayerSnapshot(o.payerSnapshot);
      const deposit = (snapshot.items ?? []).find((i) => i.feeItemCode === FeeItemCode.DEPOSIT_DECORATION);
      collectedByProject.set(o.projectId, (collectedByProject.get(o.projectId) ?? 0) + Number(deposit?.amount ?? 0));
    }

    const scoped = this.scopedProjectIds(companyId, projectIds);
    const scopedSet = new Set(scoped);
    const customers = await this.customerRepo.find({ where: { companyId } });
    const inScope =
      scopedSet.size > 0
        ? customers.filter((c) => scopedSet.has(c.projectId))
        : this.tenantService.get()?.allProjectsScope
          ? customers
          : [];
    const projects = await this.projectRepo.find({ where: { companyId } });
    const projectMap = new Map(projects.map((p) => [p.id, p.name]));

    const balances = inScope
      .filter((c) => (c.depositBalanceFen ?? 0) > 0 || (c.deliveryDate != null && c.deliveryDate !== ''))
      .map((c) => ({
        projectId: c.projectId,
        projectName: projectMap.get(c.projectId) ?? `项目${c.projectId}`,
        customerId: c.id,
        roomNo: c.roomNo,
        customerName: c.name,
        deliveryDate: c.deliveryDate ?? null,
        depositBalanceFen: c.depositBalanceFen ?? 0,
      }))
      .sort((a, b) => b.depositBalanceFen - a.depositBalanceFen || a.roomNo.localeCompare(b.roomNo, 'zh-CN'));

    const collectedTotal = [...collectedByProject.values()].reduce((s, n) => s + n, 0);
    const balanceTotal = balances.reduce((s, r) => s + r.depositBalanceFen, 0);

    return {
      collectedByProject: [...collectedByProject.entries()].map(([projectId, amount]) => ({
        projectId,
        projectName: projectMap.get(projectId) ?? `项目${projectId}`,
        depositAmount: amount,
      })),
      balances,
      summary: {
        collectedAmount: collectedTotal,
        balanceAmount: balanceTotal,
        balanceCustomerCount: balances.filter((b) => b.depositBalanceFen > 0).length,
      },
    };
  }

  private parsePayerSnapshot(raw?: string | null): { items?: { feeItemCode: string; amount?: number }[] } {
    if (!raw) return {};
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private summarize(orders: ReceiptOrderEntity[]) {
    return {
      receivableAmount: orders.reduce((s, o) => s + Number(o.receivableAmount || 0), 0),
      receivedAmount: orders.reduce((s, o) => s + Number(o.receivedAmount || 0), 0),
      discountAmount: orders.reduce((s, o) => s + Number(o.discountAmount || 0), 0),
      depositAmount: orders
        .filter((o) => o.chargeType === ChargeType.DELIVERY)
        .reduce((s, o) => {
          const snapshot = this.parsePayerSnapshot(o.payerSnapshot);
          const deposit = (snapshot.items ?? []).find((i) => i.feeItemCode === 'DEPOSIT_DECORATION');
          return s + Number(deposit?.amount ?? 0);
        }, 0),
      orderCount: orders.length,
    };
  }

  private monthsFromStart(feeStartDate: string, now: Date = new Date()): number {
    return this.monthsFromStartTo(feeStartDate, now.toISOString().slice(0, 7));
  }

  private monthsFromStartTo(feeStartDate: string, asOfMonth: string): number {
    if (!feeStartDate || !asOfMonth) return 0;
    const startMonth = String(feeStartDate).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(startMonth) || !/^\d{4}-\d{2}$/.test(asOfMonth)) return 0;
    const [sy, sm] = startMonth.split('-').map(Number);
    const [cy, cm] = asOfMonth.split('-').map(Number);
    return Math.max(0, cy * 12 + cm - (sy * 12 + sm) + 1);
  }

  private paidMonthsUpTo(ledgers: PropertyFeeLedgerEntity[], asOfMonth: string): number {
    const addMonths = (month: string, n: number) => {
      const [y, m] = month.split('-').map(Number);
      const total = y * 12 + (m - 1) + n;
      return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
    };
    const cmp = (a: string, b: string) => {
      const [ay, am] = a.split('-').map(Number);
      const [by, bm] = b.split('-').map(Number);
      return ay * 12 + am - (by * 12 + bm);
    };
    let count = 0;
    for (const l of ledgers.filter((x) => x.status === 'effective' || x.status === 'pending')) {
      let cursor = l.startMonth;
      for (let i = 0; i < l.months; i++) {
        if (cmp(asOfMonth, cursor) >= 0) count += 1;
        cursor = addMonths(cursor, 1);
      }
    }
    return count;
  }

  private addMonths(month: string, n: number): string {
    const [y, m] = month.split('-').map(Number);
    const total = y * 12 + (m - 1) + n;
    return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
  }

  private earliestUnpaidMonth(
    feeStartDate: string,
    ledgers: PropertyFeeLedgerEntity[],
    asOfMonth: string,
  ): string {
    const startMonth = feeStartDate.slice(0, 7);
    const covered = new Set<string>();
    for (const l of ledgers.filter((x) => x.status === 'effective' || x.status === 'pending')) {
      let cursor = l.startMonth;
      for (let i = 0; i < l.months; i++) {
        covered.add(cursor);
        cursor = this.addMonths(cursor, 1);
      }
    }
    let cursor = startMonth;
    while (this.monthCmp(cursor, asOfMonth) <= 0) {
      if (!covered.has(cursor)) return cursor;
      cursor = this.addMonths(cursor, 1);
    }
    return cursor;
  }

  private monthCmp(a: string, b: string): number {
    const [ay, am] = a.split('-').map(Number);
    const [by, bm] = b.split('-').map(Number);
    return ay * 12 + am - (by * 12 + bm);
  }

  /** 欠费金额：与缴费引擎同一口径，整段合计后只四舍五入到分一次（支持双面积） */
  private calcArrearsAmount(
    areaFenOrBasis: number | BillingAreaBasis,
    feeStartDate: string,
    unpaidStartMonth: string,
    arrearsMonths: number,
    unitPrice: number,
  ): number {
    if (arrearsMonths <= 0) return 0;
    return this.feeCalculationService.calcPropertyFeeMonthsWithProration(
      areaFenOrBasis,
      unpaidStartMonth,
      arrearsMonths,
      feeStartDate,
      {
        unitPrice,
        propertyType: PropertyType.RESIDENTIAL,
        depositAmount: 0,
        decorationMgmtRate: 0,
        decorationMgmtRateResidential: 0,
        decorationMgmtRateCommercial: 0,
        garbageTransportRate: 0,
        unitPriceResidential: unitPrice,
        unitPriceCommercialL1: unitPrice,
        unitPriceCommercialL2: unitPrice,
      },
    ).amount;
  }
}

void ErrorCodes;
void BusinessException;