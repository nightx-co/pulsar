import { s3ConnectionURI } from "../../../infrastructure/lib/infra.js"
import { S3Client } from '@aws-sdk/client-s3';
import { configDotenv } from 'dotenv';
configDotenv();

const endpoint = s3ConnectionURI;
const accessKeyId = "bfp";
const secretAccessKey = 'test'

export const s3 = new S3Client({
    region: 'us-east-1',
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey }
})