// Util func.

export function normalizeQueueName(name : string) : string {
    const normalized = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')   // spaces, hyphens, anything else -> _
        .replace(/_+/g, '_')            // collapse repeats
        .replace(/^_+|_+$/g, '');       // trim edges

    if (!normalized) throw new Error(`Invalid queue name: "${name}"`);
    if (/^[0-9]/.test(normalized)) return `q_${normalized}`; // optional, see below
    return normalized;
}