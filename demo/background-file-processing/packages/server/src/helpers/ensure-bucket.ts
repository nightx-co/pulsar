import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

export async function ensureBucketExists(s3 : S3Client, bucketName : string) : Promise<boolean> {
    try {
        await s3.send(new HeadBucketCommand({ Bucket: bucketName }));
        return true;
    }
    catch (err : any) {
        const status = err?.$metadata?.httpStatusCode;
        const code = err?.name ?? err?.Code;
    
        if (status === 404 || code === "NotFound" || code === "NoSuchBucket") {
            await s3.send(new CreateBucketCommand({ Bucket: bucketName }));
            return false;
        }
        throw err;
    }
}