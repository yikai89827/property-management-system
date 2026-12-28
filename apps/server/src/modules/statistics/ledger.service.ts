import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  allocateLedgerAmounts,
  ChargeType,
  CHARGE_TYPE_LABELS,
  emptyLedgerAmounts,
  LEDGER_TEMPLATE_FEE_COLUMNS,
  paymentMethodLabel,
  ReceiptStatus,
  RECEIPT_STATUS_LABELS,
  resolveLedgerFeeColumn,
} from '@pms/shared';
import { TenantService } from '../../common/tenant/tenant.service';
import {
  FeeCategoryEntity,
  PaymentMethodEntity,
  PaymentRecordEntity,
  PropertyFeeLedgerEntity,
  ReceiptOrderEntity,
  ReceiptOrderItemEntity,
} from '../../database/entities/charging-entities';
import { CustomerEntity, ProjectEntity } from '../../database/entities/org-entities';

export interface LedgerQuery {
  startTime?: string;
  endTime?: string;
  projectIds?: number[];
  roomNo?: string;
  customerName?: string;
  orderNo?: string;
  chargeType?: string;
  feeColumn?: string;
  paymentMethodCode?: string;
  payeeName?: string;
  building?: string;
  status?: string;
  page?: number;
  pageSize?: number;
  all?: boolean;
}

export interface LedgerRow {
  id: number;
  date: string;
  paidAt: string;
  roomNo: string;
  customerName: string;
  building: string;
  chargeType: string;
  chargeTypeLabel: string;
  paymentMethodCode: string;
  paymentMethodName: string;
  payeeName: string;
  status: string;
  statusLabel: string;
  orderNo: string;
  propertyFeePeriod: string;
  contractDate: string;
  amounts: Record<string, number>;
  receivedAmount: number;
  discountAmount: number;
  depositDeduct: number;
}

@Injectable()
export class LedgerService {
  constructor(
    @InjectRepository(ReceiptOrderEntity) private readonly receiptRepo: Repository<ReceiptOrderEntity>,
    @InjectRepository(ReceiptOrderItemEntity) private readonly itemRepo: Repository<ReceiptOrderItemEntity>,
    @InjectRepository(PropertyFeeLedgerEntity) private readonly feeLedgerRepo: Repository<PropertyFeeLedgerEntity>,
    @InjectRepository(FeeCategoryEntity) private readonly categoryRepo: Repository<FeeCategoryEntity>,
    @InjectRepository(PaymentRecordEntity) private readonly paymentRepo: Repository<PaymentRecordEntity>,
    @InjectRepository(PaymentMethodEntity) private readonly methodRepo: Repository<PaymentMethodEntity>,
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    @InjectRepository(ProjectEntity) private readonly projectRepo: Repository<ProjectEntity>,
    private readonly tenantService: TenantService,
  ) {}

