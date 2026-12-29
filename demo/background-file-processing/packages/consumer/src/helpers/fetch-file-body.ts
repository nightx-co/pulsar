import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

export async function fetchFileBody(s3 : S3Client, bucketKey : string, key : string) : Promise<Uint8Array<ArrayBufferLike>> {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucketKey, Key: key }));
    if (!res.Body) throw new Error(`Missing body for ${bucketKey}/${key}`);

    const rawBytes = await res.Body.transformToByteArray();

    if (rawBytes.byteLength === 0) throw new Error(`Empty file: ${key}`);

    return rawBytes;
}