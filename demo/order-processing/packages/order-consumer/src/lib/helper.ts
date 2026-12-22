import { randomUUID } from 'node:crypto';
import type { OrderItem } from '../types';

export function calculateOrderTotal(items: OrderItem[]): number {
    return Number(items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0).toFixed(2));
}

export function generateDemoTrackingNumber() {
    return `TRK-${randomUUID().slice(0, 8).toUpperCase()}`;
}