# Order Processing Demo

This demo showcases a typical e-commerce order processing system built around Pulsar.

In a conventional order processing workflow an application receives incoming orders and places them into a queue for asynchronous processing. A dedicated consumer picks up these orders and executes the required business logic such as validating orders, updating inventory, processing payments or triggering other downstream operations.

In this demo **Pulsar acts as the messaging and polling engine** managing the flow of orders between the application and its consumers. Instead of processing every order synchronously within the application we delegate the work to background consumers through Pulsar.

The goal is to demonstrate how Pulsar can be used to build reliable, asynchronous, event-driven processing workflows using order processing as a practical example.

### Why Bun?

Throughout most of the examples and demos, we're using **Bun** as our JavaScript runtime. This isn't because Pulsar has any special dependency on Bun or requires it to function. It's simply a matter of developer preference.

We prefer Bun because it's lightweight, straightforward to set up, and requires relatively little configuration and maintenance compared to some alternative JavaScript runtimes and tooling.

However, **using Bun is entirely optional**. Pulsar is designed to be multi-runtime, meaning you're not restricted to Bun and can run or deploy your applications using other supported JavaScript runtimes, such as Node.js and Deno.

The examples use Bun simply to keep things consistent and make the development experience easier. Feel free to adapt the setup to whichever runtime best fits your project and infrastructure.