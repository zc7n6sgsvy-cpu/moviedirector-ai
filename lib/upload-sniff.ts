/**
 * Magic-byte signature checks for uploaded images, videos, and audio.
 * Rejects renamed executables, HTML, SVG scripts, or arbitrary binaries.
 */

export type SniffedMediaKind =
  | 'image/png'
  | 'image/jpeg'
  | 'image/gif'
  | 'image/webp'
  | 'video/mp4'
  | 'video/quicktime'
  | 'video/webm'
  | 'audio/mpeg'
  | 'audio/wav'
  | 'audio/mp4';

export function sniffMediaContentType(bytes: Uint8Array): SniffedMediaKind | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  // RIFF container: WEBP or WAVE
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return 'image/webp';
    }
    if (bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) {
      return 'audio/wav';
    }
  }

  // WebM / Matroska: 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'video/webm';
  }

  // ISO BMFF (MP4 / MOV / M4A): "ftyp" at bytes 4..7
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
    return 'video/mp4';
  }

  // MP3: ID3 tag or MPEG sync frame (FF FB / FF F3 / FF F2 / FF E0..FF)
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return 'audio/mpeg';
  }
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) {
    return 'audio/mpeg';
  }

  return null;
}

export function mediaFamiliesMatch(sniffed: SniffedMediaKind, declaredMime: string): boolean {
  if (!declaredMime || declaredMime === 'application/octet-stream') return true;
  const declared = declaredMime.toLowerCase();
  if (declared === sniffed) return true;
  // Allow audio/mp4 <-> video/mp4 (ftyp MP4 container ambiguity) and audio/webm <-> video/webm
  if ((sniffed === 'video/mp4' || sniffed === 'audio/mp4') && (declared === 'video/mp4' || declared === 'audio/mp4' || declared === 'video/quicktime')) {
    return true;
  }
  if (sniffed === 'video/webm' && declared === 'audio/webm') return true;
  if (sniffed === 'video/quicktime' && declared === 'video/mp4') return true;
  return false;
}