  async query(companyId: number, query: LedgerQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 20));
    const { rows, extraColumns, projectName, titleYear } = await this.buildRows(companyId, query);
    const summary = this.summarize(rows, extraColumns);
    const buildings = [...new Set(rows.map((r) => r.building).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'zh-CN', { numeric: true }),
    );
    const list = query.all ? rows : rows.slice((page - 1) * pageSize, page * pageSize);
    return {
      projectName,
      titleYear,
      extraColumns,
      buildings,
      list,
      total: rows.length,
      page: query.all ? 1 : page,
      pageSize: query.all ? rows.length : pageSize,
      summary,
    };
  }

  private async buildRows(companyId: number, query: LedgerQuery) {
    const scoped = this.scopedProjectIds(companyId, query.projectIds);
    const qb = this.receiptRepo.createQueryBuilder('r').where('r.companyId = :companyId', { companyId });
    const statuses = this.resolveStatuses(query.status);
    qb.andWhere('r.status IN (:...statuses)', { statuses });
    if (scoped.length > 0) qb.andWhere('r.projectId IN (:...scoped)', { scoped });
    else if (!this.tenantService.get()?.allProjectsScope) qb.andWhere('1 = 0');

    const start = this.normalizeStart(query.startTime);
    const end = this.normalizeEnd(query.endTime);
    if (start) {
      qb.andWhere("COALESCE(NULLIF(r.paidAt, ''), r.createdAt) >= :start", { start });
    }
    if (end) {
      qb.andWhere("COALESCE(NULLIF(r.paidAt, ''), r.createdAt) <= :end", { end });
    }
    if (query.chargeType) qb.andWhere('r.chargeType = :chargeType', { chargeType: query.chargeType });
    if (query.orderNo?.trim()) qb.andWhere('r.orderNo LIKE :orderNo', { orderNo: `%${query.orderNo.trim()}%` });
    if (query.payeeName?.trim()) qb.andWhere('r.payeeName LIKE :payeeName', { payeeName: `%${query.payeeName.trim()}%` });

    const receipts = await qb.orderBy('r.paidAt', 'ASC').addOrderBy('r.createdAt', 'ASC').addOrderBy('r.id', 'ASC').getMany();
    const projects = await this.projectRepo.find({ where: { companyId } });
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const projectName =
      query.projectIds?.length === 1
        ? projectMap.get(query.projectIds[0])?.name ?? ''
        : receipts[0]
          ? projectMap.get(receipts[0].projectId)?.name ?? ''
          : '';

    const categories = await this.categoryRepo.find({ where: { companyId } });
    const extraFromCategories = this.extraColumnsFromCategories(categories);

    if (!receipts.length) {
      return { rows: [] as LedgerRow[], extraColumns: extraFromCategories, projectName, titleYear: this.titleYear(query) };
    }

    const orderIds = receipts.map((r) => r.id);
    const [items, payments, ledgers, methods, customers] = await Promise.all([
      this.itemRepo.find({ where: { companyId, orderId: In(orderIds) } }),
      this.paymentRepo.find({ where: { companyId, receiptOrderId: In(orderIds) }, order: { id: 'DESC' } }),
      this.feeLedgerRepo.find({ where: { companyId, receiptOrderId: In(orderIds) } }),
      this.methodRepo.find({ where: { companyId } }),
      this.customerRepo.find({ where: { companyId } }),
    ]);

    const itemsByOrder = new Map<number, ReceiptOrderItemEntity[]>();
    for (const item of items) {
      if (!itemsByOrder.has(item.orderId)) itemsByOrder.set(item.orderId, []);
      itemsByOrder.get(item.orderId)!.push(item);
    }
    const paymentByOrder = new Map<number, PaymentRecordEntity>();
    for (const p of payments) {
      if (!paymentByOrder.has(p.receiptOrderId)) paymentByOrder.set(p.receiptOrderId, p);
    }
    const ledgerByOrder = new Map<number, PropertyFeeLedgerEntity>();
    for (const l of ledgers) {
      if (l.receiptOrderId && !ledgerByOrder.has(l.receiptOrderId)) ledgerByOrder.set(l.receiptOrderId, l);
    }
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const methodName = new Map(methods.map((m) => [m.code, m.name]));
    const customerMap = new Map(customers.map((c) => [c.id, c]));

    const extraMap = new Map<string, { key: string; label: string; header: string }>(
      extraFromCategories.map((c) => [c.key, c]),
    );
    const roomKw = query.roomNo?.trim().toLowerCase() ?? '';
    const nameKw = query.customerName?.trim().toLowerCase() ?? '';
    const buildingKw = query.building?.trim() ?? '';
    const methodKw = query.paymentMethodCode?.trim() ?? '';
    const feeKw = query.feeColumn?.trim() ?? '';

    const rows: LedgerRow[] = [];
    for (const receipt of receipts) {
      const snapshot = this.parseJson(receipt.snapshotJson);
      const payer = this.parseJson(receipt.payerSnapshot);
      const customer = receipt.customerId ? customerMap.get(receipt.customerId) : undefined;
      const roomNo = String(snapshot.roomNo ?? payer.roomNo ?? customer?.roomNo ?? '');
      const customerName = String(snapshot.customerName ?? payer.customerName ?? customer?.name ?? '');
      const building = this.extractBuilding(roomNo);
      if (roomKw && !roomNo.toLowerCase().includes(roomKw)) continue;
      if (nameKw && !customerName.toLowerCase().includes(nameKw)) continue;
      if (buildingKw && building !== buildingKw) continue;

      const payment = paymentByOrder.get(receipt.id);
      const methodCode = String(payer.paymentMethodCode ?? payment?.methodCode ?? '');
      if (methodKw && methodCode !== methodKw) continue;
      const methodLabel = paymentMethodLabel(
        String(payer.paymentMethodName ?? '') || methodCode,
        Object.fromEntries(methodName),
      );

      const amountsFen = emptyLedgerAmounts();
      for (const item of itemsByOrder.get(receipt.id) ?? []) {
        const cat = item.feeCategoryRef ? catMap.get(item.feeCategoryRef) : undefined;
        const col = resolveLedgerFeeColumn({
          feeItemCode: item.feeItemCode,
          feeCategoryRef: item.feeCategoryRef,
          chargeType: receipt.chargeType,
          categoryCode: cat?.code ?? (snapshot.feeCategoryCode as string | undefined),
          categoryName: cat?.name ?? (snapshot.feeCategoryName as string | undefined),
        });
        if (col.extra && !extraMap.has(col.key)) extraMap.set(col.key, { key: col.key, label: col.label, header: col.header });
        amountsFen[col.key] = (amountsFen[col.key] ?? 0) + Math.round(Number(item.amount || 0) / 100) * 100;
      }
      const allocated = allocateLedgerAmounts(
        amountsFen,
        Math.round(Number(receipt.discountAmount || 0) / 100) * 100,
        Math.round(Number(receipt.depositDeduct || 0) / 100) * 100,
      );
      if (feeKw) {
        const hit = (allocated[feeKw] ?? 0) !== 0 || (amountsFen[feeKw] ?? 0) !== 0;
        if (!hit) continue;
      }

      const paidAt = receipt.paidAt || payment?.paidAt || this.toIso(receipt.createdAt);
      const period = this.propertyFeePeriod(receipt, payer, ledgerByOrder.get(receipt.id));
      rows.push({
        id: receipt.id,
        date: this.toDate(paidAt),
        paidAt,
        roomNo,
        customerName,
        building,
        chargeType: receipt.chargeType,
        chargeTypeLabel: CHARGE_TYPE_LABELS[receipt.chargeType as ChargeType] ?? receipt.chargeType,
        paymentMethodCode: methodCode,
        paymentMethodName: methodLabel,
        payeeName: receipt.payeeName ?? '',
        status: receipt.status,
        statusLabel: RECEIPT_STATUS_LABELS[receipt.status as ReceiptStatus] ?? receipt.status,
        orderNo: receipt.orderNo,
        propertyFeePeriod: period,
        contractDate: customer?.contractDate ?? '',
        amounts: allocated,
        receivedAmount: Number(receipt.receivedAmount || 0),
        discountAmount: Number(receipt.discountAmount || 0),
        depositDeduct: Number(receipt.depositDeduct || 0),
      });
    }

    const extraColumns = [...extraMap.values()].sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
    return { rows, extraColumns, projectName, titleYear: this.titleYear(query, rows[0]?.date) };
  }

  private extraColumnsFromCategories(categories: FeeCategoryEntity[]) {
    const extras: { key: string; label: string; header: string }[] = [];
    const seen = new Set<string>();
    for (const cat of categories) {
      if (cat.enabled === false) continue;
      const col = resolveLedgerFeeColumn({
        feeCategoryRef: cat.id,
        chargeType: ChargeType.OTHER,
        categoryCode: cat.code,
        categoryName: cat.name,
      });
      if (!col.extra || seen.has(col.key)) continue;
      seen.add(col.key);
      extras.push({ key: col.key, label: col.label, header: col.header });
    }
    return extras.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }

  private summarize(rows: LedgerRow[], extraColumns: { key: string }[]) {
    const keys = [...LEDGER_TEMPLATE_FEE_COLUMNS.map((c) => c.key), ...extraColumns.map((c) => c.key)];
    const amounts: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
    let receivedAmount = 0;
    for (const row of rows) {
      receivedAmount += row.receivedAmount;
      for (const k of keys) amounts[k] += Number(row.amounts[k] ?? 0);
    }
    return { orderCount: rows.length, receivedAmount, amounts };
  }

  private resolveStatuses(status?: string): ReceiptStatus[] {
    if (status && Object.values(ReceiptStatus).includes(status as ReceiptStatus)) {
      return [status as ReceiptStatus];
    }
    return [ReceiptStatus.EFFECTIVE, ReceiptStatus.VOID_PENDING];
  }

  private scopedProjectIds(companyId: number, projectIds?: number[]): number[] {
    const tenant = this.tenantService.get();
    const allowed = tenant?.allProjectsScope ? null : new Set(tenant?.projectScopes ?? []);
    const requested = projectIds && projectIds.length > 0 ? projectIds : null;
    if (allowed === null) return requested ?? [];
    return requested ? requested.filter((id) => allowed.has(id)) : [...allowed];
  }

  private normalizeStart(startTime?: string) {
    if (!startTime) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(startTime)) return `${startTime}T00:00:00.000Z`;
    return startTime;
  }

  private normalizeEnd(endTime?: string) {
    if (!endTime) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(endTime)) return `${endTime}T23:59:59.999Z`;
    return endTime;
  }

  private titleYear(query: LedgerQuery, fallbackDate?: string) {
    const from = query.startTime?.slice(0, 4);
    if (from && /^\d{4}$/.test(from)) return from;
    if (fallbackDate && /^\d{4}/.test(fallbackDate)) return fallbackDate.slice(0, 4);
    return String(new Date().getFullYear());
  }

  private propertyFeePeriod(
    receipt: ReceiptOrderEntity,
    payer: Record<string, unknown>,
    ledger?: PropertyFeeLedgerEntity,
  ) {
    const start = String(ledger?.startMonth || payer.feeStartMonth || '');
    const end = String(ledger?.endMonth || payer.feeEndMonth || '');
    if (!start || !end) return '';
    if (receipt.chargeType === ChargeType.OTHER) return '';
    return start === end ? start : `${start}至${end}`;
  }

  private extractBuilding(roomNo: string) {
    const s = String(roomNo ?? '').trim();
    if (!s) return '';
    const dash = s.indexOf('-');
    if (dash > 0) return s.slice(0, dash).trim();
    const m = s.match(/^([0-9A-Za-z\u4e00-\u9fa5]+?)\s*栋/);
    return m?.[1] ?? '';
  }

  private parseJson(raw?: string | null): Record<string, any> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private toIso(value: string | Date | null | undefined) {
    if (!value) return '';
    if (value instanceof Date) return value.toISOString();
    const s = String(value).trim();
    return s.includes(' ') ? `${s.replace(' ', 'T')}Z` : s;
  }

  private toDate(value: string) {
    if (!value) return '';
    const d = new Date(value.includes('T') || value.includes(' ') ? value : `${value}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  }
}
