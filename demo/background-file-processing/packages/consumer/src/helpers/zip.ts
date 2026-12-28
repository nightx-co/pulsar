import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { ZippedFile } from './upload-to-bucket.js';

const COMPRESSED_EXTENSIONS = new Set([
    'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'br', 'zst', 'lz', 'lzma',
])
export type ZipResult =
    | { status : 'compressed'; file : ZippedFile }
    | { status : 'skipped'; reason : 'already_compressed'; key : string };

export async function zipFile(rawBytes : Uint8Array<ArrayBufferLike>, bucketKey : string, key : string) : Promise<ZipResult> {
    if (rawBytes.byteLength === 0) throw new Error(`Empty file: ${key}`);

    const ext = key.split('.').pop()?.toLowerCase() ?? '';
    if (COMPRESSED_EXTENSIONS.has(ext)) {
        console.log(`[worker] SKIPPED already compressed: ${key}`);
        return { status: 'skipped', reason: 'already_compressed', key };
    }

    const sha256 = createHash('sha256').update(rawBytes).digest('hex');

    const started = Date.now();
    const compressed = gzipSync(Buffer.from(rawBytes));
    const durationMs = Date.now() - started;
    const outBlobKey = `processed/${key}.gz`;
    const outMetaKey = `processed/${key}.json`;

    console.log(`[worker] DONE ${outBlobKey} (${rawBytes.byteLength}B -> ${compressed.byteLength}B) in ${durationMs}ms`);

    return {
        status: 'compressed',
        file: {
            compressed,
            outBlobKey,
            outMetaKey,
            bucketKey,
            key,
            byteLength: rawBytes.length,
            originalHash: sha256,
        }
    }
}