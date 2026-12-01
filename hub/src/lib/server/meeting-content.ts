import type { AttendanceStatus, Meeting } from '../types.ts';
import { todayIn } from '../dates.ts';

export const FILE_LIMIT = 8 * 1024 * 1024;
export const FILE_PART = 1024 * 1024;
export const MEETING_FILE_BUDGET = 64 * FILE_PART;
export const TOTAL_FILE_BUDGET = 256 * FILE_PART;

/** The club's date and time right now, written the way meetings store theirs. */
export function clubNow(timeZone: string, now = new Date()) {
	return {
		date: todayIn(timeZone, now),
		time: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)
	};
}

/** A meeting with no end time runs to the end of its day: the hub can't tell when it finished. */
export function meetingTiming(m: Pick<Meeting, 'date' | 'time' | 'end_time'>, timeZone: string, now = new Date()) {
	const { date, time } = clubNow(timeZone, now);
	const started = date > m.date || (date === m.date && time >= m.time);
	const ended = date > m.date || (date === m.date && !!m.end_time && time >= m.end_time);
	return { started, ended };
}

/**
 * SQL for "this meeting isn't over", by the same rule as `meetingTiming().ended`, so lists of
 * what's coming up drop a meeting once it ends, not at midnight. `date` and `time` are the
 * placeholders bound to `clubNow()`; put NOT in front for the meetings that are over.
 */
export const notOver = (alias: string, date: string, time: string) =>
	`(${alias}.date > ${date} OR (${alias}.date = ${date} AND (${alias}.end_time = '' OR ${alias}.end_time > ${time})))`;

/**
 * Whether someone may mark themselves here: the meeting is on, it's theirs (or a club event), and
 * no one else has marked them. `mine` is their row on the meeting's roster, if they're on it.
 * Home and the meeting's page both show the check-in by this one rule.
 */
export function mayCheckIn(
	m: Pick<Meeting, 'kind' | 'date' | 'time' | 'end_time'>,
	timeZone: string,
	mine: { status: AttendanceStatus | null; self_report: number | null } | null | undefined,
	now = new Date()
) {
	const timing = meetingTiming(m, timeZone, now);
	return timing.started && !timing.ended && (m.kind === 'event' || !!mine) && (!mine?.status || mine.self_report === 1);
}

// Adapted from the tracker. Validate the name and file signature independently of the browser MIME type.
export function meetingFileType(name: string, bytes: ArrayBuffer, limit = FILE_LIMIT): string | null {
	const data = new Uint8Array(bytes);
	const ext = name.split('.').pop()?.toLowerCase();
	const head = data.subarray(0, 32);
	const signature = String.fromCharCode(...head);
	if (!name || name.length > 255 || /[\x00-\x1f\x7f/\\]/.test(name) || !data.length || data.length > limit) return null;
	if (ext === 'txt') {
		try {
			new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(data);
			return data.includes(0) ? null : 'text/plain';
		} catch {
			return null;
		}
	}
	if (ext === 'pdf' && signature.startsWith('%PDF-')) return 'application/pdf';
	if (ext && ['docx', 'pptx', 'xlsx'].includes(ext) && signature.startsWith('PK\x03\x04')) {
		const directory = new TextDecoder().decode(data);
		const formats: Record<string, [string, string]> = {
			docx: ['word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
			pptx: ['ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
			xlsx: ['xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
		};
		const [entry, type] = formats[ext];
		return directory.includes('[Content_Types].xml') && directory.includes(entry) ? type : null;
	}
	if (ext && ['doc', 'ppt', 'xls'].includes(ext) && signature.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) {
		return { doc: 'application/msword', ppt: 'application/vnd.ms-powerpoint', xls: 'application/vnd.ms-excel' }[ext] ?? null;
	}
	if (ext === 'png' && signature.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
	if ((ext === 'jpg' || ext === 'jpeg') && head[0] === 255 && head[1] === 216 && head[2] === 255) return 'image/jpeg';
	if (ext === 'gif' && /^GIF8[79]a/.test(signature)) return 'image/gif';
	if (ext === 'webp' && signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP') return 'image/webp';
	if (ext === 'wav' && signature.startsWith('RIFF') && signature.slice(8, 12) === 'WAVE') return 'audio/wav';
	if (ext === 'mp3' && (signature.startsWith('ID3') || (head[0] === 255 && (head[1] & 224) === 224))) return 'audio/mpeg';
	if (ext === 'ogg' && signature.startsWith('OggS') && /OpusHead|vorbis/.test(String.fromCharCode(...data.subarray(0, 512)))) return 'audio/ogg';
	if (ext === 'flac' && signature.startsWith('fLaC')) return 'audio/flac';
	if (ext === 'm4a' && signature.slice(4, 8) === 'ftyp' && ['M4A ', 'M4B '].includes(signature.slice(8, 12))) return 'audio/mp4';
	return null;
}
