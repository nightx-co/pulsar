import { PutObjectCommand } from "@aws-sdk/client-s3";
import { s3 } from "../lib/s3.js";

export type UploadInput = {
    name : string;
    body : Buffer | Uint8Array;
    contentType? : string;
}

export const uploadFileToBucket = async (bucket : string, { body, name, contentType } : UploadInput) => {
    const prefix = 'incoming';
    const key = `${prefix}/${name}`;

    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType ?? "application/octet-stream",
    }))

    return { key, prefix, name};
}