import { PutObjectCommand } from "@aws-sdk/client-s3";
import { s3 } from "../lib/s3";

export type ZippedFile = {
    bucketKey : string;
    outBlobKey : string;
    outMetaKey : string;
    key : string;
    byteLength : number;
    compressed : Buffer<ArrayBuffer>,
    originalHash : string;
}

export async function uploadZipFileToBucket({ bucketKey, compressed, outBlobKey, byteLength, key, outMetaKey, originalHash } : ZippedFile) {
    const startTime = Date.now();

    console.log(`⚙️ Uploading ${bucketKey}/${outBlobKey} and ${outMetaKey}...`);
    
    await s3.send(
        new PutObjectCommand({
            Bucket: bucketKey,
            Key: outBlobKey,
            Body: compressed,
            ContentType: 'application/gzip',
        })
    )

    await s3.send(
        new PutObjectCommand({
            Bucket: bucketKey,
            Key: outMetaKey,
            Body: JSON.stringify({
                sourceKey: key,
                artifactKey: outBlobKey,
                rawBytes: byteLength,
                compressedBytes: compressed.byteLength,
                sha256 : originalHash,
                processedAt: new Date().toISOString(),
            }),
            ContentType: 'application/json',
        })
    )

    console.log(`✅ Uploaded ${bucketKey}/${outBlobKey} and ${outMetaKey} (${compressed.byteLength} bytes) in ${Date.now() - startTime}ms`);
}