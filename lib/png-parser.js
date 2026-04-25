// ──────────────────────────────────────────────
// PNG Character Card Parser & Writer
// Extracts/embeds JSON from/into tEXt chunks with key "chara"
// Supports V2 and V3 character card specs
// Ported from marinara-engine's png-parser.ts
// ──────────────────────────────────────────────

const CHARA_KEYWORDS = new Set(['ccv3', 'chara']);

/**
 * Find the first null byte in a Uint8Array starting from `from`.
 * @param {Uint8Array} data
 * @param {number} from
 * @returns {number}
 */
function findNull(data, from) {
    for (let i = from; i < data.length; i++) {
        if (data[i] === 0) return i;
    }
    return -1;
}

/**
 * Convert a File/Blob to a base64 data URL.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

/**
 * CRC32 lookup table and function for PNG chunk validation.
 */
const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c;
    }
    return table;
})();

/**
 * Compute CRC32 over a Uint8Array.
 * @param {Uint8Array} data
 * @returns {number}
 */
function crc32(data) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < data.length; i++) {
        crc = crcTable[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Encode a string to UTF-8 bytes, then base64-encode for PNG tEXt embedding.
 * @param {string} str
 * @returns {string}
 */
function utf8ToBase64(str) {
    const utf8Bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < utf8Bytes.length; i++) {
        binary += String.fromCharCode(utf8Bytes[i]);
    }
    return btoa(binary);
}

/**
 * Create a PNG tEXt chunk with the given keyword and text.
 * Format: length(4) + "tEXt"(4) + keyword + \0 + text + CRC(4)
 * @param {string} keyword - Chunk keyword (e.g., "chara")
 * @param {string} text - Text content (base64-encoded JSON)
 * @returns {Uint8Array}
 */
function createTEXtChunk(keyword, text) {
    const keywordBytes = new TextEncoder().encode(keyword);
    const textBytes = new TextEncoder().encode(text);
    // chunk data = keyword + null separator + text
    const dataLength = keywordBytes.length + 1 + textBytes.length;

    const chunk = new Uint8Array(4 + 4 + dataLength + 4); // length + type + data + crc
    const view = new DataView(chunk.buffer);

    // Length (4 bytes, big-endian)
    view.setUint32(0, dataLength, false);

    // Type: "tEXt"
    chunk[4] = 0x74; // t
    chunk[5] = 0x45; // E
    chunk[6] = 0x58; // X
    chunk[7] = 0x74; // t

    // Keyword
    chunk.set(keywordBytes, 8);

    // Null separator
    chunk[8 + keywordBytes.length] = 0;

    // Text
    chunk.set(textBytes, 8 + keywordBytes.length + 1);

    // CRC over type + data
    const crcData = chunk.slice(4, 4 + 4 + dataLength);
    const crcValue = crc32(crcData);
    view.setUint32(4 + 4 + dataLength, crcValue, false);

    return chunk;
}

/**
 * Embed character card JSON into a PNG image as a tEXt chunk with keyword "chara".
 * If the PNG already has a "chara" chunk, it is replaced.
 * The tEXt chunk is inserted just before the IEND chunk.
 *
 * @param {Blob} imageBlob - PNG image blob
 * @param {object} cardJson - Character card V2 JSON object
 * @returns {Promise<Blob>} - New PNG blob with embedded character data
 */
export async function writePngCharacterCard(imageBlob, cardJson) {
    const buffer = await imageBlob.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    // Verify PNG signature
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    for (let i = 0; i < 8; i++) {
        if (bytes[i] !== signature[i]) {
            throw new Error('Not a valid PNG file');
        }
    }

    // Parse all chunks, remove existing "chara" tEXt chunks, find IEND position
    const chunks = [];
    let offset = 8;
    let iendChunk = null;

    while (offset < bytes.length) {
        const chunkStart = offset;
        const length =
            (bytes[offset] << 24) |
            (bytes[offset + 1] << 16) |
            (bytes[offset + 2] << 8) |
            bytes[offset + 3];
        offset += 4;

        const type = String.fromCharCode(
            bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3],
        );
        offset += 4;

        const chunkEnd = offset + length + 4; // data + crc
        const chunkBytes = bytes.slice(chunkStart, chunkEnd);

        if (type === 'IEND') {
            iendChunk = chunkBytes;
        } else if (type === 'tEXt') {
            // Check if this is a "chara" chunk — skip it (we'll add our own)
            const chunkData = bytes.slice(offset, offset + length);
            const nullIdx = findNull(chunkData, 0);
            if (nullIdx > 0) {
                const keyword = new TextDecoder().decode(chunkData.slice(0, nullIdx));
                if (keyword === 'chara') {
                    offset = chunkEnd - 8; // skip to after CRC (offset already past type)
                    offset = chunkEnd;
                    continue;
                }
            }
            chunks.push(chunkBytes);
        } else {
            chunks.push(chunkBytes);
        }

        offset = chunkEnd;
        if (type === 'IEND') break;
    }

    // Build the new tEXt chunk with "chara" keyword
    const jsonString = JSON.stringify(cardJson);
    const base64Data = utf8ToBase64(jsonString);
    const charaChunk = createTEXtChunk('chara', base64Data);

    // Reassemble: signature + all chunks (minus old chara) + new chara chunk + IEND
    const signatureBytes = bytes.slice(0, 8);
    const parts = [signatureBytes, ...chunks, charaChunk];
    if (iendChunk) {
        parts.push(iendChunk);
    }

    // Calculate total size
    let totalSize = 0;
    for (const part of parts) totalSize += part.length;

    const result = new Uint8Array(totalSize);
    let pos = 0;
    for (const part of parts) {
        result.set(part, pos);
        pos += part.length;
    }

    return new Blob([result], { type: 'image/png' });
}

