// ──────────────────────────────────────────────
// PNG Character Card Parser
// Extracts JSON from tEXt/iTXt chunks with key "chara" or "ccv3"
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
