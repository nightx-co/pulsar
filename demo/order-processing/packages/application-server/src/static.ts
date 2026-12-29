import type { Order } from "./types";

export const SINGLE_ORDER: Order = {
    orderId: "ord_demo_001",
    customerEmail: "demo@example.com",
    items: [
        { productId: "sku-keyboard", title: "Mechanical Keyboard", quantity: 1, unitPrice: 89.99 },
        { productId: "sku-mouse", title: "Wireless Mouse", quantity: 2, unitPrice: 24.5 },
    ],
}

export const BATCH_ORDER: Order[] = [
    {
        orderId: "ord_batch_001",
        customerEmail: "alice@example.com",
        items: [
            { productId: "sku-monitor", title: "27in Monitor", quantity: 1, unitPrice: 249.0 },
        ],
    },
    {
        orderId: "ord_batch_002",
        customerEmail: "bob@example.com",
        items: [
            { productId: "sku-headset", title: "USB Headset", quantity: 1, unitPrice: 59.99 },
            { productId: "sku-webcam", title: "HD Webcam", quantity: 1, unitPrice: 39.99 },
        ],
    },
    {
        orderId: "ord_batch_003",
        customerEmail: "carol@example.com",
        items: [
            { productId: "sku-cable", title: "USB-C Cable", quantity: 3, unitPrice: 9.99 },
        ],
    },
]