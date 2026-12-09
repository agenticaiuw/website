<script lang="ts">
	let {
		kind = 'date', name = undefined, value = $bindable(''), required = false, min = undefined,
		placeholder = undefined, label = undefined, ariaLabel = undefined, disabled = false, dataK = undefined, onchange = undefined
	}: {
		kind?: 'date' | 'time'; name?: string; value?: string; required?: boolean; min?: string;
		placeholder?: string; label?: string; ariaLabel?: string; disabled?: boolean; dataK?: string; onchange?: (val: string) => void;
	} = $props();

	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
	const TIMES = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '21:00', '23:59'];
	const pad = (n: number) => String(n).padStart(2, '0');
	const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	const todayDate = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
	const offsetIso = (base: Date, n: number) => { const d = new Date(base); d.setDate(d.getDate() + n); return toIso(d); };

	function formatDisplay(v: string): string {
		if (!v) return '';
		if (kind === 'time') {
			const m = /^(\d{2}):(\d{2})$/.exec(v);
			return m ? `${Number(m[1]) % 12 || 12}:${m[2]} ${Number(m[1]) >= 12 ? 'PM' : 'AM'}` : v;
		}
		const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
		if (!m) return v;
		const y = Number(m[1]);
		return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}${y !== new Date().getFullYear() ? `, ${y}` : ''}`;
	}

	function parseDate(raw: string): string | null {
		const s = raw.trim().toLowerCase();
		if (!s || /^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
		const base = todayDate();
		if (s === 'today' || s === 'tod') return toIso(base);
		if (s === 'tomorrow' || s === 'tom') return offsetIso(base, 1);
		if (s === 'yesterday') return offsetIso(base, -1);
		const rel = /^\+(\d+)\s*([dw])$/.exec(s);
		if (rel) return offsetIso(base, Number(rel[1]) * (rel[2] === 'w' ? 7 : 1));
		const wd = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].findIndex((d) => s.startsWith(d));
		if (wd >= 0 && s.length <= 9) return offsetIso(base, (wd - base.getDay() + 7) % 7 || 7);
		const slash = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/.exec(s);
		if (slash) {
			const mo = Number(slash[1]), day = Number(slash[2]);
			let yr = slash[3] ? Number(slash[3]) : base.getFullYear();
			if (yr < 100) yr += 2000;
			if (!slash[3] && new Date(yr, mo - 1, day) < new Date(base.getFullYear(), base.getMonth() - 2, base.getDate())) yr++;
			if (mo >= 1 && mo <= 12 && day >= 1 && day <= 31) return `${yr}-${pad(mo)}-${pad(day)}`;
		}
		const named = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{2,4}))?$/.exec(s) || /^(\d{1,2})\s+([a-z]{3,9})\.?(?:\s+(\d{2,4}))?$/.exec(s);
		if (named) {
			const firstMon = /[a-z]/.test(named[1]);
			const mo = MONTHS.findIndex((m) => (firstMon ? named[1] : named[2]).startsWith(m.toLowerCase()));
			const day = Number(firstMon ? named[2] : named[1]);
			let yr = named[3] ? Number(named[3]) : base.getFullYear();
			if (yr < 100) yr += 2000;
			if (mo >= 0 && day >= 1 && day <= 31) return `${yr}-${pad(mo + 1)}-${pad(day)}`;
		}
		return null;
	}

	function parseTime(raw: string): string | null {
		const s = raw.trim().toLowerCase();
		if (!s) return '';
		if (s === 'noon') return '12:00';
		if (s === 'midnight') return '00:00';
		const m = /^(\d{1,2})(?::?(\d{2}))?\s*(a|am|p|pm)?$/.exec(s);
		if (!m) return null;
		let h = Number(m[1]);
		const mi = m[2] ? Number(m[2]) : 0, ap = m[3];
		if (mi > 59 || h > 23) return null;
		if (ap?.startsWith('p') && h < 12) h += 12;
		else if (ap?.startsWith('a') && h === 12) h = 0;
		else if (!ap && h >= 1 && h <= 7) h += 12;
		return `${pad(h)}:${pad(mi)}`;
	}

	let open = $state(false), typing = $state(false), text = $state(''), bad = $state(false);
	let hiddenEl = $state<HTMLInputElement | null>(null), wrapEl = $state<HTMLDivElement | null>(null);
	let viewYear = $state(new Date().getFullYear()), viewMonth = $state(new Date().getMonth());

	$effect(() => {
		if (!typing) text = formatDisplay(value ?? '');
		if (kind === 'date' && value && /^\d{4}-\d{2}-\d{2}$/.test(value)) ((viewYear = Number(value.slice(0, 4))), (viewMonth = Number(value.slice(5, 7)) - 1));
	});

	function commit(next: string) {
		const changed = next !== (value ?? '');
		value = next; text = formatDisplay(next); bad = false; typing = false;
		if (changed) (onchange?.(next), queueMicrotask(() => hiddenEl?.dispatchEvent(new Event('change', { bubbles: true }))));
	}

	function applyTyped() {
		const parsed = kind === 'date' ? parseDate(text) : parseTime(text);
		if (parsed === null || (parsed === '' && required && value)) return ((bad = parsed === null), (text = formatDisplay(value ?? '')), (typing = false));
		commit(parsed);
	}

	const pick = (iso: string) => (commit(iso), (open = false));
	const stepMonth = (delta: number) => { const d = new Date(viewYear, viewMonth + delta, 1); viewYear = d.getFullYear(); viewMonth = d.getMonth(); };

	const calendarDays = $derived.by(() => {
		const start = new Date(viewYear, viewMonth, 1).getDay(), count = new Date(viewYear, viewMonth + 1, 0).getDate();
		return [...Array(start).fill(null), ...Array.from({ length: count }, (_, i) => `${viewYear}-${pad(viewMonth + 1)}-${pad(i + 1)}`)];
	});

	const quickDates = $derived.by(() => {
		const base = todayDate(), nextSun = (7 - base.getDay()) % 7 || 7;
		return [['Today', offsetIso(base, 0)], ['Tomorrow', offsetIso(base, 1)], ['Sun', offsetIso(base, nextSun)], ['+1 wk', offsetIso(base, 7)]] as const;
	});

	const todayIso = toIso(todayDate());
</script>

<div class="when-wrap" bind:this={wrapEl} onfocusout={(e) => { if (!wrapEl?.contains(e.relatedTarget as Node | null)) { if (typing) applyTyped(); open = false; } }}>
	<input bind:this={hiddenEl} type="hidden" {name} {value} data-k={dataK} data-when-hidden={kind} />
	<input
		type="text"
		class="when-input"
		class:when-bad={bad}
		value={text}
		{required}
		{disabled}
		autocomplete="off"
		aria-label={ariaLabel ?? label}
		placeholder={placeholder ?? (kind === 'date' ? 'Dec 13' : 'Time')}
		onfocus={(e) => ((open = true), e.currentTarget.select())}
		oninput={(e) => ((typing = true), (bad = false), (text = e.currentTarget.value))}
		onkeydown={(e) => {
			if (e.key === 'Enter') (e.preventDefault(), applyTyped(), (open = false));
			else if (e.key === 'Escape') ((text = formatDisplay(value ?? '')), (typing = false), (open = false));
		}}
	/>
	{#if open && !disabled}
		<div class="when-pop" role="dialog" aria-label={kind === 'date' ? 'Pick date' : 'Pick time'} onmousedown={(e) => e.preventDefault()}>
			{#if kind === 'date'}
				<div class="when-chips">
					{#each quickDates as [lbl, iso]}<button type="button" class="when-chip" class:active={value === iso} onclick={() => pick(iso)}>{lbl}</button>{/each}
					{#if !required && value}<button type="button" class="when-chip muted" onclick={() => pick('')}>Clear</button>{/if}
				</div>
				<div class="when-cal-head">
					<button type="button" class="when-nav" onclick={() => stepMonth(-1)} aria-label="Previous month">‹</button>
					<span>{MONTHS[viewMonth]} {viewYear}</span>
					<button type="button" class="when-nav" onclick={() => stepMonth(1)} aria-label="Next month">›</button>
				</div>
				<div class="when-grid">
					{#each DAYS as d}<span class="when-wd">{d}</span>{/each}
					{#each calendarDays as iso}
						{#if iso}<button type="button" class="when-day" class:selected={value === iso} class:today={iso === todayIso} disabled={!!min && iso < min} onclick={() => pick(iso)}>{Number(iso.slice(8))}</button>
						{:else}<span></span>{/if}
					{/each}
				</div>
			{:else}
				<div class="when-times">
					{#each TIMES as t}<button type="button" class="when-chip" class:active={value === t} onclick={() => pick(t)}>{formatDisplay(t)}</button>{/each}
					{#if !required && value}<button type="button" class="when-chip muted" onclick={() => pick('')}>Clear</button>{/if}
				</div>
			{/if}
		</div>
	{/if}
</div>
