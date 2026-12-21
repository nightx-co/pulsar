import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { worker } from "./setup";

export const handler = async (event : APIGatewayProxyEvent) : Promise<APIGatewayProxyResult> => {

    const response = await worker.handle(event as any,
        async (job) => {
            job.ack(true);
        }
    )

    if(response) {
        return {
            statusCode : response.status,
            headers : { "Content-Type": "application/json" },
            body: JSON.stringify({ message: response.message }),
        }
    }

    return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Not Found" }),
    }
}