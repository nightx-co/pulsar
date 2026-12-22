# Order Consumer

The consumer is responsible for receiving and processing incoming orders published through Pulsar.

In this demo, the consumer acts as a background worker that continuously listens for incoming order messages, picks them up, and executes the order processing workflow independently of the application that created them.

### What Does the Consumer Do?

When a new order arrives, the consumer performs the following operations:

1. **Consume Order:** Receive an order message from Pulsar.
2. **Validate Order:** Verify the order details and ensure the required information is present.
3. **Process Order:** Execute the order processing logic, simulating the fulfillment workflow.
4. **Update Order Status:** Persist the processing progress and final order status in PostgreSQL.
5. **Acknowledge Message:** Acknowledge successfully processed messages so they are not unnecessarily processed again.

Orders can transition through different states, such as `PENDING`, `PROCESSING`, `COMPLETED`, or `FAILED`, depending on the outcome of the processing workflow.

### Purpose of This Demo

The purpose of this consumer is to demonstrate how Pulsar can decouple order creation from order processing.

Rather than forcing the application to perform all operations synchronously, it can publish an order to pgmq and let Pulsar dispatch to an independent consumer handle the workload in the background.

This approach allows processing workloads to scale independently of the application and provides a foundation for building more sophisticated asynchronous workflows.