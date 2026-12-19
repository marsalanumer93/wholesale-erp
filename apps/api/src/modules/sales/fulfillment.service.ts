import { Injectable } from '@nestjs/common';
import { DeliveryMethod, Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma.service';
import { SequenceService } from '../../common/sequence.service';
import { AuditService } from '../../common/audit.service';
import { cost, d, Dec, money, qty, sum, ZERO } from '../../common/money';
import { assertState, BusinessRuleError, notFound } from '../../common/errors';
import { InventoryLedgerService } from '../inventory/ledger.service';
import { ReservationService } from '../inventory/reservation.service';
import { PostingService } from '../accounting/posting.service';
import { OrdersService } from './orders.service';
import { BillingService } from './billing.service';

export interface ShipmentInput {
  items?: { salesOrderItemId: string; baseQuantity: number | string }[];
  deliveryMethod?: DeliveryMethod;
  scheduledDate?: string;
  driverId?: string; vehicle?: string; deliveryRoute?: string;
  carrier?: string; serviceLevel?: string;
  shippingCharge?: number | string;
  notes?: string;
}

/**
 * Pick → pack → dispatch → deliver. Inventory leaves the building (ledger
 * SALE_SHIPMENT + COGS at moving-average cost) at DISPATCH, which also
 * raises the invoice for what was shipped.
 */
@Injectable()
export class FulfillmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seq: SequenceService,
    private readonly audit: AuditService,
    private readonly ledger: InventoryLedgerService,
    private readonly reservations: ReservationService,
    private readonly posting: PostingService,
    private readonly orders: OrdersService,
    private readonly billing: BillingService,
  ) {}

  private async inOpenShipments(tx: Tx, itemId: string) {
    const rows = await tx.shipmentItem.findMany({ where: { salesOrderItemId: itemId, shipment: { status: { in: ['PENDING', 'PICKING', 'PACKED'] } } } });
    return sum(rows.map((r) => d(r.baseQuantity)));
  }

  async create(userId: string, orderId: string, input: ShipmentInput) {
    return this.prisma.run(async (tx) => {
      const o = await tx.salesOrder.findUnique({ where: { id: orderId }, include: { items: true } });
      if (!o) throw notFound('Sales order', orderId);
      assertState('order', o.status, ['CONFIRMED', 'PICKING', 'PACKED', 'PARTIALLY_SHIPPED'], 'ship');
      const wanted = input.items?.length
        ? input.items.map((i) => ({ id: i.salesOrderItemId, q: d(i.baseQuantity) }))
        : o.items.map((i) => ({ id: i.id, q: d(i.reservedBaseQty) }));
      const lines: Prisma.ShipmentItemCreateWithoutShipmentInput[] = [];
      for (const w of wanted) {
        const li = o.items.find((i) => i.id === w.id);
        if (!li) throw new BusinessRuleError('LINE_NOT_ON_ORDER', `Line ${w.id} not on ${o.number}`);
        const free = d(li.reservedBaseQty).minus(await this.inOpenShipments(tx, li.id));
        const q = Dec.min(w.q, free);
        if (input.items?.length && w.q.gt(free)) throw new BusinessRuleError('NOT_RESERVED', `Only ${free} of ${li.sku} is reserved and not already on a shipment`);
        if (q.gt(ZERO)) lines.push({ salesOrderItem: { connect: { id: li.id } }, variant: { connect: { id: li.variantId } }, baseQuantity: q });
      }
      if (!lines.length) throw new BusinessRuleError('NOTHING_TO_SHIP', 'No reserved stock available to ship');
      const s = await tx.shipment.create({
        data: {
          number: await this.seq.next(tx, 'SHIPMENT'), salesOrderId: o.id, warehouseId: o.warehouseId, status: 'PENDING',
          deliveryMethod: input.deliveryMethod ?? o.deliveryMethod, shippingAddress: o.shippingAddress as Prisma.InputJsonValue,
          scheduledDate: input.scheduledDate ? new Date(input.scheduledDate) : null, driverId: input.driverId, vehicle: input.vehicle,
          deliveryRoute: input.deliveryRoute, carrier: input.carrier, serviceLevel: input.serviceLevel,
          shippingCharge: money(d(input.shippingCharge)), deliveryNotes: input.notes, items: { create: lines },
        },
        include: { items: true },
      });
      await this.orders.refreshFulfilmentStatus(tx, o.id, userId);
      await this.audit.log(tx, { userId, action: 'shipment.create', entityType: 'Shipment', entityId: s.id, metadata: { order: o.number } });
      return s;
    });
  }

  /** Picking list sorted by bin so the picker walks the warehouse once. */
  async pickingList(shipmentId: string) {
    const s = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, include: { salesOrder: { include: { customer: true } }, items: { include: { salesOrderItem: true, variant: { include: { product: true } } } } } });
    if (!s) throw notFound('Shipment', shipmentId);
    const rows = [];
    for (const it of s.items) {
      const comps = await this.reservations.components(this.prisma as unknown as Tx, it.variantId);
      for (const c of comps.parts) {
        const bins = await this.prisma.inventoryLocationStock.findMany({ where: { warehouseId: s.warehouseId, variantId: c.variantId, bucket: 'ON_HAND', quantity: { gt: 0 } }, include: { location: true, batch: true }, orderBy: [{ batch: { expiryDate: 'asc' } }] });
        const v = c.variantId === it.variantId ? it.variant : await this.prisma.productVariant.findUnique({ where: { id: c.variantId }, include: { product: true } });
        rows.push({ sku: v!.sku, name: v!.product.name, quantity: qty(d(it.baseQuantity).mul(c.qtyPerUnit)), bundleOf: comps.isBundle ? it.variant.sku : null, bins: bins.map((b) => ({ location: b.location?.code ?? 'UNASSIGNED', batch: b.batch?.batchNumber, expiry: b.batch?.expiryDate, qty: b.quantity })) });
      }
    }
    rows.sort((a, b) => (a.bins[0]?.location ?? 'ZZZ').localeCompare(b.bins[0]?.location ?? 'ZZZ'));
    return { shipment: { id: s.id, number: s.number, order: s.salesOrder.number, customer: s.salesOrder.customer.companyName, address: s.shippingAddress }, rows };
  }

  async startPicking(userId: string, id: string) {
    return this.prisma.run(async (tx) => {
      const s = await tx.shipment.findUniqueOrThrow({ where: { id } });
      assertState('shipment', s.status, ['PENDING'], 'start picking');
      const r = await tx.shipment.update({ where: { id }, data: { status: 'PICKING', pickedById: userId } });
      await this.orders.refreshFulfilmentStatus(tx, s.salesOrderId, userId);
      return r;
    });
  }

  async pack(userId: string, id: string, input: { packageCount?: number; totalWeightKg?: number | string }) {
    return this.prisma.run(async (tx) => {
      const s = await tx.shipment.findUniqueOrThrow({ where: { id } });
      assertState('shipment', s.status, ['PENDING', 'PICKING'], 'pack');
      const r = await tx.shipment.update({ where: { id }, data: { status: 'PACKED', pickedAt: s.pickedAt ?? new Date(), packedById: userId, packedAt: new Date(), packageCount: input.packageCount, totalWeightKg: input.totalWeightKg !== undefined ? d(input.totalWeightKg) : undefined } });
      await this.orders.refreshFulfilmentStatus(tx, s.salesOrderId, userId);
      return r;
    });
  }

  async dispatch(userId: string, id: string, input: { carrier?: string; trackingNumber?: string; trackingUrl?: string; driverId?: string; vehicle?: string; shippingCost?: number | string; invoice?: boolean }) {
    return this.prisma.run(async (tx) => {
      const s = await tx.shipment.findUnique({ where: { id }, include: { items: { include: { salesOrderItem: true } }, salesOrder: true } });
      if (!s) throw notFound('Shipment', id);
      assertState('shipment', s.status, ['PENDING', 'PICKING', 'PACKED'], 'dispatch');
      if (s.deliveryMethod === 'THIRD_PARTY_SHIPPING' && !(input.carrier ?? s.carrier)) throw new BusinessRuleError('CARRIER_REQUIRED', 'Carrier is required for third-party shipping');
      if (s.deliveryMethod === 'LOCAL_DELIVERY' && !(input.driverId ?? s.driverId)) throw new BusinessRuleError('DRIVER_REQUIRED', 'Assign a driver for local delivery');

      let cogs = ZERO;
      for (const it of s.items) {
        const line = it.salesOrderItem;
        const q = d(it.baseQuantity);
        const { parts } = await this.reservations.components(tx, it.variantId);
        let lineCost = ZERO;
        for (const p of parts) {
          const compQty = qty(q.mul(p.qtyPerUnit));
          const covered = await this.reservations.consumeLine(tx, line.id, p.variantId, q, p.qtyPerUnit);
          const mv = await this.ledger.post(tx, {
            warehouseId: s.warehouseId, variantId: p.variantId, type: 'SALE_SHIPMENT', quantity: compQty.neg(), consumeReserved: covered,
            sourceType: 'SHIPMENT', sourceId: s.id, sourceLineId: it.id, userId, reason: s.salesOrder.number,
          });
          lineCost = lineCost.plus(mv.totalCost.abs());
        }
        cogs = cogs.plus(lineCost);
        await tx.shipmentItem.update({ where: { id: it.id }, data: { pickedBaseQty: q, unitCost: q.isZero() ? 0 : cost(lineCost.div(q)) } });
        await tx.salesOrderItem.update({ where: { id: line.id }, data: { shippedBaseQty: { increment: q }, reservedBaseQty: { decrement: Dec.min(q, d(line.reservedBaseQty)) } } });
      }
      const je = await this.posting.post(tx, {
        memo: `COGS for shipment ${s.number} (${s.salesOrder.number})`, sourceType: 'SHIPMENT', sourceId: s.id, userId,
        lines: [{ account: 'COGS', debit: cogs, customerId: s.salesOrder.customerId }, { account: 'INVENTORY', credit: cogs }],
      });
      await tx.shipment.update({
        where: { id }, data: {
          status: 'DISPATCHED', dispatchedById: userId, dispatchedAt: new Date(), journalEntryId: je?.id,
          carrier: input.carrier ?? s.carrier, trackingNumber: input.trackingNumber, trackingUrl: input.trackingUrl,
          driverId: input.driverId ?? s.driverId, vehicle: input.vehicle ?? s.vehicle,
          shippingCost: input.shippingCost !== undefined ? money(d(input.shippingCost)) : undefined,
          pickedAt: s.pickedAt ?? new Date(), packedAt: s.packedAt ?? new Date(),
        },
      });
      await this.orders.refreshFulfilmentStatus(tx, s.salesOrderId, userId);
      const invoice = input.invoice === false ? null : await this.billing.invoiceShipment(tx, s.id, userId);
      await this.audit.log(tx, { userId, action: 'shipment.dispatch', entityType: 'Shipment', entityId: id, metadata: { cogs, invoice: invoice?.number } });
      return { shipment: await tx.shipment.findUnique({ where: { id }, include: { items: true } }), invoice };
    }, { timeout: 60_000 });
  }

  async deliver(userId: string, id: string, input: { receivedByName?: string; proofOfDeliveryFileId?: string; deliveredAt?: string; notes?: string }) {
    return this.prisma.run(async (tx) => {
      const s = await tx.shipment.findUniqueOrThrow({ where: { id } });
      assertState('shipment', s.status, ['DISPATCHED', 'IN_TRANSIT'], 'confirm delivery of');
      if (s.deliveryMethod === 'LOCAL_DELIVERY' && !input.receivedByName && !input.proofOfDeliveryFileId)
        throw new BusinessRuleError('POD_REQUIRED', 'Local deliveries need a recipient name or proof-of-delivery photo/signature');
      const r = await tx.shipment.update({ where: { id }, data: { status: 'DELIVERED', deliveredAt: input.deliveredAt ? new Date(input.deliveredAt) : new Date(), receivedByName: input.receivedByName, proofOfDeliveryFileId: input.proofOfDeliveryFileId, deliveryNotes: input.notes ?? s.deliveryNotes } });
      await this.orders.refreshFulfilmentStatus(tx, s.salesOrderId, userId);
      await this.audit.log(tx, { userId, action: 'shipment.deliver', entityType: 'Shipment', entityId: id, metadata: input });
      return r;
    });
  }

  async cancel(userId: string, id: string) {
    return this.prisma.run(async (tx) => {
      const s = await tx.shipment.findUniqueOrThrow({ where: { id } });
      assertState('shipment', s.status, ['PENDING', 'PICKING', 'PACKED'], 'cancel');
      const r = await tx.shipment.update({ where: { id }, data: { status: 'CANCELLED' } });
      await this.orders.refreshFulfilmentStatus(tx, s.salesOrderId, userId);
      return r;
    });
  }
}
