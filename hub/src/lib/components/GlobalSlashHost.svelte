<script lang="ts">
	import { onMount, tick } from 'svelte';
	import SlashMenu from './SlashMenu.svelte';

	let open = $state(false);
	let query = $state('');
	let currentLine = $state('');
	let slashStart = $state(0);
	let slashEnd = $state(0);
	let activeEl: HTMLTextAreaElement | null = $state(null);
	let menuRef: SlashMenu | null = $state(null);

	function isEligible(el: EventTarget | null): el is HTMLTextAreaElement {
		if (!(el instanceof HTMLTextAreaElement)) return false;
		if (el.readOnly || el.disabled) return false;
		// AgendaDocEditor already mounts its own meeting-aware SlashMenu.
		if (el.closest('.doc-blocks') || el.closest('.slash-palette')) return false;
		return true;
	}

	function detect(el: HTMLTextAreaElement) {
		const pos = el.selectionStart;
		if (pos !== el.selectionEnd) return;
		const before = el.value.slice(0, pos);
		const lineStart = before.lastIndexOf('\n') + 1;
		const lineBefore = before.slice(lineStart);
		if (!/(?:^|\s)\/$/.test(lineBefore)) return;
		const offset = pos - 1;
		// Strip the trigger `/` immediately so the textarea stays clean while typing in the slash popup textbox.
		el.value = el.value.slice(0, offset) + el.value.slice(pos);
		el.selectionStart = el.selectionEnd = offset;
		el.dispatchEvent(new Event('input', { bubbles: true }));
		activeEl = el;
		slashStart = offset;
		slashEnd = offset;
		query = '';
		currentLine = lineBefore.slice(0, lineBefore.length - 1).trim();
		open = true;
	}

	function insertText(inserted: string) {
		const el = activeEl;
		open = false;
		query = '';
		if (!el) return;
		const before = el.value.slice(0, slashStart);
		const after = el.value.slice(slashEnd);
		el.value = before + inserted + after;
		const nextPos = before.length + inserted.length;
		el.dispatchEvent(new Event('input', { bubbles: true }));
		tick().then(() => {
			el.focus();
			el.selectionStart = el.selectionEnd = nextPos;
		});
	}

	function close() {
		open = false;
		query = '';
		const el = activeEl;
		const pos = slashStart;
		tick().then(() => {
			if (el) {
				el.focus();
				el.selectionStart = el.selectionEnd = Math.min(pos, el.value.length);
			}
		});
	}

	async function uploadAndInsert(el: HTMLTextAreaElement, files: File[]) {
		if (!files.length) return;
		const start = el.selectionStart;
		const end = el.selectionEnd;
		const placeholder = files.length === 1 ? `[Uploading ${files[0].name}…]` : `[Uploading ${files.length} files…]`;
		el.value = el.value.slice(0, start) + placeholder + el.value.slice(end);
		el.dispatchEvent(new Event('input', { bubbles: true }));
		try {
			const fd = new FormData();
			for (const f of files) fd.append('files', f);
			const res = await fetch('/files/upload', { method: 'POST', body: fd });
			if (res.ok) {
				const data = (await res.json()) as { files?: { name: string; href: string }[] };
				const links = (data.files ?? []).map((f) => `[${f.name}](${f.href})`).join(' ');
				el.value = el.value.replace(placeholder, links ? `${links} ` : '');
			} else {
				el.value = el.value.replace(placeholder, '');
			}
		} catch {
			el.value = el.value.replace(placeholder, '');
		}
		el.dispatchEvent(new Event('input', { bubbles: true }));
	}

	onMount(() => {
		const onInput = (e: Event) => {
			if (isEligible(e.target)) detect(e.target);
		};
		const onClick = (e: MouseEvent) => {
			if (open && !(e.target as HTMLElement | null)?.closest('.slash-palette')) {
				open = false;
			}
		};
		const onKeydown = (e: KeyboardEvent) => {
			if (!open || !isEligible(e.target)) return;
			menuRef?.handleKey(e);
		};
		const onPaste = (e: ClipboardEvent) => {
			if (!isEligible(e.target)) return;
			const files = Array.from(e.clipboardData?.files ?? []);
			if (!files.length) return;
			e.preventDefault();
			void uploadAndInsert(e.target, files);
		};
		const onDragOver = (e: DragEvent) => {
			if (!isEligible(e.target)) return;
			if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
		};
		const onDrop = (e: DragEvent) => {
			if (!isEligible(e.target)) return;
			const files = Array.from(e.dataTransfer?.files ?? []);
			if (!files.length) return;
			e.preventDefault();
			void uploadAndInsert(e.target, files);
		};
		document.addEventListener('input', onInput, true);
		document.addEventListener('click', onClick, true);
		document.addEventListener('keydown', onKeydown, true);
		document.addEventListener('paste', onPaste, true);
		document.addEventListener('dragover', onDragOver, true);
		document.addEventListener('drop', onDrop, true);
		return () => {
			document.removeEventListener('input', onInput, true);
			document.removeEventListener('click', onClick, true);
			document.removeEventListener('keydown', onKeydown, true);
			document.removeEventListener('paste', onPaste, true);
			document.removeEventListener('dragover', onDragOver, true);
			document.removeEventListener('drop', onDrop, true);
		};
	});
</script>

<SlashMenu bind:this={menuRef} {open} {query} {currentLine} onInsert={insertText} onClose={close} />