/**
 * Create a minimal 1x1 transparent PNG image.
 * Used as a fallback when no avatar is available.
 * @returns {Uint8Array}
 */
export function createMinimalPng() {
    // Minimal valid 1x1 transparent PNG
    return new Uint8Array([
        137, 80, 78, 71, 13, 10, 26, 10, // PNG signature
        0, 0, 0, 13, 73, 72, 68, 82, // IHDR length + type
        0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, // 1x1, RGBA
        31, 21, 196, 137, // IHDR CRC
        0, 0, 0, 10, 73, 68, 65, 84, // IDAT length + type
        120, 156, 98, 0, 0, 0, 2, 0, 1, // zlib compressed empty
        115, 117, 1, 24, // IDAT CRC — recalculated below
        0, 0, 0, 0, 73, 69, 78, 68, // IEND length + type
        174, 66, 96, 130, // IEND CRC
    ]);
}

/**
 * Reads a PNG file's text chunks and extracts character card JSON.
 * Checks for V3 "ccv3" keyword first, then falls back to V2 "chara".
 * Supports both tEXt and iTXt chunk types.
 *
 * @param {Blob} blob - PNG blob
 * @returns {Promise<{json: object, imageDataUrl: string}>}
 */
export async function parsePngCharacterCard(blob) {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    // Verify PNG signature
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    for (let i = 0; i < 8; i++) {
        if (bytes[i] !== signature[i]) {
            throw new Error('Not a valid PNG file');
        }
    }

    // Collect character data from all matching chunks; prefer "ccv3" over "chara"
    const found = new Map();

    let offset = 8; // skip signature
    while (offset < bytes.length) {
        // Read chunk length (4 bytes, big-endian)
        const length =
            (bytes[offset] << 24) |
            (bytes[offset + 1] << 16) |
            (bytes[offset + 2] << 8) |
            bytes[offset + 3];
        offset += 4;

        // Read chunk type (4 bytes)
        const type = String.fromCharCode(
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        );
        offset += 4;

        const chunkData = bytes.slice(offset, offset + length);

        if (type === 'tEXt') {
            // tEXt chunk: keyword\0text
            const nullIdx = findNull(chunkData, 0);
            if (nullIdx > 0) {
                const keyword = new TextDecoder().decode(chunkData.slice(0, nullIdx));
                if (CHARA_KEYWORDS.has(keyword) && !found.has(keyword)) {
                    const textData = new TextDecoder().decode(chunkData.slice(nullIdx + 1));
                    // Decode base64 → bytes → UTF-8
                    const raw = atob(textData);
                    const utf8Bytes = new Uint8Array(raw.length);
                    for (let i = 0; i < raw.length; i++) utf8Bytes[i] = raw.charCodeAt(i);
                    const jsonStr = new TextDecoder().decode(utf8Bytes);
                    found.set(keyword, JSON.parse(jsonStr));
                }
            }
        } else if (type === 'iTXt') {
            // iTXt chunk: keyword\0 compressionFlag compressionMethod languageTag\0 translatedKeyword\0 text
            const nullIdx = findNull(chunkData, 0);
            if (nullIdx > 0) {
                const keyword = new TextDecoder().decode(chunkData.slice(0, nullIdx));
                if (CHARA_KEYWORDS.has(keyword) && !found.has(keyword)) {
                    const compressionFlag = chunkData[nullIdx + 1];
                    const langEnd = findNull(chunkData, nullIdx + 3);
                    if (langEnd >= 0) {
                        const transEnd = findNull(chunkData, langEnd + 1);
                        if (transEnd >= 0) {
                            const textBytes = chunkData.slice(transEnd + 1);
                            if (compressionFlag === 0) {
                                const text = new TextDecoder().decode(textBytes);
                                try {
                                    found.set(keyword, JSON.parse(text));
                                } catch {
                                    const raw2 = atob(text);
                                    const utf8Bytes2 = new Uint8Array(raw2.length);
                                    for (let i = 0; i < raw2.length; i++)
                                        utf8Bytes2[i] = raw2.charCodeAt(i);
                                    const decoded = new TextDecoder().decode(utf8Bytes2);
                                    found.set(keyword, JSON.parse(decoded));
                                }
                            }
                        }
                    }
                }
            }
        }

        // Skip chunk data + 4-byte CRC
        offset += length + 4;

        // Safety: stop at IEND
        if (type === 'IEND') break;
    }

    // Prefer ccv3 (V3) over chara (V2)
    const json = found.get('ccv3') ?? found.get('chara');
    if (!json) {
        throw new Error('No character data found in PNG');
    }

    const imageDataUrl = await blobToDataUrl(blob);
    return { json, imageDataUrl };
}
