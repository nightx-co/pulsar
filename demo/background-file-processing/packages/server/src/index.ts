import fs from "node:fs/promises";
import express from 'express';
import fileUpload, { UploadedFile } from 'express-fileupload';
import { shutdownManager } from './utils/shutdown.js';
import { sql } from './lib/postgres.js';
import { uploadFileToBucket } from './helpers/upload-file-to-bucket.js';
import { _Object, DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { ensureBucketExists } from "./helpers/ensure-bucket.js";
import { enqueueJob } from "./helpers/enqueue-job.js";
import { s3 } from "./lib/s3.js";
import { purgeQueue } from "./helpers/clear-jobs.js";
import type { Express, Request, Response } from 'express';

const app : Express = express();
const port = 3000;

let bucketCreated : boolean = false;

app.use(express.json());
app.use(fileUpload());

const bucket = "process-bucket";
const ensureBucket = async () => !bucketCreated ? bucketCreated = await ensureBucketExists(s3, bucket) : null;

ensureBucket();

app.post('/upload', async (req : Request, res : Response) => {
    try {
        const files = Object.values(req?.files ?? {}).flat() as UploadedFile[];

        for (const { data, name, mimetype: contentType, tempFilePath } of files) {
            const body = tempFilePath ? await fs.readFile(tempFilePath) : data;

            const file = { body, name, contentType };

            const meta = await uploadFileToBucket(bucket, file);

            await sql`
                INSERT INTO files (file_id, file_name, mime_type, size_bytes, status, progress)
                VALUES (${meta.key}, ${name}, ${contentType ?? 'application/octet-stream'}, ${body.byteLength}, 'queued', 0)
                ON CONFLICT (file_id) DO NOTHING
            `;

            await enqueueJob(bucket, meta);
        }

        res.status(200).json({
            message: `Success`,
        })
    }
    catch (err) {
        console.error('Failed to trigger order route from /template:', err);
        res.status(500).json({ error: 'Failed to dispatch demo template' });
    }
})

app.post('/reset', async (_ : Request, res : Response) => {
    try {
        await purgeQueue();
        await sql`TRUNCATE TABLE files`;

        const keys : string[] = [];
        let continuationToken : string | undefined;

        do {
            const response = await s3.send(
                new ListObjectsV2Command({
                    Bucket: bucket,
                    ContinuationToken: continuationToken,
                })
            )

            if (response.Contents) {
                for (const obj of response.Contents) {
                    if (obj.Key) {
                        keys.push(obj.Key);
                    }
                }
            }

            continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
        }
        
        while (continuationToken);

        let deletedCount = 0;

        for (let i = 0; i < keys.length; i += 1000) {
            const batch = keys.slice(i, i + 1000).map((Key) => ({ Key }));

            const result = await s3.send(
                new DeleteObjectsCommand({
                    Bucket: bucket,
                    Delete: {
                        Objects: batch,
                        Quiet: true,
                    },
                })
            )

            deletedCount += batch.length - (result.Errors?.length ?? 0);

            if (result.Errors?.length) {
                console.error('Some S3 objects failed to delete:', result.Errors);
            }
        }

        res.status(200).json({
            message: 'Bucket reset complete',
            deletedCount,
        })
    }
    catch (err) {
        console.error('Failed to reset bucket:', err);
        res.status(500).json({ error: 'Failed to reset bucket' });
    }
})

app.get('/stat', async (_, res: Response) => {
    try {
        async function listPrefixKeys(prefix : string) : Promise<string[]> {
            const files : _Object[] = [];
            let continuationToken : string | undefined;

            do {
                const response = await s3.send(
                    new ListObjectsV2Command({
                        Bucket: bucket,
                        Prefix: prefix,
                        ContinuationToken: continuationToken,
                    })
                )

                if (response.Contents) {
                    files.push(...response.Contents);
                }

                continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
            }

            while (continuationToken);

            return files.map((obj) => obj.Key).filter((key) : key is string => Boolean(key && key !== prefix));
        }

        const incomingPrefix = 'incoming/';
        const processedPrefix = 'processed/';

        const [incomingFiles, processedFiles] = await Promise.all([
            listPrefixKeys(incomingPrefix),
            listPrefixKeys(processedPrefix),
        ])

        res.status(200).json({
            summary: {
                total: incomingFiles.length + processedFiles.length,
                incomingCount: incomingFiles.length,
                processedCount: processedFiles.length,
            },
            incoming: {
                prefix: incomingPrefix,
                count: incomingFiles.length,
                files: incomingFiles,
            },
            processed: {
                prefix: processedPrefix,
                count: processedFiles.length,
                files: processedFiles,
            },
        })
    }
    catch (err) {
        console.error('Failed to list S3 objects under incoming and processed prefixes:', err);
        res.status(500).json({ error: 'Failed to list files from S3' });
    }
})

const server = app.listen(port, () => {
    console.log(`Example application server listening on port ${port}`);
})

shutdownManager(server, sql);