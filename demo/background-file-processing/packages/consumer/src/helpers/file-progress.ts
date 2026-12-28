import { sql } from "../lib/postgres";

export const fileOperation = {
    add : async (fileId : string, fileName : string, contentType : string, byteLength : number) => {
        await sql`
            INSERT INTO files (file_id, file_name, mime_type, size_bytes, status, progress)
            VALUES (${fileId}, ${fileName}, ${contentType ?? 'application/octet-stream'}, ${byteLength}, 'queued', 0)
            ON CONFLICT (file_id) DO NOTHING
        `;
    },
    processing : async (fileId : string) => sql`UPDATE files SET status='processing', progress=10, started_at=NOW() WHERE file_id=${fileId}`,
    progress : async (fileId : string, progress : number) => sql`UPDATE files SET progress=${progress} WHERE file_id=${fileId}`,
    complete : async (fileId : string, outBlobKey : string, durationMs : number) => {
        await sql`
            UPDATE files
            SET status='completed', progress=100, finished_at=NOW(), duration_ms=${durationMs}, result_key=${outBlobKey}
            WHERE file_id=${fileId}
        `;
    },
    failed : async (fileId : string, durationMs : number, err : any) => {
        await sql`
            UPDATE files
            SET status='failed', progress=0, finished_at=NOW(), duration_ms=${durationMs}, error=${String(err)}
            WHERE file_id=${fileId}
        `;
    },
    remove : async (fileId : string) => sql`DELETE FROM files WHERE file_id=${fileId}`
}