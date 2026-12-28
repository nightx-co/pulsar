# File Consumer

The consumer is responsible for receiving and processing incoming file jobs from the `pgmq` queue via Pulsar.

In this demo, the consumer acts as a background worker that continuously listens for incoming file messages, picks them up, and executes the file compression workflow independently of the application that uploaded them.

### What Does the Consumer Do?

When a new file job arrives, the consumer performs the following operations:

1. **Consume Job:** Receive a file job message from Pulsar.
2. **Fetch File:** Download the file from S3.
3. **Validate File:** Skip already-compressed files (zip, gz, 7z, ...).
4. **Compress File:** Gzip the file contents.
5. **Upload Result:** Store the compressed file back to S3.
6. **Update Status:** Record status, progress, timing, and result in PostgreSQL.
7. **Acknowledge Message:** Acknowledge successfully processed messages.

Files can transition through states such as `queued`, `processing`, `completed`, or `failed`.

### Purpose of This Demo

The purpose of this consumer is to demonstrate how Pulsar can decouple file upload from file processing.

Rather than forcing the application to perform compression synchronously, it can upload a file to S3 and enqueue a job to pgmq, letting Pulsar dispatch it to an independent consumer, which handles the workload in the background.
