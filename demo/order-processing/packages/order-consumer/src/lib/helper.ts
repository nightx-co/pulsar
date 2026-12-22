import { randomUUID } from 'node:crypto';
import type { OrderItem } from '../types';

export function calculateOrderTotal(items: OrderItem[]): number {
    const totalCents = items.reduce((sumCents, item) => {
        const unitPriceCents = Math.round(item.unitPrice * 100);
        return sumCents + Math.round(item.quantity * unitPriceCents);
    }, 0)

    return totalCents / 100;
}

export function normalizeUnitPrice(unitPrice: number): number {
    return Math.round(unitPrice * 100) / 100;
}

export function generateDemoTrackingNumber() {
    return `TRK-${randomUUID().slice(0, 8).toUpperCase()}`;
}