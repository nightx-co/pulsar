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
    if (typeof entry.unitPrice !== 'number' || !Number.isFinite(entry.unitPrice) || entry.unitPrice < 0) {
        return { valid: false, error: `items[${index}].unitPrice must be a non-negative number` };
    }

    return {
        valid: true,
        data: {
            productId: entry.productId.trim(),
            title: entry.title.trim(),
            quantity: entry.quantity,
            unitPrice: entry.unitPrice,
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

    if (typeof candidate.customerEmail !== 'string' || !candidate.customerEmail.includes('@')) {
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