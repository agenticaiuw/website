import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractExifTakenAt, formatExifDate } from '../src/lib/server/files.ts';

/** Build a minimal JPEG with a single APP1 EXIF segment containing DateTimeOriginal. */
function makeJpegWithExif(dateStr: string, littleEndian = false): Uint8Array {
	const enc = new TextEncoder();
	const valBytes = enc.encode(`${dateStr}\0`); // 20 bytes
	// TIFF header (8) + IFD0 (2 + 12 + 4 = 18) + ExifIFD (2 + 12 + 4 = 18) + value (20) = 64 bytes
	const tiff = new Uint8Array(64);
	const dv = new DataView(tiff.buffer);
	tiff[0] = littleEndian ? 0x49 : 0x4d;
	tiff[1] = littleEndian ? 0x49 : 0x4d;
	dv.setUint16(2, 42, littleEndian);
	dv.setUint32(4, 8, littleEndian); // IFD0 offset

	// IFD0 at 8: 1 entry pointing to ExifIFD (tag 0x8769) at offset 26
	dv.setUint16(8, 1, littleEndian);
	dv.setUint16(10, 0x8769, littleEndian);
	dv.setUint16(12, 4, littleEndian); // LONG
	dv.setUint32(14, 1, littleEndian);
	dv.setUint32(18, 26, littleEndian);
	dv.setUint32(22, 0, littleEndian);

	// ExifIFD at 26: 1 entry for DateTimeOriginal (tag 0x9003) at offset 44
	dv.setUint16(26, 1, littleEndian);
	dv.setUint16(28, 0x9003, littleEndian);
	dv.setUint16(30, 2, littleEndian); // ASCII
	dv.setUint32(32, valBytes.length, littleEndian);
	dv.setUint32(36, 44, littleEndian);
	dv.setUint32(40, 0, littleEndian);
	tiff.set(valBytes, 44);

	const exifPrefix = enc.encode('Exif\0\0');
	const segLen = 2 + exifPrefix.length + tiff.length;
	const jpg = new Uint8Array(2 + 2 + segLen + 2);
	jpg[0] = 0xff;
	jpg[1] = 0xd8; // SOI
	jpg[2] = 0xff;
	jpg[3] = 0xe1; // APP1
	jpg[4] = (segLen >> 8) & 0xff;
	jpg[5] = segLen & 0xff;
	jpg.set(exifPrefix, 6);
	jpg.set(tiff, 6 + exifPrefix.length);
	jpg[jpg.length - 2] = 0xff;
	jpg[jpg.length - 1] = 0xd9; // EOI
	return jpg;
}

test('formatExifDate normalizes EXIF timestamps and rejects garbage', () => {
	assert.equal(formatExifDate('2026:11:18 14:23:05'), '2026-11-18T14:23:05');
	assert.equal(formatExifDate('2026:01:02 03:04:05\0'), '2026-01-02T03:04:05');
	assert.equal(formatExifDate('0000:00:00 00:00:00'), '');
	assert.equal(formatExifDate('not a date'), '');
});

test('extractExifTakenAt parses big-endian and little-endian JPEG EXIF', () => {
	assert.equal(extractExifTakenAt(makeJpegWithExif('2026:11:18 14:23:05', false)), '2026-11-18T14:23:05');
	assert.equal(extractExifTakenAt(makeJpegWithExif('2026:10:05 09:15:30', true)), '2026-10-05T09:15:30');
	assert.equal(extractExifTakenAt(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), '');
});
