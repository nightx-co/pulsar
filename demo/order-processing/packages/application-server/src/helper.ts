import { BATCH_ORDER, SINGLE_ORDER } from "./static";
import type { Order, OrderItem, ValidationResult } from "./types";

function validateItem(item : unknown, index : number) : { valid : true; data : OrderItem } | { valid : false; error : string } {
    if (!item || typeof item !== 'object') {
        return { valid: false, error: `items[${index}] must be an object` };
    }

    const entry = item as Record<string, unknown>;

    if (typeof entry.productId !== 'string' || entry.productId.trim() === '') {
        return { valid: false, error: `items[${index}].productId is required and must be a non-empty string` };
    }
    if (typeof entry.title !== 'string' || entry.title.trim() === '') {
        return { valid: false, error: `items[${index}].title is required and must be a non-empty string` };
    }
    if (typeof entry.quantity !== 'number' || !Number.isInteger(entry.quantity) || entry.quantity <= 0) {
        return { valid: false, error: `items[${index}].quantity must be a positive integer` };
    }

    const MAX_UNIT_PRICE_CENTS = 999_999_999_999; // NUMERIC(12, 2) max: 9,999,999,999.99

    function toExactCents(value: number): number | null {
        const normalized = Number(value.toFixed(12));
        const scaled = normalized * 100;
        const rounded = Math.round(scaled);
        return Math.abs(scaled - rounded) < 1e-9 ? rounded : null;
    }

    if (typeof entry.quantity !== 'number' || !Number.isSafeInteger(entry.quantity) || entry.quantity <= 0 || entry.quantity > 2_147_483_647) {
        return { valid: false, error: `items[${index}].quantity must be a positive integer` };
    }

    if (typeof entry.unitPrice !== 'number' || !Number.isFinite(entry.unitPrice) || entry.unitPrice < 0) {
        return { valid: false, error: `items[${index}].unitPrice must be a non-negative number` };
    }
    
    const unitPrice = entry.unitPrice;
    const unitPriceCents = toExactCents(unitPrice);

    if (unitPriceCents === null) {
        return { valid: false, error: `items[${index}].unitPrice must have at most 2 decimal places` };
    }

    if (unitPriceCents > MAX_UNIT_PRICE_CENTS) {
        return { valid: false, error: `items[${index}].unitPrice exceeds NUMERIC(12, 2) maximum` };
    }

    return {
        valid: true,
        data: {
            productId: entry.productId.trim(),
            title: entry.title.trim(),
            quantity: entry.quantity,
            unitPrice: entry.unitPrice as number,
        }
    }
}

export function validateOrder(body : unknown) : ValidationResult<Order> {
    if (!body || typeof body !== 'object') {
        return { valid: false, error: 'Request body must be a JSON object' };
    }

    const candidate = body as Record<string, unknown>;

    if (typeof candidate.orderId !== 'string' || candidate.orderId.trim() === '') {
        return { valid: false, error: 'orderId is required and must be a non-empty string' };
    }

    if (typeof candidate.customerEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate.customerEmail.trim())) {
        return { valid: false, error: 'customerEmail is required and must be a valid email address' };
    }

    if (!Array.isArray(candidate.items) || candidate.items.length === 0) {
        return { valid: false, error: 'items is required and must be a non-empty array' };
    }

    const items : OrderItem[] = [];
    
    for (let i = 0; i < candidate.items.length; i++) {
        const result = validateItem(candidate.items[i], i);
        if (!result.valid) {
            return { valid: false, error: result.error };
        }
        if (items.some((existing) => existing.productId === result.data.productId)) {
            return { valid: false, error: `items[${i}].productId must be unique` };
        }
        
        items.push(result.data);
    }

    return {
        valid: true,
        data: {
            orderId: candidate.orderId.trim(),
            customerEmail: candidate.customerEmail.trim(),
            items,
        }
    }
}

export function validateOrdersBatch(body : unknown) : ValidationResult<Order[]> {
    if (!body || typeof body !== 'object') {
        return { valid: false, error: 'Request body must be a JSON object' };
    }

    const candidate = body as Record<string, unknown>;

    if (!Array.isArray(candidate.orders) || candidate.orders.length === 0) {
        return { valid: false, error: 'orders is required and must be a non-empty array' };
    }

    const validated : Order[] = [];
    for (let i = 0; i < candidate.orders.length; i++) {
        const result = validateOrder(candidate.orders[i]);
        if (!result.valid) {
            return { valid: false, error: `orders[${i}]: ${result.error}` };
        }
        validated.push(result.data);
    }

    return { valid: true, data: validated };
}

export function createDemoSingleOrder() : Order {
    return SINGLE_ORDER;
}

export function createDemoBatchOrders() : Order[] {
    return BATCH_ORDER;
}