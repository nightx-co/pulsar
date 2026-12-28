# Background File Processing Demo

This demo showcases an asynchronous background file processing workflow built around Pulsar.

In a conventional file processing workflow an application receives uploaded files and places them into a queue for asynchronous processing. A dedicated consumer picks up these jobs and executes the required work such as validating files, compressing/archiving them, uploading results to S3, and recording completion status.

In this demo the application uploads files to an S3 bucket and enqueues a job into PGMQ, while **Pulsar acts as the polling and orchestration engine** that dispatches them to background consumers. The actual compression (zipping) happens on the consumer side.

The goal is to demonstrate how Pulsar can be used to build reliable, asynchronous, event-driven file processing workflows using background file compression as a practical example.

### Why Bun?

Throughout most of the examples and demos, we're using **Bun** as our JavaScript runtime. This isn't because Pulsar has any special dependency on Bun or requires it to function. It's simply a matter of developer preference.

We prefer Bun because it's lightweight, straightforward to set up, and requires relatively little configuration and maintenance compared to some alternative JavaScript runtimes and tooling.

However, **using Bun is entirely optional**. Pulsar is designed to be multi-runtime, meaning you're not restricted to Bun and can run or deploy your applications using other supported JavaScript runtimes, such as Node.js and Deno.

The examples use Bun simply to keep things consistent and make the development experience easier. Feel free to adapt the setup to whichever runtime best fits your project and infrastructure.
