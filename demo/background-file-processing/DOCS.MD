# Background File Processing Console Guide

## 1. Start the Services

Run the boot script to start all servers:

```bash
npm run dev
```

Wait until all services finish booting.

## 2. Upload a File

Trigger file processing with `curl`:

```bash
curl -X POST "http://localhost:3000/upload" -F "file=@/path/to/file.txt"
```

You can upload multiple files in a single request:

```bash
curl -X POST "http://localhost:3000/upload" -F "file1=@a.txt" -F "file2=@b.txt"
```

### Expected Response

```json
{ "message": "Success" }
```

## 3. Check Processing Status

```bash
curl "http://localhost:3000/stat"
```

Returns counts and object keys under the `incoming/` and `processed/` S3 prefixes; each processed input produces a gzip object and a JSON metadata object.

## 4. Reset Bucket

```bash
curl -X POST "http://localhost:3000/reset"
```

Clears all S3 objects and the queue.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| POST | /upload | Upload one or more files for async zipping |
| GET | /stat | List incoming and processed files |
| POST | /reset | Purge queue and S3 bucket |
