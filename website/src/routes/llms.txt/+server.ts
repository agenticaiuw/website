import { loadSite } from '$lib/server/site';
import { siteUrl } from '$lib/seo';

// /llms.txt (https://llmstxt.org): a plain-text briefing for AI assistants,
// built from the same copy as the site so the two never disagree.
export const prerender = true;
export const trailingSlash = 'never';

const page = (href: string) => `${siteUrl}${href.replace(/\/?$/, '/')}`;

export async function GET() {
	const { club, vision, stats, reasons, partners, team, project, work, join, contact, social, nav, memberHub, press, events } = loadSite();
	const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
	const upcoming = events.items.filter((e) => (e.dateEnd ?? e.date) >= today);
	const past = events.items.filter((e) => (e.dateEnd ?? e.date) < today).reverse();
	const event = (e: (typeof events.items)[number]) => `- ${e.date}${e.dateEnd ? ` to ${e.dateEnd}` : ''}${e.time ? `, ${e.time}` : ''}: ${e.name}${e.location ? `, ${e.location}` : ''}.${e.body ? ` ${e.body}` : ''}`;
	const recurringLines = events.recurring.map((r) => `- ${r.cadence}${r.time ? `, ${r.time}` : ''}: ${r.name}${r.location ? `, ${r.location}` : ''}.${r.body ? ` ${r.body}` : ''}`);
	const valuesBlock = reasons.values.length
		? `\n${reasons.valuesHeading ? `## ${reasons.valuesHeading}\n\n` : ''}${reasons.values.map((v) => `- **${v.title}:** ${v.body}`).join('\n')}${reasons.nonprofitBody ? `\n\n${reasons.nonprofitHeading ? `${reasons.nonprofitHeading}: ` : ''}${reasons.nonprofitBody}` : ''}\n`
		: '';
	const supportersBlock = partners.supporters.length
		? `\n${partners.supportersHeading ? `## ${partners.supportersHeading}\n\n` : ''}${partners.supporters.map((s) => `- ${s.name}${s.role ? ` (${s.role})` : ''}${s.body ? `: ${s.body}` : ''}`).join('\n')}\n`
		: '';
	const body = `# ${club.name}

> ${vision.text}

${club.name} is a student organization at the ${club.university}, founded in ${club.founded}. Its motto: “${club.motto}”

## Key facts

- University: ${club.university} (Madison, Wisconsin, USA)
- Founded: ${club.founded}
- Size: ${stats.items.map((i) => `${i.approx ? 'about ' : ''}${i.n} ${i.label}`).join('; ')}
- Main project: ${project.title} (official name: ${project.title}; early September 2026 press used an older working name before it was renamed to ${project.title}). Page: ${page('/hive')}
- Project goal: ${project.goal.replace(/\*\*/g, '')}
- Code: ${project.repoHref}
- Teams: ${work.subteams.items.map((s) => `${s.name} (${[s.heads.length ? `${s.heads.length > 1 ? 'heads' : 'head'}: ${s.heads.join(', ')}` : '', s.leads.length ? `${s.leads.length > 1 ? 'leads' : 'lead'}: ${s.leads.map((l) => (l.title ? `${l.name} (${l.title})` : l.name)).join(', ')}` : ''].filter(Boolean).join('; ')})`).join('; ')}
- Who can join: every major and every level; no CS major or prior AI experience required
- How to join: ${join.lede} Discord (${join.discordLabel.toLowerCase()}): ${join.discordHref} Book office hours: ${siteUrl}/join/#office-hours
- Email: ${contact.email}
- Press: ${press.name}, ${press.dateLabel}: ${press.href}
${social.filter((s) => s.href).map((s) => `- ${s.name}: ${s.href}`).join('\n')}
${valuesBlock}${supportersBlock}
## Teams

${work.subteams.items.map((t) => [`### ${t.name}`, ...(t.line ? ['', t.line] : []), `Page: ${siteUrl}/teams/#${t.k}`, ...(t.goals.length ? ['', `${work.subteams.goalsLabel}:`, ...t.goals.map((g) => `- ${g}`)] : [])].join('\n')).join('\n\n')}

## Founding board

${team.members.map((m) => `- ${m.name}, ${m.title}.${m.leads ? ` Heads the ${m.leads} team.` : ''}${m.linkedin && m.linkedin !== '#' ? ` LinkedIn: ${m.linkedin}` : ''}${m.officeHours && m.officeHours !== '#' ? ` Office hours: ${m.officeHours}` : ''}`).join('\n')}

## ${events.heading}

${[...(recurringLines.length ? [...recurringLines, ''] : []), `${events.upcomingLabel}:`, upcoming.length ? upcoming.map(event).join('\n') : events.empty, ...(past.length ? ['', `${events.pastLabel}:`, past.map(event).join('\n')] : [])].join('\n')}

## Pages

${nav.map((n) => `- [${n.label}](${page(n.href)}): ${n.blurb}`).join('\n')}
- [Join](${siteUrl}/join/): ${join.discordTitle}, then ${join.officeHoursHeading.charAt(0).toLowerCase()}${join.officeHoursHeading.slice(1)}
- [${memberHub.label}](${memberHub.href}): ${memberHub.blurb}
`;

	return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
