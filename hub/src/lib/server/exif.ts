/**
 * Minimal zero-dependency EXIF DateTimeOriginal / DateTime extractor for JPEG (and TIFF-in-APP1) photos.
 * Returns an ISO-like local timestamp string `YYYY-MM-DDTHH:MM:SS` when present, or `''` if absent.
 */
export function extractExifTakenAt(bytes: ArrayBuffer | Uint8Array): string {
	const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes);
	const len = view.byteLength;
	if (len < 12) return '';

	// JPEG SOI marker: 0xFFD8
	if (view.getUint16(0, false) !== 0xffd8) return '';

	let offset = 2;
	while (offset + 4 <= len) {
		const marker = view.getUint16(offset, false);
		offset += 2;
		// Start of Scan (0xFFDA) or EOI (0xFFD9): metadata is before image data.
		if (marker === 0xffda || marker === 0xffd9) break;
		if ((marker & 0xff00) !== 0xff00) break;
		const segLen = view.getUint16(offset, false);
		if (segLen < 2 || offset + segLen > len) break;

		// APP1 (0xFFE1) starting with "Exif\0\0"
		if (marker === 0xffe1 && segLen >= 16) {
			if (
				view.getUint8(offset + 2) === 0x45 && // E
				view.getUint8(offset + 3) === 0x78 && // x
				view.getUint8(offset + 4) === 0x69 && // i
				view.getUint8(offset + 5) === 0x66 && // f
				view.getUint8(offset + 6) === 0x00 &&
				view.getUint8(offset + 7) === 0x00
			) {
				const parsed = parseTiffForDate(view, offset + 8, offset + segLen);
				if (parsed) return parsed;
			}
		}
		offset += segLen;
	}
	return '';
}

function parseTiffForDate(view: DataView, tiffStart: number, limit: number): string {
	if (tiffStart + 8 > limit) return '';
	const endian = view.getUint16(tiffStart, false);
	const le = endian === 0x4949; // 'II'
	if (!le && endian !== 0x4d4d) return ''; // 'MM'
	if (view.getUint16(tiffStart + 2, le) !== 42) return '';

	const ifd0Offset = view.getUint32(tiffStart + 4, le);
	let fallbackDate = '';
	let exifIfdOffset = 0;

	const readIfd = (ifdPos: number, onEntry: (tag: number, type: number, count: number, valueOffset: number) => void) => {
		if (ifdPos < 0 || ifdPos + 2 > limit) return;
		const count = view.getUint16(ifdPos, le);
		for (let i = 0; i < count; i++) {
			const entry = ifdPos + 2 + i * 12;
			if (entry + 12 > limit) break;
			const tag = view.getUint16(entry, le);
			const type = view.getUint16(entry + 2, le);
			const num = view.getUint32(entry + 4, le);
			onEntry(tag, type, num, entry + 8);
		}
	};

	const readAscii = (count: number, valFieldPos: number): string => {
		if (count < 19 || count > 64) return '';
		const strStart = count <= 4 ? valFieldPos : tiffStart + view.getUint32(valFieldPos, le);
		if (strStart < tiffStart || strStart + count > limit) return '';
		let out = '';
		for (let i = 0; i < count; i++) {
			const c = view.getUint8(strStart + i);
			if (c === 0) break;
			out += String.fromCharCode(c);
		}
		return formatExifDate(out);
	};

	readIfd(tiffStart + ifd0Offset, (tag, _type, count, valPos) => {
		if (tag === 0x8769) exifIfdOffset = view.getUint32(valPos, le); // ExifIFDPointer
		else if (tag === 0x0132 && !fallbackDate) fallbackDate = readAscii(count, valPos); // DateTime
	});

	if (exifIfdOffset > 0) {
		let original = '';
		let digitized = '';
		readIfd(tiffStart + exifIfdOffset, (tag, _type, count, valPos) => {
			if (tag === 0x9003 && !original) original = readAscii(count, valPos); // DateTimeOriginal
			else if (tag === 0x9004 && !digitized) digitized = readAscii(count, valPos); // DateTimeDigitized
		});
		if (original) return original;
		if (digitized) return digitized;
	}
	return fallbackDate;
}

/** Converts EXIF `"YYYY:MM:DD HH:MM:SS"` into `"YYYY-MM-DDTHH:MM:SS"`. */
export function formatExifDate(raw: string): string {
	const m = raw.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
	if (!m) return '';
	const [, y, mo, d, h, mi, s] = m;
	if (Number(y) < 1990 || Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return '';
	return `${y}-${mo}-${d}T${h}:${mi}:${s}`;
}
