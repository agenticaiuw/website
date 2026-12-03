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
		if (pos !== el.selectionEnd) {
			open = false;
			return;
		}
		const before = el.value.slice(0, pos);
		const lineStart = before.lastIndexOf('\n') + 1;
		const lineBefore = before.slice(lineStart);
		const match = lineBefore.match(/(?:^|\s)\/([^\s/\n][^/\n]{0,38})?$/);
		if (match) {
			const q = match[1] ?? '';
			const offset = lineBefore.lastIndexOf('/' + q);
			activeEl = el;
			slashStart = lineStart + offset;
			slashEnd = pos;
			query = q;
			currentLine = lineBefore.slice(0, offset).trim();
			open = true;
		} else {
			open = false;
		}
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
		tick().then(() => el?.focus());
	}

	onMount(() => {
		const onInput = (e: Event) => {
			if (isEligible(e.target)) detect(e.target);
		};
		const onClick = (e: MouseEvent) => {
			if (isEligible(e.target)) detect(e.target);
			else if (open && !(e.target as HTMLElement | null)?.closest('.slash-palette')) {
				open = false;
			}
		};
		const onKeydown = (e: KeyboardEvent) => {
			if (!open || !isEligible(e.target)) return;
			menuRef?.handleKey(e);
		};
		document.addEventListener('input', onInput, true);
		document.addEventListener('click', onClick, true);
		document.addEventListener('keydown', onKeydown, true);
		return () => {
			document.removeEventListener('input', onInput, true);
			document.removeEventListener('click', onClick, true);
			document.removeEventListener('keydown', onKeydown, true);
		};
	});
</script>

<SlashMenu bind:this={menuRef} {open} {query} {currentLine} onInsert={insertText} onClose={close} />
