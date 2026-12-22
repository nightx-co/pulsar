export interface OrderItem {
    productId: string;
    title: string;
    quantity: number;
    unitPrice: number;
}

export interface Order {
    orderId: string;
    customerEmail: string;
    items: OrderItem[];
}

export interface OrdersBatchBody {
    orders: Order[];
}

export type ValidationResult<T> =
    | { valid: true; data: T }
    | { valid: false; error: string };

// What the consumer receives as job.data.message
export interface OrderJobPayload {
    mode: 'single' | 'batch';
    index?: number;
    order: Order;
}

export interface OrderQueueMessage {
    type: 'order_processing';
    job_id: string;
    payload: OrderJobPayload;
    created_at: string;
}