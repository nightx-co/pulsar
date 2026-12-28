import { Worker, shutdownListener } from "@nightx.co/pulsar-client";
import { unifiedStorage } from "./lib/storage";
import { configDotenv } from "dotenv";
import { fetchFileBody } from "./helpers/fetch-file-body";
import { s3 } from "./lib/s3";
import { zipFile } from "./helpers/zip";
import { uploadZipFileToBucket } from "./helpers/upload-to-bucket";
import { fileOperation } from "./helpers/file-progress";
configDotenv();

if(!process.env.PULSAR_API_KEY) throw new Error(`PULSAR_API_KEY is required. please set PULSAR_API_KEY in your .env`);

export type Job = {
    key : string;
    name : string;
    prefix : string;
    bucketKey : string;
}

const worker = new Worker<Job>('file-zipper',
    async (job) => {
        const { bucketKey, key } = job.data;

        const started = Date.now();
        console.log(`[worker] START ${bucketKey}/${key}`);

        await fileOperation.processing(key);

        try {
            const rawBytes = await fetchFileBody(s3, bucketKey, key);

            await fileOperation.progress(key, 40);

            const zipResult = await zipFile(rawBytes, bucketKey, key);
            
            if(zipResult.status == "skipped") {
                const durationMs = Date.now() - started;
                await fileOperation.failed(key, durationMs, `already compressed`);
                job.ack(true);
                return;
            }
            
            await fileOperation.progress(key, 80);

            const zipped = zipResult.file;

            await uploadZipFileToBucket(zipped);
            const durationMs = Date.now() - started;

            await fileOperation.complete(key, zipped.outBlobKey, durationMs);

            console.log(`✅ Zipped ${bucketKey}/${key} -> ${zipped.outBlobKey} (${zipped.compressed.byteLength} bytes) in ${durationMs}ms`);
            job.ack(true);
        }
        catch (err) {
            const durationMs = Date.now() - started;
            await fileOperation.failed(key, durationMs, err);

            console.error(`❌ Failed ${bucketKey}/${key} after ${durationMs}ms:`, err);
            job.ack(false);
        }
    },
    { apiKey : process.env.PULSAR_API_KEY as string, storage : unifiedStorage, wsConnectionString : 'ws://localhost:5000', logger : console, concurrency : 1 }
)

shutdownListener(worker);